/**
 * src/hooks/events.ts — 事件定义与验证（v2）
 *
 * Hook 事件名与 AgentEvent 的 type 判别值一一对应。
 * 事件名集合从 AgentEvent 派生，不再硬编码维护。
 */

import type { HookEventName } from "./types.ts";

// =============================================================================
// 事件名集合（从 AgentEvent 派生，见 types.ts）
// =============================================================================

/** 事件名 → 中文描述 */
export const EVENT_DESCRIPTIONS: Record<HookEventName, string> = {
  agent_start: "会话启动",
  agent_end: "会话结束",
  turn_start: "单轮开始",
  turn_end: "单轮结束",
  message_stream: "流式 token 输出",
  stream_end: "流式结束",
  tool_execution_start: "工具调用前",
  tool_execution_end: "工具调用后",
  context_usage: "上下文占用",
  error: "错误",
};

/**
 * kimi-code 兼容事件白名单（双端兼容 hook 的 On 节可用）。
 * 这些事件由 kimi-code 引擎发射（UserPromptSubmit/Stop），mypi 运行时没有；
 * 声明它们的 hook 经 compat 映射层在 mypi 端显式驱动（见 src/hooks/compat.ts）。
 * 不在白名单内的非 AgentEvent 事件名 → ERR_HOOK_UNKNOWN_EVENT（防止误声明）。
 */
export const COMPAT_EVENT_NAMES: ReadonlySet<string> = new Set([
  "UserPromptSubmit",
  "Stop",
]);

/** 事件名集合（用于 O(1) 查找） */
export const HOOK_EVENT_NAMES: ReadonlySet<HookEventName> = new Set(
  Object.keys(EVENT_DESCRIPTIONS) as HookEventName[],
);

// =============================================================================
// 验证与描述
// =============================================================================

/** 判断字符串是否为合法的事件名（即是否为 AgentEvent 的 type） */
export function isValidEvent(name: string): name is HookEventName {
  return HOOK_EVENT_NAMES.has(name as HookEventName);
}

/** 获取事件的中文描述 */
export function describeEvent(name: HookEventName): string {
  return EVENT_DESCRIPTIONS[name] ?? name;
}
