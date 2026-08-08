/**
 * MCP 配置解析 — 从项目 config.toml 读取 [mcp] 节。
 *
 * ⚠️ 设计决策：MCP 配置**独立读取项目 config.toml**，不走 loadConfig()——
 *    loadConfig 是"用户全局配置优先"（第一个存在的文件即用，API Key 放用户全局），
 *    而 MCP 是"项目出厂预装"语义（command 相对路径指向项目 venv），天然属于项目。
 *    若走 loadConfig，用户全局 config.toml 无 [mcp] 节时会吞掉项目配置（实测）。
 *
 * 配置结构：
 *   [mcp]
 *   enabled = true
 *   [mcp.servers.windows]
 *   command = "...python.exe"
 *   args = ["-m", "windows_mcp", "serve"]
 *   enabled = true
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseToml } from "../../../config.ts";
import type { McpConfig, McpServerConfig } from "./types.ts";

/** 默认 MCP 配置（无 [mcp] 节时的回退） */
const DEFAULT_MCP_CONFIG: McpConfig = { enabled: false, servers: {} };

/** 项目 config.toml 相对路径（cwd 即项目根） */
const PROJECT_CONFIG_FILE = "config.toml";

/**
 * 从项目 config.toml 读取 [mcp] 节。
 * 独立于 loadConfig（见文件头设计决策）。文件缺失/解析失败 → 默认禁用。
 */
export function loadMcpConfig(): McpConfig {
  try {
    const path = join(process.cwd(), PROJECT_CONFIG_FILE);
    if (!existsSync(path)) return { ...DEFAULT_MCP_CONFIG };
    const parsed = parseToml(readFileSync(path, "utf-8"));
    return parseMcpConfig(parsed);
  } catch {
    return { ...DEFAULT_MCP_CONFIG };
  }
}

/** 从配置对象提取 MCP 配置（容错：缺失/类型错误时回退默认） */
export function parseMcpConfig(config: unknown): McpConfig {
  if (typeof config !== "object" || config === null) return { ...DEFAULT_MCP_CONFIG };

  const root = config as Record<string, unknown>;
  const mcp = root.mcp;
  if (typeof mcp !== "object" || mcp === null) return { ...DEFAULT_MCP_CONFIG };

  const mcpObj = mcp as Record<string, unknown>;
  const enabled = typeof mcpObj.enabled === "boolean" ? mcpObj.enabled : false;

  const serversRaw = mcpObj.servers;
  const servers: Record<string, McpServerConfig> = {};
  if (typeof serversRaw === "object" && serversRaw !== null) {
    for (const [name, raw] of Object.entries(serversRaw as Record<string, unknown>)) {
      const s = parseServerConfig(raw);
      if (s) servers[name] = s;
    }
  }

  return { enabled, servers };
}

/** 解析单个 server 配置；非法时返回 null（跳过） */
function parseServerConfig(raw: unknown): McpServerConfig | null {
  if (typeof raw !== "object" || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.command !== "string" || s.command.length === 0) return null;

  const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
  const enabled = typeof s.enabled === "boolean" ? s.enabled : true;

  return { command: s.command, args, enabled };
}
