// =============================================================================
// src/screen-tools/screen-bridge.ts — ScreenMcpBridge（S11：nuphus → screen-mcp 替换）
// 移植自参考源 openhand_service/tools/screen-bridge.ts（参考源 = MYPI_REF），适配：
//   引擎路径探测（mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js →
//     src/screen-mcp/bin/screen-mcp.js，从模块路径上溯项目根，src/ocr/ 同风格）；
//   McpClient 复用 src/tools/builtins/mcp/mcp-client.ts（06 已移植，签名兼容）；
//   错误码前缀沿用 ERR_SCREEN_MCP_*。
// 原 nuphus-mcp（Rust）被替换为自研 screen-mcp（TS：v6 双通道 + 自动放大 +
//   low_conf + 18 个 screen_* 工具）。本桥是消费层与 screen-mcp 引擎的唯一后端
//   入口：call(desktop_*, args) 内部映射 screen_*（工具名 + 参数 + 返回值适配），
//   screen_* 细节不外露——小脑只见 screen_* 工具（唯一 MCP 面）。
// 命名：从 NuphusBridge / ERR_NUPHUS_* 归位为 ScreenMcpBridge / ERR_SCREEN_MCP_*。
// 路径解析：SCREEN_MCP_BIN 环境变量覆盖 > 项目 src/screen-mcp/bin/screen-mcp.js。
// =============================================================================

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { McpClient, McpClientError, type McpServerConfig, type MCPToolInfo } from "../tools/builtins/mcp/mcp-client.ts";
import { cacheScreenToolSchemas } from "./types.ts"; // plan 55：完整 schema 缓存填充（getScreenToolSchema 投影源——校验 + 描述同源）

/** 默认 screen-mcp 脚本路径（src/screen-mcp/bin/screen-mcp.js）；不存在返回 null */
export function resolveScreenMcpBin(): string | null {
  // 环境变量覆盖（SCREEN_MCP_BIN）
  const env = process.env.SCREEN_MCP_BIN;
  if (env !== undefined && env.length > 0) return env;

  const here = dirname(fileURLToPath(import.meta.url));
  // src/screen-tools/ → 项目根（上溯 2 级：screen-tools → src → 项目根）
  const root = join(here, "..", "..");
  const script = join(root, "src", "screen-mcp", "bin", "screen-mcp.js");
  return existsSync(script) ? script : null;
}

export interface ScreenMcpBridgeOptions {
  /** 覆盖 screen-mcp 脚本路径（测试注入） */
  bin?: string;
  /** 单次工具调用超时（默认 5000，对齐一步 ≤5s 验收标准） */
  callTimeoutMs?: number;
  /** screen_type 超时（plan 53 Step 15：长文本人类化输入 52 字符可 >5s 实证——默认 30s 放宽；测试注入短超时断言 per-tool 生效） */
  screenTypeTimeoutMs?: number;
  /** 测试注入：McpClient 工厂（默认真实 McpClient） */
  clientFactory?: (server: McpServerConfig) => McpClient;
}

/** screen-mcp 桥错误 */
export class ScreenMcpBridgeError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "ScreenMcpBridgeError";
  }
}

const DEFAULT_CALL_TIMEOUT_MS = 5000;
/** screen_type 长文本人类化输入超时放宽（plan 53 Step 15：52 字符 × 60-150ms 人类化间隔可 >5s 实证——上限 30s） */
export const SCREEN_TYPE_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// desktop_* → screen_* 映射（S11：消费层编排零改动，桥接层适配）
// ---------------------------------------------------------------------------

/** desktop_input mode 分派：hotkey → screen_hotkey；type → screen_type */
interface MappedCall {
  tool: string;
  /** 参数适配（默认透传） */
  adaptArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
}

