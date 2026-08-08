// =============================================================================
// 摘要 Prompt 构建
// 参照 grok prompt.rs 的 9 节结构，mypi 精简为 4 节
// =============================================================================

import type { SummaryPromptInput } from "./types.ts";

/**
 * 构建摘要 prompt
 *
 * grok 有 9 节，mypi 只保留最关键的 4 节：
 * 1. Primary Request and Intent — 用户核心需求
 * 2. Key Technical Concepts — 关键技术概念
 * 3. Pending Tasks — 待办任务
 * 4. Current Work — 当前工作状态
 *
 * 末尾强制指令：只输出 <summary>...</summary>，禁止调用工具。
 */
export function buildSummaryPrompt(input: SummaryPromptInput): string {
  const sections: string[] = [];

  // Section 1: Primary Request and Intent
  sections.push(
    "## Primary Request and Intent\n" +
    "Summarize the user's primary request and overall intent. " +
    "What is the main goal the user is trying to achieve?\n" +
    `Request: ${input.primaryRequest}`
  );

  // Section 2: Key Technical Concepts
  if (input.keyConcepts.length > 0) {
    sections.push(
      "## Key Technical Concepts\n" +
      "List the key technical concepts, terms, and code components discussed so far:\n" +
      input.keyConcepts.map((c) => `- ${c}`).join("\n")
    );
  }

  // Section 3: Pending Tasks
  if (input.pendingTasks.length > 0) {
    sections.push(
      "## Pending Tasks\n" +
      "List any incomplete tasks, open questions, or action items:\n" +
      input.pendingTasks.map((t) => `- ${t}`).join("\n")
    );
  }

  // Section 4: Current State
  sections.push(
    "## Current State\n" +
    "Describe the current state of the work — what has been implemented, " +
    "what is being discussed, and where things stand now.\n" +
    `Current: ${input.currentState}`
  );

  // Compose final prompt
  const prompt =
    "Please summarize the following conversation sections into a concise " +
    "compacted summary. Focus on preserving essential context, decisions, " +
    "and open items. Omit repetitive details, resolved issues, and verbose output.\n\n" +
    sections.join("\n\n") +
    "\n\n## Output Format\n" +
    'Output ONLY a <summary> XML tag containing your summary, like:\n' +
    '<summary>\nYour concise summary here...\n</summary>\n' +
    "Do NOT include any other text, tool calls, or analysis outside the <summary> tag.";

  return prompt;
}
