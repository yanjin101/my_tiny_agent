// =============================================================================
// src/openhands-tools/subagent-mcp/subagent-mcp.ts — 大脑委派 subagent 工具面
// （brain-subagent，plan 23——MCP 版 runSubagent 的入口：subagent_start/subagent_status）
// 形态：http 长驻 MCP（:8127，service 管理）+ stdio（壳 mcpServers spawn）。
// **后端形态选择：直连 openhands-client（sessionOps）**，不经 serve HTTP：
//   - 依赖方向：openhands-tools 只 import openhands-client 门面（ESM 环消除），不反向依赖 serve
//   - MCP server 自身就是消费方（复用 createOpenHandsClient + sessionOps，与 e2e-mcp 同模式）
//   - 少一跳网络（直连壳），且不依赖 serve 进程存活
//   serve 异步端点（HTTP）是"无 MCP 时的通用入口"（主 agent/脚本 curl）；本 MCP 给大脑。
// 异步形态：subagent_start spawn/复用会话 + 注入任务书**即返** task_id（= session_id），
//   不等完成（后台跑由壳会话承担——judge 实例 agent-server 管控，生命周期/审批/事件流可观测）。
//   等完成信号由大脑后台 bash 承担（kimi run bash 机制：bash 退出 → notification 注入大脑
//   loop）——**本项目不实现轮询/长轮询逻辑**（坑 44/53：大脑不 sleep+tail 阻塞旁观）。
//   subagent_status 是 run() 内的单次查询（查壳当前状态/结果），不挂起。
// =============================================================================

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createOpenHandsClient, OpenHandsTransport } from "../../openhands-client/index.ts";
import { Status, SubagentBridgeError, SUBAGENT_BRIDGE_ERROR_CODES } from "../../openhands-client/index.ts";
import type { OpenHandsClient, SessionOps } from "../../openhands-client/index.ts";
import { jsonSchemaToZodShape } from "../http-mcp.ts";
import { withTimeout } from "../timeout.ts";
import { ENV, type ClientFactory } from "../types.ts";

/** subagent 会话 state dir（sessionOps 直通不经状态机，目录仅 StateStore/FactLog 初始化用） */
const SUBAGENT_STATE_DIR = `${ENV.stateDir}/subagent-mcp`;

/** 默认客户端工厂：连壳（复用 e2e-mcp 的 OpenHandsTransport 形态——baseUrl env 注入） */
function defaultClientFactory(workDir: string): OpenHandsClient {
  return createOpenHandsClient({
    dir: SUBAGENT_STATE_DIR,
    transport: new OpenHandsTransport({
      baseUrl: ENV.baseUrl,
      workspacePath: workDir,
      acpCommand: ["kimi", "acp"],
    }),
  });
}

/** 非终态白名单（对齐 run-subagent.ts / serve.ts querySubagent 同语义——8 态中可恢复/进行中） */
const SUBAGENT_NON_TERMINAL: ReadonlySet<string> = new Set([
  Status.RUNNING,
  Status.PAUSED,
  Status.WAITING,
  Status.IDLE,
]);

// ---------------------------------------------------------------------------
// 工具面（大脑委派 subagent，唯一）
// ---------------------------------------------------------------------------

export const TOOLS = [
  {
    name: "subagent_start",
    description:
      "异步委派 subagent（大脑 subagent 委派入口）：spawn 壳管控的 judge 实例（无 session）/ 复用会话（有 session）并注入任务书，**立即返回** task_id（= session_id——壳会话，生命周期归 serve/壳管，审批/事件流经壳可观测）。后台执行由壳会话承担。**等完成信号用后台 bash**（Bash(run_in_background=true) 等 notification 注入，kimi run bash 机制——不要自己轮询/长轮询）。参数：task（任务书，必填）、session（复用会话 id，可选）。返回 {task_id, session_id}。",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "任务书（subagent 要执行的 prompt）" },
        session: { type: "string", description: "复用会话 id（可选——kimi 历史累积；无则新 spawn）" },
      },
      required: ["task"],
    },
  },
  {
    name: "subagent_status",
    description:
      "查询 subagent 状态（run() 内单次查询，**不挂起**）：查壳会话 execution_status——finished → {status:'finished', output}（finalResponse 最终输出）；终态非 finished（error/stuck 等）→ {status:'error'}；未完成 → {status:'running'}。**等完成信号用后台 bash**（Bash(run_in_background=true) 等 notification；或 bash 内 curl serve GET /api/subagent/{task_id}?timeout=<ms> 有界挂起——kimi run bash 机制，不要自己轮询）。参数：task_id（subagent_start 返回，必填）、timeout（等待预算提示，毫秒——本工具单次查询不挂起）。返回 {status, output?, session_id}。",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "subagent_start 返回的 task_id（= session_id）" },
        timeout: { type: "number", description: "等待预算提示（毫秒）——工具单次查询不挂起" },
      },
      required: ["task_id"],
    },
  },
];

// ---------------------------------------------------------------------------
// 工具实现（每次调用新建 client——sessionOps 直通不经状态机，无缓存需求：
// task 生命周期在壳会话，本模块不持 per-task 状态——无无主状态，Scope 原语）
// ---------------------------------------------------------------------------

let clientFactory: ClientFactory = (workDir) => defaultClientFactory(workDir);

