// =============================================================================
// src/agent-gateway/commands/help.ts — help 数据构建
// help --json 契约对齐 src/cli-harness/types.ts CLIHelpResponse（version/base_dir 必填）。
// =============================================================================

import type { CliCommand, CliHelp, CliOptions } from "../types.ts";

export function buildHelpData(commands: CliCommand[], options: CliOptions): CliHelp {
  return {
    version: "1.0",
    cli: "agent-gateway",
    description: "本地委派网关——按 capability profile 委派子 agent（第一后端 kimi CLI --agent-file，独立进程一次性执行）",
    base_dir: options.projectRoot ?? process.cwd(),
    commands: [
      { name: "help", description: "显示命令表（help --json 契约）", params: { type: "object", properties: {}, required: [] } },
      ...commands.map(({ name, description, params }) => ({ name, description, params })),
    ],
  };
}
