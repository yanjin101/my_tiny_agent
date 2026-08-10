// =============================================================================
// src/openhands-mcp/commands/help.ts — help 数据构建
// help --json 契约对齐 src/cli-harness/types.ts CLIHelpResponse（version/base_dir 必填）。
// =============================================================================

import type { CliCommand, CliHelp, CliOptions } from "../types.ts";

export function buildHelpData(commands: CliCommand[], options: CliOptions): CliHelp {
  return {
    version: "1.0",
    cli: "openhands-mcp",
    description: "OpenHands 控制面——主 agent（大脑）经 CLI 操控被管会话（openhands-client）",
    base_dir: options.projectRoot ?? process.cwd(),
    commands: [
      { name: "help", description: "显示命令表（help --json 契约）", params: { type: "object", properties: {}, required: [] } },
      ...commands.map(({ name, description, params }) => ({ name, description, params })),
    ],
  };
}
