/**
 * mcp_call 工具 — 调用 MCP server 工具（概率性/可选通道）。
 *
 * ⚠️ 已实现未注册（死代码审查登记，plan 36）——未进 src/index.ts createTools；底层
 * mcp-client.ts 被 screen-tools 复用（活）。保留供约束 3 方向评估。
 *
 * 定位：mypi 通用 MCP 客户端入口。MVP 极简——只做"拉起配置的 MCP server
 * 并调用其工具"，工具名作为参数传入（不动态注册）。
 *
 * 语义（设计决策，勿改）：
 *   - 概率性：结果不可完全信任（视觉/浏览器类工具），agent 应结合其他证据判断
 *   - 可选通道：MCP 未启用/未安装 → isError + hint，不阻断主流程
 *   - 按需拉起：每次调用 spawn + initialize，空闲超时 kill（MVP 串行）
 */

import { join } from "node:path";
import type { Tool } from "../../types/index.ts";
import { loadMcpConfig } from "./config.ts";
import { McpClient, McpClientError } from "./mcp-client.ts";
import type { MCPCallArgs } from "./types.ts";
import desc from "../../docs/mcp.md?raw";

/** 返回工具结果的文本摘要（MCP CallToolResult.content → string） */
function formatCallResult(result: unknown): string {
  const r = result as { content?: Array<{ type: string; text?: string; image?: string }>; isError?: boolean };
  if (r?.isError) return `MCP 工具返回错误状态`;

  const parts: string[] = [];
  for (const block of r?.content ?? []) {
    if (block.type === "text" && block.text) parts.push(block.text);
    else if (block.type === "image") parts.push(`[图片内容 ${(block.image ?? "").slice(0, 32)}...]`);
  }
  return parts.join("\n") || JSON.stringify(r?.content ?? null);
}

export const mcpCallTool: Tool<MCPCallArgs, string> = {
  name: "mcp_call",
  description: desc,
  parameters: {
    type: "object",
    properties: {
      server: {
        type: "string",
        description: "MCP server 名（config.toml [mcp.servers] 中的键，如 windows/browser）",
      },
      tool: {
        type: "string",
        description: "server 上的工具名（如 Windows-MCP 的 Screenshot/Snapshot、browser-use 的 browser_navigate）",
      },
      args: {
        type: "object",
        description: "工具参数（透传给 MCP tools/call）",
      },
    },
    required: ["server", "tool"],
  },
  capabilities: { readOnly: true, scope: "network", latency: "slow" },
  async execute(args) {
    const { server: serverName, tool, args: toolArgs } = args;
    if (!serverName || !tool) {
      return { data: "错误：mcp_call 需要 server 和 tool 参数", isError: true };
    }

    // 1. 读配置（独立读项目 config.toml 的 [mcp] 节，不走 loadConfig 全局合并）
    const mcpConfig = loadMcpConfig();

    if (!mcpConfig.enabled) {
      return {
        data: "错误：MCP 未启用（config.toml [mcp].enabled=false）。" +
          "启用后运行 `npm run mcp:setup` 安装预装 server。",
        isError: true,
        errorMessage: "ERR_MCP_DISABLED",
      };
    }

    const server = mcpConfig.servers[serverName];
    if (!server) {
      const available = Object.keys(mcpConfig.servers).join(", ") || "（无）";
      return {
        data: `错误：MCP server "${serverName}" 不存在。可用 server: ${available}`,
        isError: true,
        errorMessage: "ERR_MCP_SERVER_NOT_FOUND",
      };
    }
    if (!server.enabled) {
      return {
        data: `错误：MCP server "${serverName}" 未启用（config.toml 中 enabled=false）。`,
        isError: true,
        errorMessage: "ERR_MCP_SERVER_DISABLED",
      };
    }

    // 2. 拉起 + 调用（command 相对路径 → 绝对路径，相对项目根 cwd）
    const resolvedServer = {
      ...server,
      command: server.command.startsWith(".")
        ? join(process.cwd(), server.command)
        : server.command,
    };
    const client = new McpClient(resolvedServer);
    try {
      await client.initialize();
      const result = await client.callTool(tool, toolArgs ?? {});
      const text = formatCallResult(result);
      return { data: text, isError: false };
    } catch (err) {
      const e = err as Error;
      const isMcpErr = e instanceof McpClientError;
      const code = isMcpErr ? (e as McpClientError).code : "ERR_MCP_CALL_FAILED";
      const hint =
        code === "ERR_MCP_SPAWN_FAILED"
          ? " 请先运行 `npm run mcp:setup` 安装预装 MCP server。"
          : "";
      return {
        data: `错误：${e.message}${hint}`,
        isError: true,
        errorMessage: code,
      };
    } finally {
      client.close();
    }
  },
};
