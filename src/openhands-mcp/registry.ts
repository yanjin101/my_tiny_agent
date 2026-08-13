// =============================================================================
// src/openhands-mcp/registry.ts — 命令注册表（开闭原则）
// 新增命令 = 在对应 commands/*.ts 加一项 + 这里挂进数组，runCli 分发零改动。
// =============================================================================

import type { CliCommand, CliOptions } from "./types.ts";
import { lifecycleCommands } from "./commands/lifecycle.ts";
import { judgmentCommands } from "./commands/judgment.ts";
import { goalCommands } from "./commands/goal.ts";
import { judgeCommands } from "./commands/judge.ts";
import { followupCommands } from "./commands/followup.ts";

/** 构建命令注册表（不含 help——help 由 runCli 特判，无需 client） */
export function buildRegistry(options: CliOptions): Map<string, CliCommand> {
  const commands: CliCommand[] = [
    ...lifecycleCommands(options),
    ...judgmentCommands(),
    ...goalCommands(),
    ...judgeCommands(),
    ...followupCommands(),
  ];
  const map = new Map<string, CliCommand>();
  for (const c of commands) map.set(c.name, c);
  return map;
}
