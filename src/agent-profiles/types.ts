/**
 * src/agent-profiles/types.ts — Agent Profile 类型定义
 *
 * 定义 profile 系统的核心类型：元数据结构（RawRole）、运行时结构（ResolvedProfile）、
 * Capability 模式。
 */

// =============================================================================
// Capability 模式
// =============================================================================

/** 内置能力模式名 */
export type CapabilityMode = "read-only" | "read-write" | "execute" | "full";

// =============================================================================
// 元数据格式（YAML 文件映射）
// =============================================================================

/** 角色 YAML 文件的原始结构 */
export interface RawRole {
  name: string;
  extends?: string;
  description: string;
  capability: CapabilityMode;
  whenToUse?: string;
  promptVars?: {
    roleAdditional?: string;
  };
}

// =============================================================================
// 运行时结构（加载解析后）
// =============================================================================

/** 解析完成的 Agent Profile */
export interface ResolvedProfile {
  name: string;
  description: string;
  capability: CapabilityMode;
  /** 展开后的工具白名单 */
  tools: string[];
  /** 合并后的完整 system prompt（base.roleAdditional + role.roleAdditional） */
  systemPrompt: string;
  whenToUse: string;
}

// =============================================================================
// 加载结果
// =============================================================================

export interface ProfileLoadResult {
  profiles: ResolvedProfile[];
  errors: { name: string; message: string }[];
}

// =============================================================================
// 子 Agent 规格（factory.ts 产出）
// =============================================================================

/**
 * 子 Agent 实例化规格。
 *
 * 由 factory.ts 根据 profile + 任务生成，声明"需要什么能力"。
 * 消费方（AI Agent 或 mypi 运行时）按此规格自行决定实例化方式：
 * - 临时一次性：当前场景，子 agent 执行完后销毁
 * - 持久化会话：未来扩展，可恢复的长期 agent
 *
 * profile 不感知也不绑定实例化方式。
 */
export interface SubagentSpec {
  /** 子 agent 的名称（用于诊断和追踪） */
  name: string;
  /** 来源角色名 */
  profileName: string;
  /** 当前运行环境可用的子 agent 类型 */
  subagentType: "explore" | "coder" | "plan";
  /** 完整的 task prompt（已注入 roleAdditional 约束） */
  taskPrompt: string;
  /** profile 的工具白名单（供消费方校验/过滤） */
  tools: string[];
}
