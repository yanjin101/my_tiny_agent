/**
 * src/hooks/types.ts — Hook 系统核心类型定义（v2: observe-only 事件订阅）
 *
 * 遵循项目"类型先于实现"规范。
 * 语义（v2，参考 vercel/eve 的 hook 机制）：
 * - observe-only：hook 只观察 AgentEvent，只做副作用（写日志/记忆/通知）
 * - 不拦截、不阻断、不注入模型上下文
 * - 零侵入：通过 Agent.subscribe() 订阅，agent loop 零改动
 */

import type { AgentEvent } from "../types.ts";

// =============================================================================
// HookEvent — 事件名
// =============================================================================

/**
 * Hook 事件名 = AgentEvent 的 type 判别值。
 * 事件源是 agent.ts 已发射的 AgentEvent 事件流，hook 事件名与之严格一致。
 */
export type HookEventName = AgentEvent["type"];

/** 派发给 hook handler 的事件（在 AgentEvent 之上附加 id、时间戳与会话级上下文） */
export interface HookEvent {
  /** 事件唯一 id（evt_ + 递增序列，进程内唯一；幂等键，随事件一生不变） */
  id: string;
  /** 事件发生时间（epoch ms，派发时由 bridge 附加） */
  ts: number;
  /** 原始 AgentEvent */
  event: AgentEvent;
  /** 会话级运行时上下文（共享，同一事件的所有订阅 hook 看到一致值） */
  ctx: { sessionId: string };
}

/** 派发上下文（供 handler 使用） */
export interface HookDispatchContext {
  /** 当前 hook 的声明 */
  hook: Hook;
  /** 会话 id（agent 主键模式下 = agentId，跨会话稳定；trace hook 用其作 traceId） */
  sessionId: string;
}

// =============================================================================
// Matcher — 过滤器
// =============================================================================

/**
 * 匹配器：用正则过滤事件实例。
 * 仅匹配字符串字段；不写 field 时遍历事件载荷所有字符串字段。
 */
export interface Matcher {
  /** 正则模式（如匹配工具名：".*Bash.*"） */
  pattern: string;
  /** 匹配目标字段名（AgentEvent 的字符串字段，如 "toolName"） */
  field?: string;
}

// =============================================================================
// Hook 核心定义
// =============================================================================

/**
 * Hook 核心定义（v2）。
 * 一个 Hook = 绑定到一个 AgentEvent + 一个 observe-only 处理程序（handler.mjs）。
 *
 * MVP 范围：仅支持 typed 定点订阅（绑定单个事件类型）；wildcard（`*`）不采用。
 * 若未来需要全量订阅，在 registry 内部加 wildcard 桶即可，外部接口不变。
 *
 * .hook.md 声明文件解析 + 同目录 handler.mjs 定位后得到此结构。
 */
export interface Hook {
  /** Hook 名称（唯一标识） */
  name: string;
  /** 绑定的事件（typed 定点订阅） */
  event: HookEventName;
  /** 可选的匹配器（按事件载荷字符串字段过滤） */
  matcher?: Matcher;
  /** ## Observe 节 — 观察行为描述 */
  observe: string;
  /** ## SideEffect 节 — handler 副作用说明 */
  sideEffect: string;
  /** .hook.md 源文件路径 */
  sourcePath: string;
  /** 同目录 handler.mjs 的绝对路径 */
  handlerPath: string;
}

// =============================================================================
// 加载结果
// =============================================================================

/** 从目录加载 hook 的结果 */
export interface HookLoadResult {
  hooks: Hook[];
  errors: { path: string; message: string }[];
  /** 跳过加载的目录（kimi-code 外部 hook，如含 install.mjs） */
  skipped: { path: string; reason: string }[];
  /** 双端兼容 hook（On 节声明 kimi-code 事件，由 compat 映射层驱动，不参与 AgentEvent 派发） */
  compatible: Hook[];
}

// =============================================================================
// 派发上下文与 handler
// =============================================================================

/** 派发上下文（per-hook，handler 第二个参数；含本 hook 声明与会话 id） */
export interface HookDispatchContext {
  /** 当前 hook 的声明 */
  hook: Hook;
  /** 会话 id（agent 主键模式下 = agentId，跨会话稳定；trace hook 用其作 traceId） */
  sessionId: string;
}

/** hook handler 程序（handler.mjs 的命名导出） */
export interface HookHandler {
  handle(
    hookEvent: HookEvent,
    ctx: HookDispatchContext,
  ): void | Promise<void>;
}

// =============================================================================
// 错误码
// =============================================================================

export type HookErrorCode =
  | "ERR_HOOK_PARSE"
  | "ERR_HOOK_FILE_NOT_FOUND"
  | "ERR_HOOK_INVALID_FORMAT"
  | "ERR_HOOK_UNKNOWN_EVENT"
  | "ERR_HOOK_HANDLER_MISSING"
  | "ERR_HOOK_HANDLER_LOAD";

export type HookError =
  | { code: "ERR_HOOK_PARSE"; message: string; path: string }
  | { code: "ERR_HOOK_FILE_NOT_FOUND"; message: string; path: string }
  | { code: "ERR_HOOK_INVALID_FORMAT"; message: string; path: string }
  | { code: "ERR_HOOK_UNKNOWN_EVENT"; message: string; event: string }
  | { code: "ERR_HOOK_HANDLER_MISSING"; message: string; path: string }
  | { code: "ERR_HOOK_HANDLER_LOAD"; message: string; path: string; cause?: unknown };
