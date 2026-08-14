// =============================================================================
// src/screen-tools/index.ts — screen 工具服务门面
// 移植自参考源 openhand_service/tools/index.ts（参考源 = MYPI_REF），适配：
//   McpClient/McpClientError/MCP_PROTOCOL_VERSION 复用 src/tools/builtins/mcp/
//     mcp-client.ts（06 已移植，本文件不复制 mcp-client）。
// 形态：小脑唯一 MCP 面（MCP stdio/http server），screen-mcp 内部封装。
// 组装：ScreenMcpBridge（spawn 自研 screen-mcp）+ dispatch（screen_* 工具）+ server（协议）。
// =============================================================================

import { ScreenMcpBridge, ScreenMcpBridgeError, resolveScreenMcpBin, type ScreenMcpBridgeOptions } from "./screen-bridge.ts";
import { dispatchScreenTool, type DispatchContext } from "./dispatch.ts";
import { startScreenToolServer, type ScreenToolServer, type ScreenToolServerOptions } from "./server.ts";
import { EXPOSED_TOOL_NAMES, OBSERVE_TOOL_NAMES, type ScreenToolSchema } from "./types.ts";
import { digestPerceive, extractPerceive, trackProgress, normalizeProgressKey } from "./digest.ts";
import { throttledMouse, MOUSE_MIN_INTERVAL_MS } from "./throttle.ts";
import { withTimeout, TimeoutError } from "./timeout.ts";
import { McpClient, McpClientError, MCP_PROTOCOL_VERSION, type MCPToolInfo } from "../tools/builtins/mcp/mcp-client.ts";

export {
  ScreenMcpBridge,
  ScreenMcpBridgeError,
  resolveScreenMcpBin,
  type ScreenMcpBridgeOptions,
  dispatchScreenTool,
  type DispatchContext,
  startScreenToolServer,
  type ScreenToolServer,
  type ScreenToolServerOptions,
  type ScreenToolSchema,
  EXPOSED_TOOL_NAMES,
  OBSERVE_TOOL_NAMES, // plan 56：大脑只读观察白名单（cu_observe 用——感知类 7 工具，plan 59 +screen_icons）
  digestPerceive,
  extractPerceive,
  trackProgress,
  normalizeProgressKey,
  throttledMouse,
  MOUSE_MIN_INTERVAL_MS,
  withTimeout,
  TimeoutError,
  McpClient,
  McpClientError,
  MCP_PROTOCOL_VERSION,
};

/** 组装完整 screen 工具服务（ScreenMcpBridge + server）——main 入口（工具面运行时从引擎拉） */
export async function startScreenToolService(options: {
  bridge?: ScreenMcpBridgeOptions;
  server?: Omit<ScreenToolServerOptions, "call" | "tools">;
}): Promise<{ server: ScreenToolServer; bridge: ScreenMcpBridge; tools: MCPToolInfo[] }> {
  const bridge = new ScreenMcpBridge(options.bridge);
  // 工具面 schema 唯一事实源 = 引擎（MCP tools/list 运行时），暴露面按白名单过滤（小脑可见 15 个，plan 56 +screen_input_method + plan 59 screen_icons）
  const tools = (await bridge.listTools()).filter((t) => EXPOSED_TOOL_NAMES.includes(t.name));
  const server = startScreenToolServer({
    ...options.server,
    tools,
    call: (tool: string, args: Record<string, unknown>) => bridge.call(tool, args),
  });
  return { server, bridge, tools };
}

/** http 长驻版：ScreenMcpBridge + http-mcp 传输层，service 拉起的进程入口 */
export async function startScreenToolServiceHttp(options: {
  port: number;
  bridge?: ScreenMcpBridgeOptions;
}): Promise<{ server: import("./http-mcp.ts").HttpMcpServer; bridge: ScreenMcpBridge }> {
  const { startHttpMcpServer } = await import("./http-mcp.ts");
  const bridge = new ScreenMcpBridge(options.bridge);
  // 工具面 schema 唯一事实源 = 引擎（MCP tools/list 运行时），暴露面按白名单过滤（小脑可见 15 个，plan 56 +screen_input_method + plan 59 screen_icons）
  const tools = (await bridge.listTools()).filter((t) => EXPOSED_TOOL_NAMES.includes(t.name));
  const server = await startHttpMcpServer({
    port: options.port,
    name: "screen-tools",
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description ?? "",
      inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
    })),
    callTool: (tool, args) => bridge.call(tool, args),
  });
  return { server, bridge };
}
