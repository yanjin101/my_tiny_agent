// =============================================================================
// src/agent-gateway/registry.ts — 命令注册表（开闭原则）
// 新增命令 = 在对应 commands/*.ts 加一项 + 这里挂进数组，runCli 分发零改动。
// =============================================================================

import type { CliCommand } from "./types.ts";
import { listCommand } from "./commands/list.ts";
import { runCommand } from "./commands/run.ts";

/** 构建命令注册表（不含 help——help 由 runCli 特判，scanner 顶层契约） */
export function buildRegistry(): Map<string, CliCommand> {
  const commands: CliCommand[] = [runCommand(), listCommand()];
  const map = new Map<string, CliCommand>();
  for (const c of commands) map.set(c.name, c);
  return map;
}
