// =============================================================================
// src/openhands-tools/brain-link.ts — brain-link MCP server（cu_* 工具面）
// 形态（参考源 = MYPI_REF openhand_service/tools/ 工具面模块）：消费层
//   （openhands-client）包装成 MCP server 暴露给大脑——大脑经 cu_* 工具控制小脑。
//   分层：cerebellum（小脑控制，10 工具）/ review（复盘沉淀，1 工具）。
// 移植适配：
//   - 删残留 ApprovalPolicy import（未使用，无死代码）
//   - 硬编码路径全 env 注入（ENV.stateDir / ENV.goalMemoryRoot，弃参考源 mcp_service 布局）
//   - cu_run 注入 header 泛化（去 screen 工具限定——本项目 computer-use 未注册，小脑通用）
//   - OH_CEREBELLUM_MCP_CONFIG service 托管注入（plan 34：小脑会话挂 screen-tools screen_* 白名单禁 bash）
// 协议：手写 stdio JSON-RPC 2.0（零 SDK 依赖）；stdout 只走协议，日志走 stderr。
// 多会话：每 target 独立 OpenHandsClient 实例（独立 StateStore/EventBus），状态由壳统一管理。
// =============================================================================

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { createOpenHandsClient } from "../openhands-client/index.ts";
import type { OpenHandsClient } from "../openhands-client/index.ts";
import { OpenHandsTransport } from "../openhands-client/index.ts";
import type { EngineEvent, SignalEvent } from "../openhands-client/index.ts";
import { withTimeout } from "./timeout.ts";
import { ENV, type BrainLinkServerOptions, type ToolDef } from "./types.ts";

/** 单工具调用超时（长轮询除外） */
const TOOL_TIMEOUT_MS = 30_000;
/** 长轮询事件超时（默认 10s，看门狗兜底 30s） */
const EVENT_TIMEOUT_MS = 10_000;
const EVENT_WATCHDOG_MS = 30_000;

// ---------------------------------------------------------------------------
// 工具面定义（MCP tools/list 返回；业务层工具面，消费层原语同构）
// ---------------------------------------------------------------------------

const TOOLS: ToolDef[] = [
  // ---- cerebellum（大脑 → 小脑控制）----
  {
    name: "cu_run",
    description:
      "启动小脑 run：读 workflow 文件内容注入小脑会话执行（IDLE→RUNNING）。参数：workflow（**workflow 文件路径，必填——server 读文件内容注入 instruction，不靠小脑自觉读文件；传全文内容会读文件失败**）、instruction（可选补充指令）、workDir（可选）、model（可选）。",
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "string", description: "workflow 文件路径（server 读内容注入 instruction——坑 59：不靠小脑自觉读文件，防空转）" },
        instruction: { type: "string" },
        workDir: { type: "string" },
        model: { type: "string" },
      },
      required: ["workflow"],
    },
  },
  {
    name: "cu_abort",
    description: "中止小脑 run 并重置（STUCK/WAITING→IDLE）。无参数。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cu_resume",
    description: "恢复小脑 run（PAUSED/WAITING/STUCK/ERROR→RUNNING），可带 instruction 指令。",
    inputSchema: { type: "object", properties: { instruction: { type: "string" } } },
  },
  {
    name: "cu_pause",
    description: "温和暂停小脑（RUNNING→PAUSED，等当前工具调用收尾 ≤15s）。无参数。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cu_interrupt",
    description: "立即打断小脑（RUNNING→PAUSED，含 mid-LLM）。无参数。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cu_confirm",
    description: "审批放行小脑 WAITING（WAITING→RUNNING），可带 instruction。无参数或 instruction。",
    inputSchema: { type: "object", properties: { instruction: { type: "string" } } },
  },
  {
    name: "cu_finish",
    description: "小脑中止收尾（STUCK/WAITING→FINISHED，WAITING 拒绝挂起确认）。reason 可选。",
    inputSchema: { type: "object", properties: { reason: { type: "string" } } },
  },
  {
    name: "cu_cleanup",
    description: "清理小脑会话（任意→IDLE，删除窗口）。无参数。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cu_status",
    description: "小脑状态快照（无副作用）。无参数。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cu_get_events",
    description:
      "小脑事件长轮询（增量）：after=上次游标，阻塞 ≤10s（看门狗 30s 兜底），有事件即返/超时兜底返回空。返回 {events, next_seq}。",
    inputSchema: {
      type: "object",
      properties: { after: { type: "number" } },
    },
  },
  // ---- review（大脑复盘沉淀）----
  {
    name: "cu_review",
    description:
      "复盘沉淀（业务层工具面）：大脑完成闭环后写 goal_memory 的 workflow 修订 / 坑记录 / 审计。参数：path（目标文件）、content（完整内容，覆盖写）。",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "目标文件绝对路径（goal_memory 下）" },
        content: { type: "string", description: "文件内容（覆盖写）" },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// 每 target 的 client 实例
