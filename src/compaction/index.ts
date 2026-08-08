// =============================================================================
// Context Compaction 入口编排 + 重试循环
// 参照 grok compact.rs + sample.rs，mypi 内联精简版
// =============================================================================

import type { Message } from "../types.ts";
import type { LLMConfig } from "../types.ts";
import { callLLM } from "../llm.ts";
import { buildSummaryPrompt } from "./prompt.ts";
import { cleanSummary } from "./clean.ts";
import {
  type CompactResult,
  type CompactionConfig,
  type SummaryPromptInput,
  FailureKind,
  DEFAULT_COMPACTION_CONFIG,
  estimateMessagesTokens,
} from "./types.ts";

/**
 * 判断是否需要触发 compaction
 *
 * 当 messages (不含 system) 的估算 token 超过阈值时返回 true。
 *
 * 阈值 = (maxContextSize - reservedContextSize) * thresholdRatio
 */
export function shouldCompact(
  messages: Message[],
  maxContextSize: number,
  reservedContextSize: number,
  config: CompactionConfig = DEFAULT_COMPACTION_CONFIG,
): boolean {
  const nonSystem = messages.filter((m) => m.role !== "system");
  const estimated = estimateMessagesTokens(nonSystem);
  const budget = maxContextSize - reservedContextSize;
  return estimated > budget * config.thresholdRatio;
}

/**
 * 压缩对话历史（Full-Replace 策略）
 *
 * Pipeline:
 * 1. 提取最近的 N 条消息作为上下文
 * 2. 构建摘要 prompt → 调 LLM
 * 3. 清洗摘要 + 退化检测
 * 4. 重试（Transient 错误）
 * 5. 组装压缩后的消息列表
 */
export async function compactHistory(
  messages: Message[],
  llmConfig: LLMConfig,
  config: CompactionConfig = DEFAULT_COMPACTION_CONFIG,
): Promise<CompactResult> {
  const nonSystem = messages.filter((m) => m.role !== "system");

  if (nonSystem.length === 0) {
    throw new Error("没有可压缩的消息");
  }

  // 保留最近 2 轮 message pair 不压缩（含当前用户输入和正在处理的 tool call）
  const keepRecent = 4; // 2 user + 2 assistant
  const compactEnd = Math.max(0, nonSystem.length - keepRecent);
  const toCompact = nonSystem.slice(0, compactEnd);
  const recent = nonSystem.slice(compactEnd);

  if (toCompact.length === 0) {
    // 没有需要压缩的历史
    return {
      summary: "",
      range: [0, 0],
      originalCount: 0,
      retries: 0,
    };
  }

  // 提取摘要信息
  const promptInput = extractPromptInput(toCompact, recent);

  // 构建 prompt
  const prompt = buildSummaryPrompt(promptInput);

  // 重试循环
  let lastError: Error | null = null;
  let summary = "";
  let retries = 0;

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    try {
      const response = await callLLM(llmConfig, {
        messages: [
          { role: "system", content: "You are a conversation summarizer. Be concise and accurate." },
          { role: "user", content: prompt },
        ],
      });

      const rawOutput = response.choices[0]?.message?.content || "";
      const cleaned = cleanSummary(rawOutput, config);

      if (cleaned.degenerate) {
        lastError = new Error(`摘要退化（仅 ${cleaned.summary.length} 字符）`);
        if (attempt < config.maxRetries) {
          retries++;
          continue; // 重试
        }
        summary = cleaned.summary;
        break;
      }

      summary = cleaned.summary;
      break;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const kind = classifyError(lastError);

      if (kind === FailureKind.Deterministic) {
        // 确定性问题不重试
        break;
      }

      if (attempt < config.maxRetries) {
        retries++;
        // Transient: 等一会再试
        await sleep(1000 * (attempt + 1));
        continue;
      }
    }
  }

  // 如果最终摘要仍然为空，使用降级摘要
  if (!summary) {
    summary = buildFallbackSummary(toCompact);
  }

  return {
    summary,
    range: [0, compactEnd],
    originalCount: toCompact.length,
    retries,
  };
}

/**
 * 将压缩后的摘要替换回消息列表
 *
 * 组装策略（参照 grok assemble.rs，mypi 精简为 4 层）：
 * [system] → [recent messages] → [summary] → [current message]
 */
export function applyCompaction(
  messages: Message[],
  result: CompactResult,
): Message[] {
  if (!result.summary || result.originalCount === 0) {
    return messages;
  }

  // 分离 system prompt
  const system = messages.filter((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  // 保留 recent 部分
  const recent = nonSystem.slice(result.range[1]);

  // 构造压缩后的消息列表
  const compacted: Message[] = [
    ...system,
    {
      role: "assistant",
      content: `[Context Compaction — 以下是对之前 ${result.originalCount} 条对话的摘要]\n\n${result.summary}`,
    },
    ...recent,
  ];

  return compacted;
}

// ================================================================
// 内部辅助
// ================================================================

/**
 * 从待压缩消息中提取摘要 prompt 输入
 */
function extractPromptInput(
  toCompact: Message[],
  recent: Message[],
): SummaryPromptInput {
  // 找第一条用户消息作为 primary request
  const firstUser = toCompact.find((m) => m.role === "user");
  const lastUser = recent.find((m) => m.role === "user");

  return {
    primaryRequest: firstUser?.content?.slice(0, 200) || "未识别",
    keyConcepts: extractConcepts(toCompact),
    pendingTasks: extractTasks(toCompact),
    currentState: lastUser?.content?.slice(0, 200) || "进行中",
  };
}

/**
 * 从消息中提取关键技术概念（基于关键词启发式）
 */
function extractConcepts(messages: Message[]): string[] {
  const concepts = new Set<string>();
  const keywords = ["compaction", "token", "context", "session", "agent",
    "压缩", "上下文", "窗口", "摘要", "重试"];

  for (const msg of messages) {
    if (msg.content) {
      for (const kw of keywords) {
        if (msg.content.includes(kw)) {
          concepts.add(kw);
        }
      }
    }
  }

  return Array.from(concepts);
}

/**
 * 从消息中提取待办任务
 */
function extractTasks(messages: Message[]): string[] {
  const tasks: string[] = [];
  const taskPatterns = [
    /(?:待办|TODO|todo|✅|☐)\s*(.+)/g,
    /(?:下一步|next|需要|need to)\s*(.+)/gi,
  ];

  for (const msg of messages) {
    if (msg.content) {
      for (const pattern of taskPatterns) {
        let match;
        while ((match = pattern.exec(msg.content)) !== null) {
          tasks.push(match[1].trim());
        }
      }
    }
  }

  return tasks;
}

/**
 * 构建降级摘要（当 LLM 调用全部失败时）
 */
function buildFallbackSummary(messages: Message[]): string {
  const userCount = messages.filter((m) => m.role === "user").length;
  const assistantCount = messages.filter((m) => m.role === "assistant").length;
  const toolCount = messages.filter((m) => m.role === "tool").length;

  return (
    `[Fallback Summary] 共 ${messages.length} 条消息 ` +
    `(${userCount} 条用户消息, ${assistantCount} 条助手回复, ${toolCount} 条工具调用)。`
  );
}

/**
 * 分类 LLM 错误（同 grok failure.rs）
 */
function classifyError(err: Error): FailureKind {
  const msg = err.message.toLowerCase();

  // Deterministic: 重试也无效
  if (
    msg.includes("4") || msg.includes("auth") ||
    msg.includes("context_length") || msg.includes("invalid")
  ) {
    return FailureKind.Deterministic;
  }

  // Transient: 等一等可能恢复
  return FailureKind.Transient;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
