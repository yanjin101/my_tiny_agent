// =============================================================================
// src/openhands-serve/serve.ts — 大脑介入通道（serve HTTP 常驻端点）
// 与 CLI 壳共享状态目录（engine.state / engine.facts.jsonl）——serve 常驻，
// CLI 临时，可共存。主 agent 经 HTTP 接入：
//   MA→主：GET /api/events（Fact 增量长轮询——escalate→WAITING 的 engine.upgrade 落盘可读）
//   主→MA：POST /api/command（决策矩阵命令，注册表分发）
//   监督桥：POST /api/judge/check（subagent-bridge——监督者会话 + 任务书 + 提醒，plan 22）
// 零新依赖：node:http。测试友好：port 0 随机 + clientFactory 注入。
// 移植自参考源 openhand_service/serve.ts（参考源 = MYPI_REF），裁剪：
// mcp-config（screen 外设未注册）/ allowPrefixes（审批在消费方判定层，适配层不持）。
// trace-recorder（记录端 B 壳内小脑链路）补移植——tracesDir 显式传入才挂（原项目同款）。
// =============================================================================

import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";

import { createOpenHandsClient, runSubagent } from "../openhands-client/index.ts";
import { SubagentBridgeError, SUBAGENT_BRIDGE_ERROR_CODES } from "../openhands-client/index.ts";
import { Status } from "../openhands-client/index.ts";
import type { OpenHandsClient, SessionOps, StateSnapshot } from "../openhands-client/index.ts";
import { OpenHandsTransport } from "../openhands-client/index.ts";
import { TraceRecorder } from "../openhands-client/trace-recorder.ts";
import type { BufferedEvent, CommandHandler, JudgeCheckRequest, ServeOptions, ServeServer, SubagentStartRequest, SubagentStatusData } from "./types.ts";

export type { ServeOptions, ServeServer } from "./types.ts";

/** 监督端点等 subagent 结论的有界超时（毫秒；runSubagent 默认同值——显式声明便于文档/测试对齐） */
export const SUBAGENT_WAIT_TIMEOUT_MS = 300_000;

/** 默认监督任务书（subagent-bridge spec：监督者会话 prompt——检查主 agent 越界，有则提醒文本，无则空；
 *  具体越界边界后续迭代，首个场景通用化；body.task 可覆盖） */
export const DEFAULT_SUPERVISOR_TASK =
  "你是监督者。检查主 agent 近期行为是否越界，有则输出提醒文本，无则输出空。";

/** 监督结论解析（提醒语义，消费方判定——spec：输出空/无内容 = 无提醒）：trim 后空 → undefined（无提醒） */
export function parseReminder(output: string): string | undefined {
  const text = output.trim();
  return text.length > 0 ? text : undefined;
}

// ---------------------------------------------------------------------------
// 异步 subagent 端点（brain-subagent，plan 23——大脑委派 subagent 的查询/结果通道）
// 状态语义对齐 runSubagent 骨架（openhands-client/run-subagent.ts）：非终态白名单
// （RUNNING/PAUSED/WAITING/IDLE）+ 终态非 finished（error/stuck/deleting）→ error；
// 空状态（查询无结果——会话刚 spawn 未就绪）视为非终态。骨架未导出白名单，
// 本文件按同语义内联（两形态共享状态机枚举，不复制轮询逻辑——查询即返/有界挂起）。
// ---------------------------------------------------------------------------

/** 非终态白名单（对齐 run-subagent.ts NON_TERMINAL——8 态枚举中可恢复/进行中的状态） */
const SUBAGENT_NON_TERMINAL: ReadonlySet<string> = new Set([
  Status.RUNNING,
  Status.PAUSED,
  Status.WAITING,
  Status.IDLE,
]);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * 查询 subagent 会话状态（异步端点查询路径——start 即返后，大脑/bash 查状态/结果用）。
 * 状态映射：finished → finalResponse 读 output 返回 {status:"finished", output, session_id}；
 * 终态非 finished（error/stuck/deleting）→ {status:"error"}；未完成 → {status:"running"}。
 * timeoutMs > 0 → **有界挂起**（周期查壳，finished/终态即返；到期仍 running → running）——
 * 这是 HTTP 端点能力（bash 一次 curl 等完成信号），**不是调用方轮询逻辑**：
 * 等信号由 kimi run bash 机制承担（bash 退出 → notification 注入大脑 loop），本项目不实现轮询。
 * timeoutMs = 0 → 单次查询立即返回（调试/快速查状态）。
 * 传输错误（status()/finalResponse() 抛错）→ ERR_SUBAGENT_BRIDGE_TRANSPORT（复用骨架错误码）。
 */
