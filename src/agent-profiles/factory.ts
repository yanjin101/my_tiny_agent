/**
 * src/agent-profiles/factory.ts — 子 Agent 规格工厂
 *
 * 接收 ResolvedProfile + 任务描述 → 产出 SubagentSpec。
 *
 * 工厂只负责"算"：根据 profile 的 capability 映射到当前环境的子 agent 类型，
 * 组装出完整的 task prompt。**它不负责执行，也不决定实例化方式。**
 *
 * 消费方拿到 spec 后自己决定：
 * - 临时一次性：调 Agent tool 或 new Agent()，用完销毁
 * - 持久化会话：创建可恢复的长期 agent（预留）
 */

import type { CapabilityMode, ResolvedProfile, SubagentSpec } from "./types.ts";

// =============================================================================
// Capability → subagent_type 映射
// =============================================================================

/**
 * 当前运行环境（kimi-code）的 Capability → subagent_type 映射表。
 *
 * 每项标注映射原因，方便环境变化时评估是否需要调整。
 */
const CAPABILITY_TO_SUBAGENT: Record<CapabilityMode, {
  type: "explore" | "coder" | "plan";
  note: string;
}> = {
  "read-only": {
    type: "explore",
    note: "explore 纯只读（无 Write/Edit），与 read-only 匹配",
  },
  "read-write": {
    type: "coder",
    note: "coder 全权限，靠 roleAdditional 约束只改文档不改代码。explore 无 Write 不够",
  },
  execute: {
    type: "explore",
    note: "explore 有 Bash 无 Write/Edit，与 execute 匹配",
  },
  full: {
    type: "coder",
    note: "coder 全权限，与 full 匹配",
  },
};

// =============================================================================
// 工厂函数
// =============================================================================

/**
 * 从 profile + 任务描述创建子 agent 规格。
 *
 * @param profile  ResolvedProfile（由 loader.ts 产出）
 * @param task     当前任务的具体描述
 * @returns        SubagentSpec
 */
export function createSubagent(
  profile: ResolvedProfile,
  task: string,
): SubagentSpec {
  const mapping = CAPABILITY_TO_SUBAGENT[profile.capability];

  const taskPrompt = [
    profile.systemPrompt,
    `## 当前任务`,
    task,
    `\n## 工具白名单（供参考）`,
    profile.tools.join(", "),
  ].join("\n\n");

  return {
    name: `${profile.name}-sub`,
    profileName: profile.name,
    subagentType: mapping.type,
    taskPrompt,
    tools: profile.tools,
  };
}

/**
 * 批量创建子 agent 规格（用于需要多 agent 并行调研的场景）。
 *
 * @param profiles  ResolvedProfile[]
 * @param tasks     与 profiles 等长的任务数组
 * @returns         SubagentSpec[]
 */
export function createSubagents(
  profiles: ResolvedProfile[],
  tasks: string[],
): SubagentSpec[] {
  if (profiles.length !== tasks.length) {
    throw new Error(
      `profiles (${profiles.length}) 与 tasks (${tasks.length}) 长度不一致`,
    );
  }
  return profiles.map((p, i) => createSubagent(p, tasks[i]));
}
