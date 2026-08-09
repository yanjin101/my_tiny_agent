/**
 * McpClient — 轻量 MCP 客户端（stdio 传输，JSON-RPC 2.0）。
 *
 * 零依赖实现 MCP 规范的最小子集：initialize / tools/list / tools/call。
 * 每个 server 一个实例，按需拉起子进程，串行调用，close() 时 kill。
 *
 * 协议要点（MCP over stdio）：
 *   - 子进程 stdin/stdout 走 JSON-RPC，每行一个 JSON 消息
 *   - 请求带递增 id；响应按 id 匹配 resolve/reject
 *   - initialize 成功后必须发 notifications/initialized
 *
 * 复用（08 screen-tools 消费层）：re-export 协议类型/常量，供 ScreenMcpBridge
 *   单点 import（src/screen-tools/screen-bridge.ts）。
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import {
  MCP_PROTOCOL_VERSION,
  type CallToolResult,
  type InitializeParams,
  type InitializeResult,
  type JsonRpcError,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcSuccess,
  type MCPToolInfo,
  type McpServerConfig,
} from "./types.ts";

// 08 screen-tools 消费层复用：协议类型/常量单点 re-export（供 screen-bridge.ts import）
export { MCP_PROTOCOL_VERSION, type McpServerConfig, type MCPToolInfo, type CallToolResult } from "./types.ts";

/** MCP 调用错误（带错误码，供 mcp_call 工具映射 ERR_ 码） */
export class McpClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

/** initialize 握手超时（server 首次启动可能较慢，放宽到 30s） */
const INIT_TIMEOUT_MS = 30_000;
/** 单次工具调用超时 */
const CALL_TIMEOUT_MS = 60_000;

export class McpClient {
  private proc: ChildProcess | null = null;
  private rl: ReturnType<typeof createInterface> | null = null;
  private nextId = 1;
  /** 待处理请求：id → { resolve, reject, timer } */
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private initialized = false;
  private closed = false;

  constructor(private readonly server: McpServerConfig) {}

  /** 拉起子进程 + initialize 握手 */
  async initialize(): Promise<InitializeResult> {
    if (this.initialized) {
      throw new McpClientError("ERR_MCP_ALREADY_INIT", "MCP client 已初始化");
    }
    this.spawnProc();

    const params: InitializeParams = {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "mypi", version: "0.1.0" },
    };
    const result = (await this.request("initialize", params)) as InitializeResult;

    // 握手完成通知（规范要求，无响应）
    this.notify("notifications/initialized", {});
    this.initialized = true;
    return result;
  }

  /** tools/list — 列出 server 可用工具 */
  async listTools(): Promise<MCPToolInfo[]> {
    this.ensureReady();
    const result = (await this.request("tools/list", {})) as { tools: MCPToolInfo[] };
    return result.tools ?? [];
  }

  /** tools/call — 调用工具，返回 CallToolResult */
  async callTool(name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
    this.ensureReady();
    return (await this.request("tools/call", { name, arguments: args })) as CallToolResult;
  }

  /** 关闭：kill 子进程，清理 pending */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new McpClientError("ERR_MCP_CLOSED", "MCP client 已关闭"));
    }
    this.pending.clear();
    this.rl?.close();
    this.rl = null;
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }

  // -------------------------------------------------------------------------
  // 内部：进程 + JSON-RPC 收发
  // -------------------------------------------------------------------------

  private spawnProc(): void {
    const { command, args } = this.server;
    let proc: ChildProcess;
    try {
      proc = spawn(command, args, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
    } catch (err) {
      throw new McpClientError(
        "ERR_MCP_SPAWN_FAILED",
        `无法启动 MCP server（${command} ${args.join(" ")}）: ${(err as Error).message}`,
      );
    }
    this.proc = proc;

    // stderr：透传给调用方定位（不阻塞）
    proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf-8").trim();
      if (text) process.stderr.write(`[mcp] ${text}\n`);
    });

    // stdout：按行解析 JSON-RPC 响应
    this.rl = createInterface({ input: proc.stdout ?? (null as never), crlfDelay: Infinity });
    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: unknown;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        // 非 JSON 行（部分 server 启动时打印日志）——忽略
        return;
      }
      this.handleMessage(msg);
    });

    // 子进程异常退出
    proc.on("error", (err) => {
      this.failAll(new McpClientError("ERR_MCP_SPAWN_FAILED", `MCP server 进程错误: ${err.message}`));
    });
    proc.on("exit", (code) => {
      this.failAll(new McpClientError("ERR_MCP_EXITED", `MCP server 进程退出（code=${code}）`));
    });
  }

  private handleMessage(msg: unknown): void {
    if (typeof msg !== "object" || msg === null) return;
    const m = msg as Record<string, unknown>;
    if (typeof m.id !== "number") return; // 通知（无 id），MVP 不处理

    const entry = this.pending.get(m.id);
    if (!entry) return;
    this.pending.delete(m.id);
    clearTimeout(entry.timer);

    if (m.error !== undefined) {
      const err = m.error as { code?: number; message?: string };
      entry.reject(
        new McpClientError("ERR_MCP_SERVER_ERROR", `MCP server 错误（code=${err.code}）: ${err.message ?? ""}`),
      );
    } else {
      entry.resolve((m as unknown as JsonRpcSuccess).result);
    }
  }

  /** 发请求，按 id 匹配响应 */
  private request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new McpClientError("ERR_MCP_CLOSED", "MCP client 已关闭"));
    }
    const id = this.nextId++;
    const msg: JsonRpcRequest = { jsonrpc: "2.0", id, method, params };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new McpClientError("ERR_MCP_TIMEOUT", `MCP 请求超时（${method}）`));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });

      this.writeLine(JSON.stringify(msg));
    });
  }

  /** 发通知（无响应） */
  private notify(method: string, params: unknown): void {
    const msg: JsonRpcNotification = { jsonrpc: "2.0", method, params };
    this.writeLine(JSON.stringify(msg));
  }

  private writeLine(line: string): void {
    if (!this.proc?.stdin?.writable) {
      throw new McpClientError("ERR_MCP_NOT_READY", "MCP server 子进程 stdin 不可写");
    }
    this.proc.stdin.write(line + "\n");
  }

  private ensureReady(): void {
    if (!this.initialized) {
      throw new McpClientError("ERR_MCP_NOT_INIT", "MCP client 未初始化，请先调用 initialize()");
    }
  }

  private failAll(err: Error): void {
    for (const { reject } of this.pending.values()) {
      reject(err);
    }
    this.pending.clear();
  }
}
