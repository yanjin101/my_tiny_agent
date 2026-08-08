/**
 * 流式执行辅助函数。
 *
 * terminalOnly: 将单条 ToolOutput 包装为仅含 Terminal 的流。
 * withProgress: 将进度流 + 最终结果合并为完整的 ToolStream。
 */

import type { ToolStream, ToolOutput } from "../types/output.ts";

/** 将单条结果包装为仅含 Terminal 的流 */
export async function* terminalOnly<T>(
  result: ToolOutput<T>,
): ToolStream<T> {
  yield { kind: "terminal", result };
}

/**
 * 将进度流 + 最终 Terminal 合并为完整的 ToolStream。
 *
 * @param progress - 进度迭代器
 * @param terminal - 最终结果（Promise）
 */
export async function* withProgress<T>(
  progress: AsyncIterable<{
    content: string;
    type?: "text" | "chunk" | "log";
  }>,
  terminal: Promise<ToolOutput<T>>,
): ToolStream<T> {
  for await (const p of progress) {
    yield { kind: "progress", content: p.content, type: p.type };
  }
  yield { kind: "terminal", result: await terminal };
}
