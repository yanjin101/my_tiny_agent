// =============================================================================
// Context Compaction 类型定义
// 参照 grok code_compaction 的 failure.rs / config.rs
// =============================================================================

import type { Message } from "../types.ts";

// ================================================================
// 失败分类（同 grok failure.rs 的 FailureKind）
// ================================================================

export enum FailureKind {
  /** 重试也没用，立即停止 — 如 4xx/auth/context_length */
  Deterministic = "Deterministic",
  /** 等一等可能恢复 — 如 5xx/超时 */
  Transient = "Transient",
}

// ================================================================
// 配置
// ================================================================

export interface CompactionConfig {
  /** 触发阈值系数：当 messages token 估算超过 (maxContextSize - reservedContextSize) * thresholdRatio 时触发 */
  thresholdRatio: number;
  /** 最大重试次数 */
  maxRetries: number;
  /** 摘要最小有效字数 */
  minSummaryLength: number;
  /** 压缩 prompt 的模型（默认与主模型相同） */
  model?: string;
}

export const DEFAULT_COMPACTION_CONFIG: CompactionConfig = {
  thresholdRatio: 0.85,
  maxRetries: 2,
  minSummaryLength: 100,
};

// ================================================================
// 压缩结果
// ================================================================

/** 摘要压缩结果 */
export interface CompactResult {
  /** 压缩后的摘要文本 */
  summary: string;
  /** 被压缩的消息范围 [start, end) — 对应 this.messages 的索引 */
  range: [number, number];
  /** 原始消息数量 */
  originalCount: number;
  /** 重试次数 */
  retries: number;
}

// ================================================================
// Prompt 构建参数
// ================================================================

export interface SummaryPromptInput {
  /** 用户最原始的需求 */
  primaryRequest: string;
  /** 讨论过的关键技术概念 */
  keyConcepts: string[];
  /** 待办任务 */
  pendingTasks: string[];
  /** 当前工作状态 */
  currentState: string;
}

// ================================================================
// Token 估算辅助
// ================================================================

/** 粗略估算消息的 token 数（~4 chars/token 中文，~1 token/word 英文） */
export function estimateTokens(text: string): number {
  // 混合中英文：中文字符按 1.5 token，其他按 0.3 token
  let tokens = 0;
  for (const char of text) {
    if (char >= "\u4e00" && char <= "\u9fff") {
      tokens += 1.5;
    } else {
      tokens += 0.3;
    }
  }
  return Math.ceil(tokens);
}

/** 估算 Message 列表的 token 总数 */
export function estimateMessagesTokens(messages: Message[]): number {
  let total = 0;
  for (const msg of messages) {
    if (msg.content) {
      total += estimateTokens(msg.content);
    }
    // role/name/tool_calls 等 overhead 粗略加 10 token
    total += 10;
  }
  return total;
}