// ---------------------------------------------------------------------------
interface TargetCtx {
  /** target 名（仅 cerebellum——brain_* 监督工具已删，主 agent 监督入口统一 e2e） */
  name: "cerebellum";
  client: OpenHandsClient;
  transport: OpenHandsTransport;
  /** 本地 state dir（run 前清 engine.facts——壳才是权威，本地是镜像） */
  stateDir: string;
  /** 事件缓冲（环形 200）+ 长轮询 waiters */
  events: Array<{ seq: number; ev: EngineEvent | SignalEvent }>;
  seq: number;
  waiters: Set<() => void>;
}

function makeTransport(workDir: string, mcpConfigJson: string | undefined): OpenHandsTransport {
  let mcpConfig: Record<string, unknown> | undefined;
  if (mcpConfigJson !== undefined && mcpConfigJson.length > 0) {
    try {
      mcpConfig = JSON.parse(mcpConfigJson) as Record<string, unknown>;
    } catch {
      process.stderr.write(`[brain-link] 忽略非法 mcpConfig: ${mcpConfigJson}\n`);
    }
  }
  return new OpenHandsTransport({
    baseUrl: ENV.baseUrl,
    workspacePath: workDir,
    acpCommand: ["kimi", "acp"],
    ...(mcpConfig !== undefined ? { mcpConfig } : {}),
  });
}

/** 事件缓冲（target 独立）——subscribe 时挂 client.onEngine/onSignal */
function attachEventSink(ctx: TargetCtx): void {
  const record = (ev: EngineEvent | SignalEvent) => {
    ctx.events.push({ seq: ++ctx.seq, ev });
    if (ctx.events.length > 200) ctx.events.shift();
    for (const w of [...ctx.waiters]) w();
    ctx.waiters.clear();
  };
  ctx.client.onEngine((ev) => record(ev));
  ctx.client.onSignal((ev) => record(ev));
}

/** 长轮询读取：after 增量 + 看门狗兜底 */
async function longPollEvents(ctx: TargetCtx, after: number, timeoutMs: number): Promise<{ events: unknown[]; next_seq: number }> {
  const drain = () => ctx.events.filter((e) => e.seq > after).map((e) => ({ seq: e.seq, ...e.ev }));
  let newer = drain();
  if (newer.length === 0) {
    const waitMs = Math.min(timeoutMs, EVENT_WATCHDOG_MS);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        ctx.waiters.delete(onEvent);
        resolve();
      }, waitMs);
      const onEvent = () => {
        clearTimeout(timer);
        resolve();
      };
      ctx.waiters.add(onEvent);
    });
    newer = drain();
  }
  return { events: newer, next_seq: ctx.seq };
}