/** 注入客户端工厂（测试 mock；真实 = defaultClientFactory 连壳） */
export function setClientFactory(factory: ClientFactory | null): void {
  clientFactory = factory ?? ((workDir: string) => defaultClientFactory(workDir));
}

/** 传输调用包装：status()/finalResponse() 抛错统一归 ERR_SUBAGENT_BRIDGE_TRANSPORT（对齐骨架） */
async function wrapTransport<T>(sid: string, action: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new SubagentBridgeError(
      SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT,
      `subagent 会话 ${sid} ${action}: ${e instanceof Error ? e.message : String(e)}`,
      { sessionId: sid },
    );
  }
}

/** 工具分发（导出供测试直接调用；clientFactory 注入 mock） */
export async function handleCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "subagent_start": {
      const task = typeof args.task === "string" ? args.task.trim() : "";
      if (task.length === 0) throw new Error("subagent_start: task 必填（任务书）");
      const session = typeof args.session === "string" && args.session.trim().length > 0 ? args.session : undefined;
      const client = clientFactory(ENV.projectRoot);
      // spawn/复用 + 注入任务书即返（异步形态——不等完成；等信号由大脑后台 bash 承担）
      let sessionId = session;
      try {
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
      } finally {
        // 审查 🟡-1：关闭本进程 WS 事件流订阅（每次调用新建 client → connectEventsWs 泄漏 socket）——
        // close 只关连接不改状态；judge 实例会话在壳侧继续跑（壳管生命周期）
        await client.close().catch(() => {});
      }
      return { task_id: sessionId, session_id: sessionId };
    }
    case "subagent_status": {
      const taskId = typeof args.task_id === "string" ? args.task_id.trim() : "";
      if (taskId.length === 0) throw new Error("subagent_status: task_id 必填");
      const sessionOps: SessionOps = clientFactory(ENV.projectRoot).sessionOps;
      const st = await wrapTransport(taskId, "状态查询失败", () => sessionOps.status(taskId));
      const sts = st?.executionStatus ?? "";
      if (sts === Status.FINISHED) {
        const resp = await wrapTransport(taskId, "读取最终输出失败", () => sessionOps.finalResponse(taskId));
        return { status: "finished", output: resp.response, session_id: taskId };
      }
      // 终态非 finished（error/stuck/deleting）→ error；未完成（非终态/空状态）→ running
      if (sts !== "" && !SUBAGENT_NON_TERMINAL.has(sts)) {
        return { status: "error", session_id: taskId };
      }
      return { status: "running", session_id: taskId };
    }
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

/** MCP stdio 协议分发（测试入口：mock streams + clientFactory 注入） */
export function startSubagentMcpServer(options: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  clientFactory?: (workDir: string) => OpenHandsClient;
} = {}): { close(): void } {
  if (options.clientFactory) setClientFactory(options.clientFactory);
  const server = new McpServer({ name: "subagent-mcp", version: "0.1.0" });
  for (const t of TOOLS) {
    // 与 http-mcp 同 API（tool() 旧签名 + jsonSchemaToZodShape——registerTool 新签名 cb 类型推断不兼容）
    server.tool(t.name, t.description, jsonSchemaToZodShape(t.inputSchema), async (args: Record<string, unknown>) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await handleCall(t.name, args ?? {})) }] };
      } catch (e) {
        return { content: [{ type: "text", text: (e as Error).message }], isError: true };
      }
    });
  }
  const transport = new StdioServerTransport(
    (options.input ?? process.stdin) as never,
    (options.output ?? process.stdout) as never,
  );
  void server.connect(transport);
  return { close: () => { void server.close(); } };
}

// ---------------------------------------------------------------------------
// 入口（--http --port，service 管理）
// ---------------------------------------------------------------------------

if (import.meta.main) {
  const httpFlag = process.argv.includes("--http");
  const portArg = process.argv.indexOf("--port");
  const port = portArg !== -1 ? Number(process.argv[portArg + 1]) : 8127;

  if (httpFlag) {
    const { startHttpMcpServer } = await import("../http-mcp.ts");
    // 单工具调用超时（对齐 e2e-mcp http 30s——http 模式无 stdio 的 withTimeout 包装，防壳 REST 卡死挂起）
    const TOOL_TIMEOUT_MS = 30_000;
    const server = await startHttpMcpServer({
      port,
      name: "subagent-mcp",
      tools: TOOLS,
      callTool: async (name: string, args: Record<string, unknown>) =>
        withTimeout(handleCall(name, args), TOOL_TIMEOUT_MS, name),
    });
    console.error(`[subagent-mcp] 启动 OK port=${server.port}（service 管理生命周期）`);
    process.on("SIGINT", async () => { await server.close(); process.exit(0); });
    process.on("SIGTERM", async () => { await server.close(); process.exit(0); });
  } else {
    // stdio 入口（壳 mcpServers spawn）
    const server = startSubagentMcpServer({});
    process.on("SIGINT", () => { server.close(); process.exit(0); });
    process.on("SIGTERM", () => { server.close(); process.exit(0); });
    process.on("uncaughtException", (e) => {
      process.stderr.write(`[subagent-mcp] uncaught: ${e?.stack ?? String(e)}\n`);
    });
  }
}