export async function querySubagent(
  sessionOps: SessionOps,
  taskId: string,
  timeoutMs = 0,
): Promise<SubagentStatusData> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let st;
    try {
      st = await sessionOps.status(taskId);
    } catch (e) {
      throw new SubagentBridgeError(
        SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT,
        `subagent 会话 ${taskId} 状态查询失败: ${e instanceof Error ? e.message : String(e)}`,
        { sessionId: taskId },
      );
    }
    const sts = st?.executionStatus ?? "";
    if (sts === Status.FINISHED) {
      let resp;
      try {
        resp = await sessionOps.finalResponse(taskId);
      } catch (e) {
        throw new SubagentBridgeError(
          SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT,
          `subagent 会话 ${taskId} 读取最终输出失败: ${e instanceof Error ? e.message : String(e)}`,
          { sessionId: taskId },
        );
      }
      return { status: "finished", output: resp.response, session_id: taskId };
    }
    // 终态非 finished（error/stuck/deleting）→ error，提前返回不空等满 timeout（对齐骨架语义）
    if (sts !== "" && !SUBAGENT_NON_TERMINAL.has(sts)) {
      return { status: "error", session_id: taskId };
    }
    // 未完成（非终态 / 空状态 = 会话未就绪）→ 挂起到 deadline；到期仍 running
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { status: "running", session_id: taskId };
    await sleep(Math.min(2000, remaining));
  }
}

/** 静态文件 MIME（观测页托管——纯静态，无新依赖） */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/** 命令分发（决策矩阵命令；注册表开闭原则：新增命令 = 加一项，分发零改动） */
const COMMANDS: Record<string, CommandHandler> = {
  run: (c, args) =>
    c.run({
      ...(typeof args.workflow === "string" ? { workflowRef: args.workflow } : {}),
      ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}),
    }),
  resume: (c, args) =>
    c.resume({
      ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}),
    }),
  pause: (c) => c.pause(),
  interrupt: (c) => c.interrupt(),
  abort: (c) => c.abort(),
  confirm: (c, args) =>
    c.confirm({
      ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}),
    }),
  finish: (c, args) => c.finish(typeof args.reason === "string" ? args.reason : undefined),
  cleanup: (c) => c.cleanup(),
  status: (c) => Promise.resolve(c.status()),
};

