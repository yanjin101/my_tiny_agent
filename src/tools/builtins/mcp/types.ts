/**
 * MCP 协议最小类型集（MVP 子集：initialize / tools/list / tools/call）。
 *
 * 对齐 MCP 规范（2025-06-18 协议版本）——只声明 stdio 场景必需的部分，
 * 不引入 OAuth/流式/资源/提示等重件（生态成熟后再扩展）。
 */

/** mcp_call 工具参数 */
export interface MCPCallArgs {
  /** MCP server 名（config.toml [mcp.servers] 中的键） */
  server: string;
  /** server 上的工具名（如 Windows-MCP 的 Snapshot/Screenshot） */
  tool: string;
  /** 工具参数（透传给 MCP tools/call） */
  args?: Record<string, unknown>;
}

/** MCP server 配置（来自 config.toml [mcp.servers.<name>]） */
export interface McpServerConfig {
  /** 启动命令（如 venv 内 python 可执行文件路径） */
  command: string;
  /** 命令参数（如 ["-m", "windows_mcp", "serve"]） */
  args: string[];
  /** 是否启用（false = 跳过，mcp_call 返回禁用错误） */
  enabled: boolean;
}

/** 完整 MCP 配置（config.toml [mcp] 节） */
export interface McpConfig {
  /** 总开关（false = 所有 mcp_call 返回禁用） */
  enabled: boolean;
  /** server 名 → 配置 */
  servers: Record<string, McpServerConfig>;
}

// ---------------------------------------------------------------------------
// MCP 协议 JSON-RPC 消息（最小子集）
// ---------------------------------------------------------------------------

/** JSON-RPC 请求 */
export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

/** JSON-RPC 通知（无 id，不需要响应） */
export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

/** JSON-RPC 响应（成功） */
export interface JsonRpcSuccess<T = unknown> {
  jsonrpc: "2.0";
  id: number;
  result: T;
}

/** JSON-RPC 响应（错误） */
export interface JsonRpcError {
  jsonrpc: "2.0";
  id: number;
  error: { code: number; message: string; data?: unknown };
}

/** MCP initialize 请求参数 */
export interface InitializeParams {
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  clientInfo: { name: string; version: string };
}

/** MCP initialize 响应 result */
export interface InitializeResult {
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  serverInfo: { name: string; version: string };
  instructions?: string;
}

/** MCP tools/list 响应中的工具描述 */
export interface MCPToolInfo {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

/** MCP tools/call 响应 result */
export interface CallToolResult {
  content?: Array<{ type: string; text?: string; image?: string; mimeType?: string }>;
  isError?: boolean;
  structuredContent?: unknown;
}

/** MCP 协议版本（2025-06-18 稳定版） */
export const MCP_PROTOCOL_VERSION = "2025-06-18";
