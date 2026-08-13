// =============================================================================
// src/workflow/commands/help.ts — help 数据构建
// help --json 契约对齐 src/cli-harness/types.ts CLIHelpResponse（version/base_dir 必填）。
// =============================================================================

import type { CliCommand, CliHelp, CliOptions } from "../types.ts";

export function buildHelpData(commands: CliCommand[], options: CliOptions): CliHelp {
  return {
    version: "1.0",
    cli: "workflow",
    description: "workflow 编排层——加载 workflow 声明（md：meta + 声明式步骤），确定性推进：每步委派 agent-gateway 跑 capability 子 agent → 判据检查（确定性 + 可选 judge）→ 分支路由（pass→next / fail→retry/abort）",
    base_dir: options.projectRoot ?? process.cwd(),
    commands: [
      { name: "help", description: "显示命令表（help --json 契约）", params: { type: "object", properties: {}, required: [] } },
      ...commands.map(({ name, description, params }) => ({ name, description, params })),
    ],
  };
}
