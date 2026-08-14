// =============================================================================
// src/screen-tools/server.ts — screen 工具服务 MCP stdio server
// 移植自参考源 openhand_service/tools/server.ts（参考源 = MYPI_REF），保留逻辑：
//   形态：小脑唯一 MCP 面——经壳 session/new 的 mcpServers 转发，kimi（小脑）连
//   本 server，只见 14 个 screen_* 工具（= check-workflow 白名单，废弃的
//   screen_scroll 不暴露，见 types.ts 注）。screen-mcp 细节在 ScreenMcpBridge
//   （tools/screen-bridge.ts），本文件只做协议分发。
// 协议（对齐 engine MCP server 模式，冻结参考）：stdio JSON-RPC 2.0，每行一个
//   JSON 消息；stdout 只走协议，日志走 stderr；每个工具调用 5s 超时预算。
// 测试友好：input/output 可注入（默认 process.stdin/stdout）。
// =============================================================================

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { dispatchScreenTool, type DispatchContext } from "./dispatch.ts";
import { withTimeout } from "./timeout.ts";
import { SCREEN_TYPE_TIMEOUT_MS } from "./screen-bridge.ts";
import type { MCPToolInfo } from "../tools/builtins/mcp/mcp-client.ts";

/** 单工具调用超时（对齐一步 ≤5s 验收标准） */
const TOOL_TIMEOUT_MS = 5000;

export interface ScreenToolServerOptions extends DispatchContext {
  /** 协议版本（对齐 engine 已验证的 MCP 版本） */
  protocolVersion?: string;
  /** 工具面（唯一事实源 = screen-mcp 引擎，运行时 tools/list 获取） */
  tools: MCPToolInfo[];
  /** 输入流（默认 process.stdin） */
  input?: Readable;
  /** 输出流（默认 process.stdout——只走协议） */
  output?: Writable;
  /** 单工具超时（默认 5000ms，测试可缩短） */
  toolTimeoutMs?: number;
  /** serverInfo（默认 mypi-screen-tools） */
  serverInfo?: { name: string; version: string };
}

export interface ScreenToolServer {
  close(): void;
}

/** 启动 MCP stdio server（单进程一个实例；close 后不可复用） */
export function startScreenToolServer(options: ScreenToolServerOptions): ScreenToolServer {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const protocolVersion = options.protocolVersion ?? "2024-11-05";
  const toolTimeoutMs = options.toolTimeoutMs ?? TOOL_TIMEOUT_MS;
  const serverInfo = options.serverInfo ?? { name: "mypi-screen-tools", version: "0.1.0" };

  const ctx: DispatchContext = {
    call: options.call,
    py: options.py,
    digest: options.digest,
  };

  let closed = false;

  const respond = (msg: Record<string, unknown>) => {
    if (closed) return;
    output.write(JSON.stringify(msg) + "\n");
  };

  const handle = async (raw: string) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      // 非 JSON 行（启动日志等）——忽略（协议外）
      return;
    }
    const { id, method, params } = msg;

    if (method === "initialize") {
      respond({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo,
        },
      });
      return;
    }
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      // 通知，无响应
      return;
    }
    if (method === "ping") {
      respond({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (method === "tools/list") {
      respond({ jsonrpc: "2.0", id, result: { tools: options.tools } });
      return;
    }
    if (method === "tools/call") {
      const p = params as { name?: unknown; arguments?: Record<string, unknown> } | undefined;
      const name = String(p?.name ?? "");
      try {
        // plan 53 Step 15：screen_type 超时放宽（长文本人类化输入 52 字符可 >5s 实证——统一 5s 预算例外；
        // 其余工具保持 toolTimeoutMs 对齐一步 ≤5s 验收标准；与 screen-bridge per-tool 超时一致）
        const toolTimeout = name === "screen_type" ? SCREEN_TYPE_TIMEOUT_MS : toolTimeoutMs;
        const result = await withTimeout(
          dispatchScreenTool(ctx, name, p?.arguments ?? {}),
          toolTimeout,
          name,
        );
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
    // 未知方法：JSON-RPC method not found
    respond({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  };

  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (trimmed.length > 0) void handle(trimmed);
  });

  return {
    close() {
      if (closed) return;
      closed = true;
      rl.close();
      // output 由调用方管理（进程退出时由 spawn 方关闭），本处不关闭
    },
  };
}