// ---------------------------------------------------------------------------
// 目标路由：cu_* → cerebellum
// ---------------------------------------------------------------------------
class BrainLinkServer {
  private readonly targets = new Map<string, TargetCtx>();
  private closed = false;

  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
    private readonly goalMemoryRoot?: string,
  ) {}

  private targetFor(name: string): TargetCtx | null {
    return this.targets.get(name) ?? null;
  }

  private async ensureCerebellum(): Promise<TargetCtx> {
    const existing = this.targetFor("cerebellum");
    if (existing !== null) return existing;
    return this.createTarget();
  }

  private async createTarget(): Promise<TargetCtx> {
    // 每个 target 独立 client + 独立 transport（状态由壳统一管理，不落本地）。
    // per-target 独立 state dir 隔离（坑 50：共享目录会被残留 running 状态污染）。
    const name: "cerebellum" = "cerebellum";
    const mcpConfigJson = ENV.cerebellumMcpConfig;
    const workDir = process.env.OH_WORKDIR ?? ENV.projectRoot;
    const transport = makeTransport(workDir, mcpConfigJson);
    const stateDir = `${ENV.stateDir}/brain-link-${name}`; // per-target 独立 state dir
    const client = createOpenHandsClient({
      dir: stateDir,
      transport,
    });
    const ctx: TargetCtx = {
      name,
      client,
      transport,
      stateDir,
      events: [],
      seq: 0,
      waiters: new Set(),
    };
    this.targets.set(name, ctx);
    attachEventSink(ctx);
    return ctx;
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === "cu_run" || name === "cu_abort" || name === "cu_resume" || name === "cu_pause" ||
        name === "cu_interrupt" || name === "cu_confirm" || name === "cu_finish" ||
        name === "cu_cleanup" || name === "cu_status" || name === "cu_get_events") {
      const ctx = await this.ensureCerebellum();
      return this.callCerebellum(ctx, name, args);
    }
    if (name === "cu_review") {
      return this.callReview(args);
    }
    throw new Error(`unknown tool: ${name}`);
  }

  private async callCerebellum(ctx: TargetCtx, name: string, args: Record<string, unknown>): Promise<unknown> {
    const c = ctx.client;
    switch (name) {
      case "cu_run": {
        // 坑 59 修复（参考源）：workflow 路径 → 读文件内容注入 instruction（不靠小脑
        // 自觉读文件——收到 "workflow:<path>" 会空转乱调工具）。workflow 内容拼进 prompt。
        // 本项目语义（15-session-reuse）：小脑 = 角色级固定会话——run 复用 session_id，
        // 任务状态每轮重置（run 内部 FINISHED→resetTaskState 处理，消费方无需显式调）。
        if (typeof args.workflow !== "string" || args.workflow.length === 0) {
          throw new Error("cu_run: workflow 必填（workflow 文件路径）");
        }
        try {
          const { rmSync } = await import("node:fs");
          rmSync(`${ctx.stateDir}/engine.facts.jsonl`, { force: true }); // 任务审计每轮清合理
        } catch { /* 清理失败不阻塞 */ }
        let instruction = typeof args.instruction === "string" ? args.instruction : "";
        try {
          const { readFileSync } = await import("node:fs");
          const content = readFileSync(args.workflow, "utf-8");
          const header = `你是被管小脑会话。严格执行下面的 workflow（内容已注入，无需读文件）。\n\n【执行契约】\n1. 按 workflow 阶段顺序执行，每个阶段完成/失败输出阶段汇报 JSON。\n2. 最终输出结论 JSON。\n\n`;
          instruction = `${header}${content}\n\n${instruction ? `额外指令：${instruction}` : ""}`;
        } catch (e) {
          throw new Error(`cu_run: workflow 读取失败 ${args.workflow}: ${(e as Error)?.message}`);
        }
        return c.run({
          ...(instruction.length > 0 ? { instruction } : {}),
          ...(typeof args.workDir === "string" ? { workDir: args.workDir } : {}),
          ...(typeof args.model === "string" ? { model: args.model } : {}),
          // plan 35 终局：per-run 会话级注入——小脑会话走审批流（bash 被门控，
          // screen_* 白名单 approve）；主 agent 独立会话不传保持 yolo
          sessionMode: "default",
        });
      }
      case "cu_abort":
        return c.abort();
      case "cu_resume":
        return c.resume({ ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}) });
      case "cu_pause":
        return c.pause();
      case "cu_interrupt":
        return c.interrupt();
      case "cu_confirm":
        return c.confirm({ ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}) });
      case "cu_finish":
        return c.finish(typeof args.reason === "string" ? args.reason : undefined);
      case "cu_cleanup":
        return c.cleanup();
      case "cu_status":
        return c.status();
      case "cu_get_events":
        return longPollEvents(ctx, Number(args.after ?? 0), EVENT_TIMEOUT_MS);
      default:
        throw new Error(`unknown cerebellum tool: ${name}`);
    }
  }

  private async callReview(args: Record<string, unknown>): Promise<unknown> {
    const path = String(args.path ?? "");
    const content = String(args.content ?? "");
    if (path.length === 0) throw new Error("cu_review: path 必填");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const { dirname, join, resolve, sep } = await import("node:path");
    // 写白名单（根源控制点）：path 必须落在 goal_memory 根下（resolve 防 ../ 逃逸）
    // 默认 = ENV.goalMemoryRoot（env 注入）；测试可注入覆盖
    const root = this.goalMemoryRoot ?? join(ENV.goalMemoryRoot);
    const resolvedRoot = resolve(root);
    const resolvedPath = resolve(path);
    if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(resolvedRoot + sep)) {
      throw new Error(`cu_review: 拒绝——path 必须在 goal_memory 白名单内（${resolvedRoot}）: ${path}`);
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf-8");
    return { ok: true, path };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const ctx of this.targets.values()) {
      ctx.waiters.clear();
    }
  }
}