const TOOL_MAP: Record<string, MappedCall> = {
  desktop_window_activate: { tool: "screen_act" }, // {hwnd} 参数同名
  desktop_click: { tool: "screen_click" }, // {x,y} 参数同名
  desktop_mouse: {
    // S11 补漏（e2e 实测）：dispatch cmdClick/cmdScrollPage 聚焦点击走 throttledMouse
    //   → desktop_mouse {action:"click",x,y}；nuphus 时代 desktop_mouse 兼 click/scroll，
    //   现滚动统一 screen_scroll_page 键盘翻页（坑 23/28），只映射 click 语义。
    // plan 62：double 保留透传（cmdClick 双击 → 引擎 click handler 的 double 分支——
    //   审查 🔴#2：旧实现 adaptArgs 剥掉 double，双击原语在消费层被丢弃）
    tool: "screen_click",
    adaptArgs: (args) => ({
      x: Number(args.x),
      y: Number(args.y),
      ...(args.double !== undefined ? { double: args.double } : {}),
    }),
  },
  desktop_windows_list: { tool: "screen_windows_list" }, // 返回 {windows:[...]} 透传（toWindows 兼容）
  desktop_screen_size: { tool: "screen_screen_size" }, // 返回 {width,height} 透传
  desktop_window_move: { tool: "screen_window_move" }, // {hwnd,x,y} 参数同名
  desktop_input: {
    tool: "__mode_dispatch__",
    adaptArgs: (args) => {
      const mode = String(args.mode ?? "");
      if (mode === "hotkey") {
        // keys 数组 → 逗号串（screen_mcp hotkey 解析逗号分隔；pageup/pagedown/enter/tab 键名兼容）
        const keys = Array.isArray(args.keys) ? (args.keys as unknown[]).map(String) : [String(args.keys ?? "")];
        return { hwnd: Number(args.hwnd), keys: keys.join(",") };
      }
      if (mode === "type") {
        // 逐字符纯输入语义（消费层 cmdType：send:"none" = 不回车，最后统一 hotkey enter）
        return { hwnd: Number(args.hwnd), text: String(args.text ?? ""), enter: String(args.send) === "none" ? false : true };
      }
      throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_UNKNOWN_INPUT_MODE", `未知 desktop_input mode: ${mode}`);
    },
  },
};

export class ScreenMcpBridge {
  private readonly script: string;
  private readonly callTimeoutMs: number;
  private readonly screenTypeTimeoutMs: number;
  private readonly clientFactory: (server: McpServerConfig) => McpClient;
  private client: McpClient | null = null;
  private closed = false;

  constructor(options: ScreenMcpBridgeOptions = {}) {
    const script = options.bin ?? resolveScreenMcpBin();
    if (script === null) {
      throw new ScreenMcpBridgeError(
        "ERR_SCREEN_MCP_NOT_FOUND",
        "找不到 screen-mcp 脚本（未设置 SCREEN_MCP_BIN，且 src/screen-mcp/bin/screen-mcp.js 缺失）",
      );
    }
    this.script = script;
    this.callTimeoutMs = options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
    this.screenTypeTimeoutMs = options.screenTypeTimeoutMs ?? SCREEN_TYPE_TIMEOUT_MS;
    this.clientFactory = options.clientFactory ?? ((server) => new McpClient(server));
  }

  /** lazy 拉起 screen-mcp 子进程（node + mcp 子命令）+ initialize 握手（首次 call 前自动） */
  async ensureReady(): Promise<void> {
    if (this.closed) {
      throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_CLOSED", "screen-mcp 桥已关闭");
    }
    if (this.client !== null) return;
    let client: McpClient;
    try {
      // screen-mcp.js 是 node 脚本：spawn process.execPath + [script, "mcp"]
      // enabled: true（本项目 McpServerConfig 必填字段，参考源无——McpClient 不消费该字段）
      client = this.clientFactory({ command: process.execPath, args: [this.script, "mcp"], enabled: true });
      await client.initialize();
    } catch (e) {
      throw this.mapError("initialize", e);
    }
    this.client = client;
  }

  /** 调用工具（desktop_* 名，桥接层映射 screen_*）——screen 工具服务唯一后端入口 */
  async call(tool: string, args: Record<string, unknown> = {}): Promise<unknown> {
    await this.ensureReady();
    const client = this.client;
    if (client === null) throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_NOT_READY", "screen-mcp 桥未就绪");

    const mapped = this.mapTool(tool, args);
    let result;
    try {
      // plan 53 Step 15：screen_type 超时放宽（长文本人类化输入 52 字符可 >5s 实证——统一 5s 预算例外；
      // 其余工具保持 callTimeoutMs 对齐一步 ≤5s 验收标准）
      const timeout = mapped.tool === "screen_type" ? this.screenTypeTimeoutMs : this.callTimeoutMs;
      result = await this.withTimeout(client.callTool(mapped.tool, mapped.args), timeout, tool);
    } catch (e) {
      throw this.mapError(tool, e);
    }
    return this.unwrap(result);
  }

