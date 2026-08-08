/** 单次工具调用的上下文 — 由框架注入 */
export interface ToolCallContext {
  /** 工作目录 */
  cwd: string;
  /** 取消信号 */
  abortSignal?: AbortSignal;
  /** 调用来源 */
  source?: string;
}
