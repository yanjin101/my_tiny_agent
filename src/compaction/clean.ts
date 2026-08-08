// =============================================================================
// 摘要清洗
// 参照 grok summary.rs，mypi 精简为 2 步：
// 1. 提取 <summary> 内层内容
// 2. 中和 control token（防误解析）
// =============================================================================

import type { CompactionConfig } from "./types.ts";

/**
 * 从 LLM 响应中提取并清洗摘要
 *
 * 清洗流程：
 * 1. 提取 <summary>...</summary> 内层
 * 2. 中和 control token — `</summary>` → `</​summary>`（零宽空格）
 * 3. 折叠连续空行
 * 4. 检查退化（摘要过短）
 */
export function cleanSummary(
  raw: string,
  config: CompactionConfig,
): { summary: string; degenerate: boolean } {
  // Step 1: 提取 <summary> 内层
  let summary = extractSummaryTag(raw);

  // Step 2: 中和 control token — 防止 LLM 误将摘要中的 </summary> 解析为结束标签
  summary = neutralizeControlTokens(summary);

  // Step 3: 折叠连续空行（3 行以上 → 2 行）
  summary = collapseBlankLines(summary);

  // Step 4: 退化检测
  const degenerate = summary.trim().length < config.minSummaryLength;

  return { summary: summary.trim(), degenerate };
}

/**
 * 从文本中提取 <summary> 标签内的内容
 * 如果找不到标签，返回原始文本
 */
function extractSummaryTag(text: string): string {
  const match = text.match(/<summary>([\s\S]*?)<\/summary>/);
  if (match) {
    return match[1].trim();
  }
  // 也可能是 <!-- summary --> 格式
  const altMatch = text.match(/<!-- summary -->([\s\S]*?)<!-- \/summary -->/);
  if (altMatch) {
    return altMatch[1].trim();
  }
  return text;
}

/**
 * 中和 control token：
 * `</summary>` → `</​summary>`（零宽空格防误解析）
 * 参照 grok summary.rs 相同策略
 */
function neutralizeControlTokens(text: string): string {
  return text.replace(/<\/(summary)>/g, "</\u200B$1>");
}

/**
 * 折叠连续空行：3 行以上连续空行 → 2 行
 */
function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n");
}