  /** 运行时获取引擎工具面（MCP tools/list）——消费层不维护第二份 SCREEN_TOOLS，统一以引擎为唯一事实源 */
  async listTools(): Promise<MCPToolInfo[]> {
    await this.ensureReady();
    const client = this.client;
    if (client === null) throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_NOT_READY", "screen-mcp 桥未就绪");
    const tools = await client.listTools();
    // plan 55：填充完整 schema 缓存（getScreenToolSchema 完整投影——校验 + 描述同源；不维护第二份 SCREEN_TOOLS）
    cacheScreenToolSchemas(tools);
    return tools;
  }

  /** 关闭：kill screen-mcp 子进程 */
  close(): void {
    this.closed = true;
    if (this.client !== null) {
      this.client.close();
      this.client = null;
    }
  }

  /** 测试辅助：当前 client 是否已建立 */
  get isReady(): boolean {
    return this.client !== null;
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  /** desktop_* → screen_* 映射（S11）；screen_* 直接透传（digestPerceive 一体化后调 screen_*） */
  private mapTool(tool: string, args: Record<string, unknown>): { tool: string; args: Record<string, unknown> } {
    // S11：screen_* 名（digestPerceive 的 screen_perceive / screen_perceive_region）直接透传
    if (tool.startsWith("screen_")) {
      return { tool, args };
    }
    const mapped = TOOL_MAP[tool];
    if (!mapped) {
      throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_UNKNOWN_TOOL", `未知 desktop_* 工具: ${tool}（S11 映射表未登记）`);
    }
    if (mapped.tool === "__mode_dispatch__") {
      // desktop_input：mode 已由 adaptArgs 解析——直接调对应 screen_*（按 mode 判定）
      const mode = String(args.mode ?? "");
      const target = mode === "hotkey" ? "screen_hotkey" : mode === "type" ? "screen_type" : null;
      if (target === null) {
        throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_UNKNOWN_INPUT_MODE", `未知 desktop_input mode: ${mode}`);
      }
      return { tool: target, args: mapped.adaptArgs!(args) };
    }
    return { tool: mapped.tool, args: mapped.adaptArgs ? mapped.adaptArgs(args) : args };
  }

  private withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new ScreenMcpBridgeError("ERR_SCREEN_MCP_TIMEOUT", `screen-mcp ${label} 超时（${ms}ms）`));
      }, ms);
      p.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  }

  /** MCP CallToolResult → 结构化值（对齐 engine `call()` 的 unwrap 语义） */
  private unwrap(result: { content?: unknown; structuredContent?: unknown; isError?: boolean }): unknown {
    if (result.isError) {
      const text = Array.isArray(result.content)
        ? result.content.map((c) => (c as { text?: string }).text ?? "").join("")
        : "";
      throw new ScreenMcpBridgeError("ERR_SCREEN_MCP_TOOL_ERROR", `screen-mcp 工具返回错误: ${text || "isError=true"}`);
    }
    if (result.structuredContent !== undefined) return result.structuredContent;
    // text content → JSON 尝试解析（screen-mcp 工具返回 JSON 字符串时），失败返回原样
    if (Array.isArray(result.content)) {
      const text = result.content.map((c) => (c as { text?: string }).text ?? "").join("");
      if (text.length > 0) {
        try {
          return JSON.parse(text);
        } catch {
          return text;
        }
      }
    }
    return result;
  }

  private mapError(what: string, e: unknown): Error {
    if (e instanceof ScreenMcpBridgeError) return e;
    if (e instanceof McpClientError) {
      return new ScreenMcpBridgeError(`ERR_SCREEN_MCP_${e.code.replace("ERR_MCP_", "")}`, `screen-mcp ${what} 失败: ${e.message}`, e);
    }
    return new ScreenMcpBridgeError("ERR_SCREEN_MCP_CALL", `screen-mcp ${what} 失败: ${e instanceof Error ? e.message : String(e)}`, e);
  }
}
