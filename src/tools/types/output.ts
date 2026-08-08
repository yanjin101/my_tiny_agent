/**
 * 工具输出和流式类型。
 *
 * ToolOutput 是单次调用的结果，支持富文本 content blocks。
 * ToolStream 是流式输出的 AsyncIterable，用于支持增量结果（如 bash 实时输出）。
 */

/** 富内容块 — 模型可见 */
export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: string; data: string }
  | { type: "resource"; uri: string; mimeType?: string; text?: string };

/** 类型安全的工具输出 */
export interface ToolOutput<T = string> {
  /** 结构化数据 */
  data: T;
  /** 是否出错 */
  isError: boolean;
  /** 错误信息（isError=true 时） */
  errorMessage?: string;
  /**
   * 模型可见的富内容。
   * 默认从 data 自动推导 text block。
   * 重载此字段可返回图片、资源引用等。
   */
  modelOutput?: ContentBlock[];
}

/** 流中的一个条目 */
export type ToolStreamItem<T> =
  | { kind: "progress"; content: string; type?: "text" | "chunk" | "log" }
  | { kind: "terminal"; result: ToolOutput<T> };

/** 流式结果 — 支持 for-await-of 消费 */
export type ToolStream<T> = AsyncIterable<ToolStreamItem<T>>;
