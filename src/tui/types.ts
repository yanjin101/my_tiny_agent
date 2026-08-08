/**
 * src/tui/types.ts — TUI 渲染层核心类型
 *
 * 类型先于实现：AppTUI 渲染器契约。Agent 事件 → TUI 渲染的对接接口。
 */

/** 终端渲染器 — AppTUI 实现的公共契约 */
export interface TUIRenderer {
  /** 启动时显示 banner（model + 工具列表） */
  showBanner(model: string, toolNames: string[]): void;
  /** 启动/停止 */
  start(model: string, toolNames: string[]): void;
  stop(): void;
  reset(): void;

  // Agent 事件 → 渲染
  /** 用户输入回显 */
  onUserInput(input: string): void;
  /** 上下文占用更新 */
  onContextUsage(percent: number, tokens: number, maxTokens: number): void;
  /** 单轮开始 */
  onTurnStart(): void;
  /** 思考流 token */
  onThinking(token: string): void;
  /** 回答流 token */
  onAnswer(token: string): void;
  /** 工具调用开始 */
  onToolStart(toolName: string): void;
  /** 工具调用结束 */
  onToolEnd(result: string): void;
  /** 错误 */
  onError(msg: string): void;
  /** 本轮结束 */
  onEnd(): void;
}
