// =============================================================================
// src/openhands-serve/serve.ts — 大脑介入通道（serve HTTP 常驻端点）
// 与 CLI 壳共享状态目录（engine.state / engine.facts.jsonl）——serve 常驻，
// CLI 临时，可共存。主 agent 经 HTTP 接入：
//   MA→主：GET /api/events（Fact 增量长轮询——escalate→WAITING 的 engine.upgrade 落盘可读）
//   主→MA：POST /api/command（决策矩阵命令，注册表分发）
// 零新依赖：node:http。测试友好：port 0 随机 + clientFactory 注入。
// 移植自参考源 openhand_service/serve.ts（参考源 = MYPI_REF），裁剪：
// mcp-config（screen 外设未注册）/ allowPrefixes（审批在消费方判定层，适配层不持）。
// trace-recorder（记录端 B 壳内小脑链路）补移植——tracesDir 显式传入才挂（原项目同款）。
// =============================================================================

import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";

import { createOpenHandsClient } from "../openhands-client/index.ts";
import type { OpenHandsClient, StateSnapshot } from "../openhands-client/index.ts";
import { OpenHandsTransport } from "../openhands-client/index.ts";
import { TraceRecorder } from "../openhands-client/trace-recorder.ts";
import type { BufferedEvent, CommandHandler, ServeOptions, ServeServer } from "./types.ts";

export type { ServeOptions, ServeServer } from "./types.ts";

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
