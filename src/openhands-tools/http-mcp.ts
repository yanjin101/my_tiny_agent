// =============================================================================
// src/openhands-tools/http-mcp.ts — MCP streamable-http 传输层（共享）
// 移植自参考源 openhand_service/tools/http-mcp.ts（参考源 = MYPI_REF），适配：
//   日志目录从硬编码参考源布局（COMPUTER_USE_PROJECT_ROOT + built-in-cli/computer-use/
//   computer_use_goal_runtime/logs）改为 env 注入（OPENHANDS_TOOLS_LOG_DIR），未注入
//   则静默（日志非关键路径，失败隔离）——no-user-path 硬规则。
// 实现：官方 SDK @modelcontextprotocol/sdk 的 McpServer + StreamableHTTPServerTransport
//   （标准协议用成熟 SDK，不手写；SDK 1.30.0 已装）。
// 连接模型：McpServer.connect() 只能连一次——**每个 HTTP 请求必须新建独立 McpServer
//   实例**（无状态模式，sessionIdGenerator: undefined）。
// =============================================================================

import { createServer, type Server as HttpServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ToolDef } from "./types.ts";

/** 自身日志（service 不用管道重定向；日志目录 env 注入，未设 = 静默——不硬编码路径） */
function makeLogger(name: string): (msg: string) => void {
  const logDir = process.env.OPENHANDS_TOOLS_LOG_DIR;
  if (logDir === undefined || logDir.length === 0) return () => {};
  const logFile = join(logDir, `${name}.log`);
  try { mkdirSync(dirname(logFile), { recursive: true }); } catch { /* ignore */ }
  return (msg: string) => {
    try { appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`, "utf-8"); } catch { /* ignore */ }
  };
}

export interface HttpMcpServerOptions {
  /** 监听端口（长驻，service 分配） */
  port: number;
  /** MCP server 名（serverInfo.name） */
  name: string;
  /** tools/list 返回的工具定义（tools/call 用 callTool 分发）；
   *  传函数 = **惰性 provider**（每次请求新建 McpServer 时动态求值——tools/list 描述可动态拼装/带重试，plan 55 http 模式用） */
  tools: ToolDef[] | (() => ToolDef[] | Promise<ToolDef[]>);
  /** tools/call 分发（抛错 → isError 返回） */
  callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  /** serverInfo.version */
  version?: string;
}

export interface HttpMcpServer {
  /** 实际监听端口（0 = 自动分配时读取） */
  port: number;
  close(): Promise<void>;
}

/** JSON schema properties → zod raw shape（宽松：字段类型 any，可选性按 required；
 *  参数级 description 经 zod .describe() 透传——SDK 序列化 tools/list 时保留，plan 55 v2 索引层依赖） */
export function jsonSchemaToZodShape(inputSchema: Record<string, unknown> | undefined): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
  if (!inputSchema || typeof inputSchema !== "object") return shape;
  const props = (inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
  const required = new Set((inputSchema as { required?: string[] }).required ?? []);
  for (const key of Object.keys(props)) {
    const desc = (props[key] as { description?: unknown } | undefined)?.description;
    let field: z.ZodTypeAny = z.any();
    if (typeof desc === "string" && desc.length > 0) field = field.describe(desc);
    shape[key] = required.has(key) ? field : field.optional();
  }
  return shape;
}

/** 新建一个 McpServer 实例（每请求一个——connect 只能连一次，参考源实测）；
 *  tools 为函数 → 本请求求值（惰性 provider——tools/list 动态拼装，plan 55） */
async function makeMcpServer(name: string, version: string, tools: ToolDef[] | (() => ToolDef[] | Promise<ToolDef[]>), callTool: HttpMcpServerOptions["callTool"]): Promise<McpServer> {
  const resolved = typeof tools === "function" ? await tools() : tools;
  const srv = new McpServer({ name, version }, { capabilities: { tools: {} } });
  for (const t of resolved) {
    // ⚠️ 参数透传：SDK tool() 的 schema 必须是 "raw shape"（普通对象 + 值 = zod 类型）——
    // 用工具真实 inputSchema 转 zod raw shape（字段 any + required 可选性），参数完整透传
    const shape = jsonSchemaToZodShape(t.inputSchema);
    // ⚠️ 扁平参数透传（plan 66 工具面 `{command, ...扁平参数}`）：inputSchema.additionalProperties === true 时
    // 必须允许任意额外键（hwnd/x/y/target_hwnd 等附加参数靠 additionalProperties 透传）。根因：raw shape →
    // SDK 内部 z.object() 默认 strip——tools/list 序列化出 additionalProperties:false，客户端 ajv 校验直接拒
    // 附加键（e2e 实机发现：cu_observe {command:"title", hwnd:657590} 报 "must NOT have additional
    // property 'hwnd'"）。修复：raw shape 包成 z.object().passthrough() 经 registerTool（config 签名收 zod
    // 实例；tool() 旧签名只收 raw shape，传 zod 实例抛 "unrecognized object"）注册——JSON schema 序列化出
    // additionalProperties:true（客户端放行）+ 服务端 parse 保留全部键（strip 会丢附加参数，双修）。
    // additionalProperties 缺省/undefined 时保持现状（raw shape + tool() 旧签名）。
    const passthrough = t.inputSchema?.additionalProperties === true;
    // 返回类型显式标注 CallToolResult（独立变量丢 tool() 上下文类型——不标注时 "text" 字面量会被拓宽为 string）
    const handle = async (args: unknown): Promise<CallToolResult> => {
      const raw = (args as Record<string, unknown> | undefined) ?? {};
      try {
        const result = await callTool(t.name, raw);
        // 纯文本工具返回（plan 66：cu_* 决策 1——body 直出，不二次 JSON.stringify 防引号包裹）；
        // 程序面工具（e2e_* 等）返回对象仍 JSON.stringify（双层分离：只工具返回面纯文本化）
        const text = typeof result === "string" ? result : JSON.stringify(result);
        return { content: [{ type: "text", text }] };
      } catch (e) {
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e) }) }],
          isError: true,
        };
      }
    };
    if (passthrough) {
      srv.registerTool(t.name, { description: t.description, inputSchema: z.object(shape).passthrough() }, handle);
    } else {
      srv.tool(t.name, t.description, shape, handle);
    }
  }
  return srv;
}

/** 启动 MCP streamable-http 长驻 server（Node http + 官方 SDK 传输） */
export async function startHttpMcpServer(options: HttpMcpServerOptions): Promise<HttpMcpServer> {
  const { port, name, tools, callTool, version = "0.1.0" } = options;
  const log = makeLogger(name);

  const httpServer: HttpServer = createServer(async (req, res) => {
    // 每请求：新建 transport + 新建 McpServer（connect 只能连一次）
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // 无状态模式（kimi 每次连接独立初始化）
    });
    const mcpServer = await makeMcpServer(name, version, tools, callTool);
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, undefined);
    } catch (e) {
      log(`transport error: ${(e as Error)?.message ?? String(e)}`);
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "transport error" } }));
      }
    } finally {
      // 清理（参考源压测发现 20 次调用 +6.3MB 泄漏）：
      // - POST：响应结束后 SDK 已关 transport，McpServer 显式 close 释放注册资源
      // - GET（SSE 长连接）：响应未结束，不 close（保持流，客户端断开时 SDK 内部处理）
      if (req.method === "POST") {
        try { await mcpServer.close(); } catch { /* ignore */ }
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, "127.0.0.1", () => resolve());
  });

  return {
    port: (httpServer.address() as { port: number }).port,
    async close() {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}