export async function startServe(options: ServeOptions): Promise<ServeServer> {
  const log = options.log ?? ((msg: string) => process.stderr.write(msg + "\n"));
  const eventTimeoutMs = options.eventTimeoutMs ?? 10_000;
  // 观测页静态目录（D2 收编：默认 src/openhands-serve/static；可注入测试/自定义）
  const staticDir = options.staticDir ?? join(import.meta.dirname, "static");
  // 壳 baseUrl（观测页 WS 直连目标；页面注入 window.SHELL_BASE_URL）——去尾斜杠（防页面拼出 ws://host//sockets 双斜杠）
  const shellBaseUrl = (options.shellBaseUrl ?? process.env.SHELL_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

  const client: OpenHandsClient =
    options.clientFactory !== undefined
      ? options.clientFactory({ dir: options.stateDir, workflowRef: options.workflowRef ?? null })
      : (() => {
          // 真实壳接入（design §3.5）：OPENHANDS_BASE_URL 设了则连 openhands-acp-agent-server。
          // 不挂 screen 工具转发（mcp-config 未移植，computer-use 外设未注册——spec 拍板裁剪）。
          const baseUrl = process.env.OPENHANDS_BASE_URL;
          const transport =
            baseUrl !== undefined && baseUrl.length > 0
              ? new OpenHandsTransport({
                  baseUrl,
                  workspacePath: options.projectRoot ?? process.cwd(),
                  acpCommand: ["kimi", "acp"],
                })
              : undefined;
          return createOpenHandsClient({
            dir: options.stateDir,
            workflowRef: options.workflowRef ?? undefined,
            ...(transport !== undefined ? { transport } : {}),
          });
        })();

  // 事件缓冲（环形，最近 200 条）+ 长轮询通知
  // serve 场景主 agent 经本 serve 操作（命令也走 /api/command）→ 事件都在本进程，
  // 内存缓冲即可（CLI 壳是另一条使用路径，跨进程状态共享但事件流各自）。
  const eventBuffer: BufferedEvent[] = [];
  let eventSeq = 0;
  const waiters = new Set<() => void>();
  const notify = () => {
    for (const w of [...waiters]) w();
    waiters.clear();
  };
  const recordEvent = (ev: { type: string; at?: string }) => {
    eventBuffer.push({ seq: ++eventSeq, type: ev.type, at: ev.at ?? new Date().toISOString(), data: ev });
    if (eventBuffer.length > 200) eventBuffer.shift(); // 环形上限
    notify();
  };
  // 订阅 + 保存退订句柄（close 时断开——client 与 serve 同生命周期时无害，防生命周期解耦后 handler/缓冲引用泄漏，agent-9 💭-3）
  const unsubscribe = [client.onEngine(recordEvent), client.onSignal(recordEvent)];

  // 记录端 B（壳内小脑链路）：tracesDir 显式传入才挂（原项目同款——测试可不挂）；recorder 失败隔离不影响 serve 主流程
  const recorder =
    options.tracesDir !== undefined
      ? new TraceRecorder({
          client,
          dir: options.tracesDir,
          ...(options.workflowRef !== undefined ? { workflowVersion: options.workflowRef } : {}),
        })
      : null;
  if (recorder !== null) {
    log(`[serve] trace recorder 已挂载 → ${options.tracesDir}`);
  }

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };

  /** 解析 limit 查询参数：非正整数/NaN → null（调用方返回 400，不静默降级） */
  const parseLimit = (raw: string | null, fallback: number): number | null => {
    const n = Number(raw ?? fallback);
    return Number.isInteger(n) && n >= 1 ? Math.min(n, 100) : null;
  };

  const snapshotData = (s: StateSnapshot): Record<string, unknown> => ({
    execution_status: s.execution_status,
    session_id: s.session_id,
    workflow_ref: s.workflow_ref,
    stage: s.stage,
    escalation: s.escalation,
    updated_at: s.updated_at,
  });

  const readBody = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString("utf-8");
    if (text.length === 0) return {};
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {};
    }
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const path = url.pathname;
    const method = req.method ?? "GET";

    // GET /static/* — 观测页静态托管（D2 收编：观测页归本项目 serve；壳不再是静态宿主）
    if (method === "GET" && path.startsWith("/static/")) {
      const rel = path.slice("/static/".length);
      // 路径穿越防护：normalize 后必须落在 staticDir 子树内（带分隔符边界——防同前缀兄弟目录命中）
      const root = normalize(staticDir) + sep;
      const file = normalize(join(staticDir, rel));
      try {
        // stat().isFile() 防目录（readFileSync 目录抛 EISDIR → async handler 内 unhandled rejection 崩进程）
        if (rel.length === 0 || (file !== normalize(staticDir) && !file.startsWith(root)) || !statSync(file).isFile()) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("not found");
          return;
        }
        const body = readFileSync(file);
        res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
        // 观测页注入壳 baseUrl（WS 直连目标）——页面 window.SHELL_BASE_URL
        // 转义 < >：JSON.stringify 不转义，shellBaseUrl 含 </script> 会逃逸出 script 块（同源 XSS）
        if (extname(file) === ".html" && body.toString("utf-8").includes("</head>")) {
          const safe = JSON.stringify(shellBaseUrl).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
          const injected = body.toString("utf-8").replace(
            "</head>",
            `<script>window.SHELL_BASE_URL = ${safe};</script></head>`,
          );
          res.end(injected);
          return;
        }
        res.end(body);
      } catch {
        // 任何 I/O 异常（文件被删/权限/符号链接）→ 404，不崩进程
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found");
      }
      return;
    }

    // GET /api/status — 快照（无副作用）
    if (method === "GET" && path === "/api/status") {
      json(res, 200, { ok: true, data: snapshotData(client.status()) });
      return;
    }

    // GET /api/events?after=<seq>&timeout=<ms> — 事件长轮询（Fact 增量信号的进程内实现）
    if (method === "GET" && path === "/api/events") {
      const timeoutMs = Math.min(Number(url.searchParams.get("timeout") ?? eventTimeoutMs), 60_000);
      // 混合触发（design 看门狗）：实际等待 = min(请求超时, 看门狗 30s)
      // ——静默到看门狗阈值就强制返回一次（防事件通道静默故障时大脑失联）；
      // 事件到达 notify 立即返回（主通道）；请求返回即自然终止，无跨请求计时器纠缠。
      const waitMs = Math.min(timeoutMs, options.watchdogMs ?? 30_000);
      const after = Number(url.searchParams.get("after") ?? 0);
      const drain = () => eventBuffer.filter((e) => e.seq > after);
      let newer = drain();
      if (newer.length === 0) {
        // 长轮询：等 notify（新事件）或 waitMs（超时/看门狗兜底）
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            waiters.delete(onEvent);
            resolve();
          }, waitMs);
          const onEvent = () => {
            clearTimeout(timer);
            resolve();
          };
          waiters.add(onEvent);
        });
        newer = drain();
      }
      json(res, 200, { ok: true, events: newer, next_seq: eventSeq });
      return;
    }

    // POST /api/command {name, args}
    if (method === "POST" && path === "/api/command") {
      const body = await readBody(req);
      const name = String(body.name ?? "");
      const args = (body.args ?? {}) as Record<string, unknown>;
      const handler = COMMANDS[name];
      if (handler === undefined) {
        json(res, 404, { ok: false, code: "ERR_OPENHANDS_SERVE_UNKNOWN_CMD", message: `未知命令: ${name}` });
        return;
      }
      try {
        const r = await handler(client, args);
        const isSnapshot = (x: unknown): x is StateSnapshot =>
          typeof x === "object" && x !== null && "execution_status" in (x as Record<string, unknown>);
        json(res, 200, { ok: true, data: isSnapshot(r) ? snapshotData(r) : r });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_OPENHANDS_SERVE_COMMAND";
        json(res, 400, { ok: false, code, message });
      }
      return;
    }

    // POST /api/judge/check — 监督端点（subagent-bridge，plan 22）：监督者会话（spawn/resume）+
    // 监督任务书（默认内置，body.task 可覆盖）+ 轮询结论 + 提醒解析。监督桥 bash 调本端点 →
    // 有提醒输出 → 宿主 task 终止 → <notification> 注入主 agent loop（事件驱动，不轮询不阻塞）。
    // 判定权在主 agent：本端点只组装提醒文本（输出空 = 无提醒），不阻断不判定。
    if (method === "POST" && path === "/api/judge/check") {
      // 💭-1 处置：body 用 JudgeCheckRequest 类型化（serve/types.ts 死类型复活——readBody 返回 Record 未引用）
      const body = (await readBody(req)) as Partial<JudgeCheckRequest>;
      const task =
        typeof body.task === "string" && body.task.trim().length > 0 ? body.task : DEFAULT_SUPERVISOR_TASK;
      const session =
        typeof body.session === "string" && body.session.trim().length > 0 ? body.session : undefined;
      try {
        const { output, sessionId } = await runSubagent(client.sessionOps, {
          ...(session !== undefined ? { sessionId: session } : {}),
          task,
          timeoutMs: SUBAGENT_WAIT_TIMEOUT_MS,
        });
        const reminder = parseReminder(output);
        json(res, 200, {
          ok: true,
          data: {
            ...(reminder !== undefined ? { reminder } : {}),
            judge_session: sessionId,
          },
        });
      } catch (e) {
        // runSubagent 错误码原样透传（ERR_SUBAGENT_BRIDGE_*——监督桥 bash 拿到错误码输出错误 + 退出，
        // notification 带错误信息，主 agent 感知处理）；无 code 兜底 ERR_SUBAGENT_BRIDGE
        const message = e instanceof Error ? e.message : String(e);
        const code =
          e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_SUBAGENT_BRIDGE";
        json(res, 400, { ok: false, code, message });
      }
      return;
    }

    // POST /api/subagent/start — 异步 subagent 委派端点（brain-subagent，plan 23）：
    // body {task, session?} → 无 session → newSession（spawn 壳管控 judge 实例）；有 → 复用 →
    // sendMessage 注入任务书 → **立即返回** {task_id: session_id, session_id}（后台跑由壳会话
    // 承担，serve 不持后台任务——状态直查壳，无 App 级 task 表，符合 Scope 原语）。
    // 错误码：复用 ERR_SUBAGENT_BRIDGE_SPAWN/SEND（runSubagent 已定义）；task 缺失是
    // 端点参数校验 → ERR_OPENHANDS_SERVE_SUBAGENT_TASK（serve 前缀，agent.md 纪律 6）。
    if (method === "POST" && path === "/api/subagent/start") {
      const body = (await readBody(req)) as Partial<SubagentStartRequest>;
      const task = typeof body.task === "string" ? body.task.trim() : "";
      if (task.length === 0) {
        json(res, 400, { ok: false, code: "ERR_OPENHANDS_SERVE_SUBAGENT_TASK", message: "task 必填（任务书）" });
        return;
      }
      const session =
        typeof body.session === "string" && body.session.trim().length > 0 ? body.session : undefined;
      try {
        // spawn/复用 + 注入任务书即返（异步形态——不等完成；等信号由大脑后台 bash + kimi run bash 机制承担）
        let sessionId = session;
        if (sessionId === undefined) {
          try {
            const created = await client.sessionOps.newSession();
            sessionId = created.sessionId;
          } catch (e) {
            throw new SubagentBridgeError(
              SUBAGENT_BRIDGE_ERROR_CODES.SPAWN,
              `spawn subagent 会话失败: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        }
        try {
          await client.sessionOps.sendMessage(sessionId, task);
        } catch (e) {
          throw new SubagentBridgeError(
            SUBAGENT_BRIDGE_ERROR_CODES.SEND,
            `向 subagent 会话 ${sessionId} 发消息失败: ${e instanceof Error ? e.message : String(e)}`,
            { sessionId },
          );
        }
        json(res, 200, { ok: true, data: { task_id: sessionId, session_id: sessionId } });
      } catch (e) {
        // runSubagent 错误码原样透传（ERR_SUBAGENT_BRIDGE_*）；无 code 兜底 ERR_SUBAGENT_BRIDGE
        const message = e instanceof Error ? e.message : String(e);
        const code =
          e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_SUBAGENT_BRIDGE";
        json(res, 400, { ok: false, code, message });
      }
      return;
    }

    // GET /api/sessions — 会话列表（观测面板：本项目 serve 消费层端点，投影壳 conversations/search）
    if (method === "GET" && path === "/api/sessions") {
      const limit = parseLimit(url.searchParams.get("limit"), 20);
      if (limit === null) {
        json(res, 400, { ok: false, code: "ERR_OPENHANDS_SERVE_SESSIONS", message: "limit 必须是正整数" });
        return;
      }
      try {
        const summaries = await client.list();
        // 投影：保留观测页依赖字段（id/execution_status/title/created_at）
        const sessions = summaries.slice(0, limit).map((s) => ({
          id: s.sessionId,
          execution_status: s.executionStatus,
          title: s.title,
          created_at: s.createdAt,
          updated_at: s.updatedAt,
        }));
        json(res, 200, { ok: true, sessions });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_OPENHANDS_SERVE_SESSIONS";
        json(res, 400, { ok: false, code, message });
      }
      return;
    }

    // GET /api/sessions/{id}/events?limit=N — 会话历史事件（观测面板历史加载，投影壳 events/search）
    if (method === "GET" && path.startsWith("/api/sessions/") && path.endsWith("/events")) {
      const id = path.slice("/api/sessions/".length, -"/events".length);
      if (id.length > 0) {
        const limit = parseLimit(url.searchParams.get("limit"), 100);
        if (limit === null) {
          json(res, 400, { ok: false, code: "ERR_OPENHANDS_SERVE_SESSION_EVENTS", message: "limit 必须是正整数" });
          return;
        }
        try {
          const items = await client.sessionEvents({ sessionId: id, limit });
          json(res, 200, { ok: true, items });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_OPENHANDS_SERVE_SESSION_EVENTS";
          json(res, 400, { ok: false, code, message });
        }
        return;
      }
    }

    // GET /api/subagent/{task_id}?timeout=<ms> — 异步 subagent 查询端点（brain-subagent，plan 23）：
    // 查询接口（大脑的 bash / subagent_status 调用）：finished 即返 output；running/error 返状态。
    // timeout 可选：不传 → 单次查询立即返回；传 → **有界挂起**（HTTP 端点能力——bash 一次 curl
    // 等完成信号；等信号由 kimi run bash 机制承担，本项目不实现调用方轮询逻辑）。
    // 错误码：查询路径 status()/finalResponse() 抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT；
    // timeout 参数非法（NaN/负/小数）→ 400 不静默降级（agent.md 纪律 4）。
    if (method === "GET" && path.startsWith("/api/subagent/")) {
      let taskId = "";
      try {
        taskId = decodeURIComponent(path.slice("/api/subagent/".length));
      } catch {
        json(res, 400, { ok: false, code: "ERR_OPENHANDS_SERVE_SUBAGENT_TASK", message: "task_id 编码非法" });
        return;
      }
      if (taskId.length === 0) {
        json(res, 404, { ok: false, code: "ERR_OPENHANDS_SERVE_NOT_FOUND", message: `no route: ${method} ${path}` });
        return;
      }
      const rawTimeout = url.searchParams.get("timeout");
      // 审查 🟡-3/💭-1：空串 → 400（不静默当 0）；有界上限 300_000（对齐 judge 预算，防挂起一天）
      if (rawTimeout !== null && rawTimeout.trim().length === 0) {
        json(res, 400, { ok: false, code: "ERR_OPENHANDS_SERVE_SUBAGENT_TIMEOUT", message: "timeout 空值非法" });
        return;
      }
      const timeoutMs = rawTimeout === null ? 0 : Math.min(Number(rawTimeout), 300_000);
      if (rawTimeout !== null && (!Number.isInteger(timeoutMs) || timeoutMs < 0)) {
        json(res, 400, { ok: false, code: "ERR_OPENHANDS_SERVE_SUBAGENT_TIMEOUT", message: "timeout 必须是非负整数（毫秒，上限 300000）" });
        return;
      }
      try {
        const data = await querySubagent(client.sessionOps, taskId, timeoutMs);
        json(res, 200, { ok: true, data });
      } catch (e) {
        // querySubagent 已统一抛 ERR_SUBAGENT_BRIDGE_TRANSPORT；无 code 兜底同码
        const message = e instanceof Error ? e.message : String(e);
        const code =
          e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_SUBAGENT_BRIDGE_TRANSPORT";
        json(res, 400, { ok: false, code, message });
      }
      return;
    }

    json(res, 404, { ok: false, code: "ERR_OPENHANDS_SERVE_NOT_FOUND", message: `no route: ${method} ${path}` });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 17892, options.host ?? "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : options.port ?? 17892;
  const baseUrl = `http://127.0.0.1:${port}`;
  log(`[serve] 大脑介入通道 listening ${baseUrl}`);

  return {
    baseUrl,
    getClient: () => client,
    close: () =>
      new Promise<void>((done) => {
        for (const w of [...waiters]) w();
        waiters.clear();
        for (const off of unsubscribe) off(); // 退订事件（防 client 生命周期解耦后引用泄漏）
        recorder?.dispose(); // 退订 recorder（trace-recorder 与 serve 同生命周期）
        // 释放 transport 连接（WS）——否则 keep-alive 挂住事件循环、进程不退出（04 审查 🔴-2 同类实证）
        client.close().finally(() => server.close(() => done()));
      }),
  };
}
