/**
 * src/subagent-runtime/types.ts — Subagent 运行时核心类型
 *
 * 类型先于实现：executeSubagent / executeSubagents 的公共契约。
 * 关键语义：subagent 是**临时一次性实例**。不保持会话、不持久化。
 */

import type { ResolvedProfile } from "../agent-profiles/types.ts";

/** 子 agent 执行结果 */
export interface SubagentResult {
  /** 来源角色名 */
  profileName: string;
  /** Agent 的最终回复 */
  output: string;
  /** 实际执行了多少轮（Agent.run 不暴露实际轮数，返回上限） */
  rounds: number;
  /** 错误信息（成功时为 undefined） */
  error?: string;
}

/** 子 agent 任务的入参 */
export interface SubagentTask {
  /** 从 metadata 层加载的 ResolvedProfile */
  profile: ResolvedProfile;
  /** 任务描述（作为 user input 传入 Agent） */
  task: string;
}
