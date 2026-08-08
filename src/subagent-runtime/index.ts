/**
 * src/subagent-runtime/index.ts — Subagent 运行时
 *
 * 三层结构的第三层（执行层）：接收 ResolvedProfile + 任务描述，
 * 创建 Agent 实例 → 执行 → 返回结果 → 销毁。
 *
 * 关键语义：subagent 是**临时一次性实例**。不保持会话、不持久化。
 */

import type { ResolvedProfile } from "../agent-profiles/types.ts";
import { Agent } from "../agent.ts";
import { ToolRegistry } from "../tools/registry.ts";
import { loadConfig, getActiveLLMConfig } from "../config.ts";
import type { SubagentResult } from "./types.ts";

// =============================================================================
// 运行时
// =============================================================================

/**
 * 执行一个子 agent 任务。
 *
 * @param profile   从 metadata 层加载的 ResolvedProfile
 * @param task      任务描述（作为 user input 传入 Agent）
 * @param tools     全局工具注册表（将被过滤到只保留 profile.tools 中的工具）
 * @param maxRounds 最大轮次（默认 15）
 * @returns         SubagentResult
 */
export async function executeSubagent(
  profile: ResolvedProfile,
  task: string,
  tools: ToolRegistry,
  maxRounds: number = 15,
): Promise<SubagentResult> {
  // 1. 获取 LLM 配置
  const appConfig = loadConfig();
  const llmConfig = getActiveLLMConfig(appConfig);

  if (!llmConfig.apiKey) {
    return {
      profileName: profile.name,
      output: "",
      rounds: 0,
      error: "未配置 API Key",
    };
  }

  // 2. 过滤工具：只保留 profile.tools 白名单中的工具
  const filteredTools = new ToolRegistry();
  const allTools = tools.list();
  for (const tool of allTools) {
    if (profile.tools.includes(tool.name)) {
      filteredTools.register(tool);
    }
  }

  // 3. 创建 Agent 实例（临时，执行完即销毁）
  const agent = new Agent(
    {
      llm: llmConfig,
      maxRounds,
      systemPrompt: profile.systemPrompt,
    },
    filteredTools,
  );

  // 4. 执行任务
  let output: string;
  try {
    output = await agent.run(task);
  } catch (err) {
    return {
      profileName: profile.name,
      output: "",
      rounds: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  // 5. 返回结果（Agent 实例超出作用域后被 GC 回收）
  return {
    profileName: profile.name,
    output,
    rounds: maxRounds, // Agent.run 不暴露实际轮数，返回上限
  };
}

/**
 * 并行执行多个子 agent 任务。
 */
export async function executeSubagents(
  profiles: ResolvedProfile[],
  tasks: string[],
  tools: ToolRegistry,
  maxRounds?: number,
): Promise<SubagentResult[]> {
  if (profiles.length !== tasks.length) {
    throw new Error(
      `profiles (${profiles.length}) 与 tasks (${tasks.length}) 长度不一致`,
    );
  }
  return await Promise.all(
    profiles.map((p, i) => executeSubagent(p, tasks[i], tools, maxRounds)),
  );
}