// ---------------------------------------------------------------------------
// MCP stdio 协议分发
// ---------------------------------------------------------------------------
export function startBrainLinkServer(options: Partial<BrainLinkServerOptions> = {}): { close(): void } {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const toolTimeoutMs = options.toolTimeoutMs ?? TOOL_TIMEOUT_MS;
  const server = new BrainLinkServer(input, output, options.goalMemoryRoot);

  const respond = (msg: Record<string, unknown>) => {
    if (server === null) return;
    output.write(JSON.stringify(msg) + "\n");
  };

  const handle = async (raw: string) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return; // 非 JSON 行（协议外）
    }
    const { id, method, params } = msg;

    if (method === "initialize") {
      respond({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "mypi-brain-link", version: "0.1.0" },
        },
      });
      return;
    }
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return; // 通知无响应
    }
    if (method === "ping") {
      respond({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (method === "tools/list") {
      respond({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }
    if (method === "tools/call") {
      const p = params as { name?: unknown; arguments?: Record<string, unknown> } | undefined;
      const name = String(p?.name ?? "");
      try {
        const result = await withTimeout(server.call(name, p?.arguments ?? {}), toolTimeoutMs, name);
        respond({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
      } catch (e) {
        respond({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e) }) }],
            isError: true,
          },
        });
      }
      return;
    }
    respond({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  };

  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (trimmed.length > 0) void handle(trimmed);
  });

  return {
    close() {
      server.close();
      rl.close();
    },
  };
}

// ---- 进程入口（作为主模块 spawn 时）----
// 由壳 mcpServers spawn；stdout 只走协议。
if (import.meta.main) {
  // 支持 --http 模式（http 长驻，service 管理；替代 stdio 入口防孤儿进程）
  const httpFlag = process.argv.includes("--http");
  if (httpFlag) {
    const portArg = process.argv.indexOf("--port");
    const port = portArg !== -1 ? Number(process.argv[portArg + 1]) : 8125;
    const { startHttpMcpServer } = await import("./http-mcp.ts");
    // 单例（每请求新建会丢 targets/events cursor——长轮询 cu_get_events 跨请求
    // 必须共享同一 BrainLinkServer 实例；http 长驻进程内一次创建）
    const bs = new BrainLinkServer(process.stdin, process.stdout);
    const server = await startHttpMcpServer({
      port,
      name: "brain-link",
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      // 单工具调用超时（对齐 stdio 30s——http 模式无 stdio 的 withTimeout 包装，防壳 REST 卡死挂起）
      callTool: (name, args) => withTimeout(bs.call(name, args), TOOL_TIMEOUT_MS, name),
    });
    console.error(`[brain-link-http] 启动 OK port=${server.port}（service 管理生命周期）`);
    process.on("SIGINT", async () => {
      await server.close();
      process.exit(0);
    });
    process.on("SIGTERM", async () => {
      await server.close();
      process.exit(0);
    });
    process.on("uncaughtException", (e) => {
      process.stderr.write(`[brain-link-http] uncaught: ${e?.stack ?? String(e)}\n`);
    });
  } else {
    const server = startBrainLinkServer({});
    process.on("SIGINT", () => {
      server.close();
      process.exit(0);
    });
    process.on("SIGTERM", () => {
      server.close();
      process.exit(0);
    });
    process.on("uncaughtException", (e) => {
      process.stderr.write(`[brain-link] uncaught: ${e?.stack ?? String(e)}\n`);
    });
  }
}
