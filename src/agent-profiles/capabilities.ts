/**
 * src/agent-profiles/capabilities.ts — 能力模式 → 工具白名单映射
 *
 * 每个 CapabilityMode 定义一组工具。角色 YAML 只声明 mode 名，不列举工具。
 */

import type { CapabilityMode } from "./types.ts";

/**
 * 每种 capability 模式对应的工具白名单。
 * 原则：越窄越安全，不包含当前模式不需要的工具。
 */
export const CAPABILITY_TOOLS: Record<CapabilityMode, readonly string[]> = {
  /** 纯只读：搜索、阅读、访问网络 */
  "read-only": [
    "Read", "Grep", "Glob",
    "WebSearch", "FetchURL",
    "TaskList", "TodoList",
  ],

  /** 读写：在只读基础上，可写文档、可执行只读命令 */
  "read-write": [
    "Read", "Write", "Edit", "Grep", "Glob",
    "WebSearch", "FetchURL",
    "Bash",
    "TaskList", "TodoList",
  ],

  /** 可执行：在只读基础上，可运行命令，但不能写文件 */
  execute: [
    "Read", "Grep", "Glob",
    "WebSearch", "FetchURL",
    "Bash",
    "TaskList", "TodoList",
  ],

  /** 全权限：所有工具 */
  full: [
    "Read", "Write", "Edit", "Grep", "Glob",
    "Bash",
    "WebSearch", "FetchURL",
    "Agent", "AgentSwarm",
    "TaskList", "TodoList",
  ],
};

/** 获取某 capability 的工具列表（返回副本，防止外部修改） */
export function getToolsForCapability(mode: CapabilityMode): string[] {
  return [...(CAPABILITY_TOOLS[mode] ?? CAPABILITY_TOOLS["read-only"])];
}
