// =============================================================================
// ThinkingView — pi-tui 组件：转圈 + 思考内容 + 折叠/展开
// =============================================================================

import type { Component, TUI as TuiClass } from "@earendil-works/pi-tui";
import { truncateToWidth } from "@earendil-works/pi-tui";

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SPINNER_INTERVAL_MS = 300;
const PREVIEW_LINES = 4; const FIXED_HEIGHT = 4;

export class ThinkingView implements Component {
  private lines: string[] = [];
  private collapsed = false;
  private live = false;
  /** 是否激活（active=false 时 render 返回空数组，占 0 高度） */
  private active = false;
  private spinnerFrame = 0;
  private spinnerTimer: ReturnType<typeof setInterval> | null = null;
  private ui: TuiClass;

  constructor(ui: TuiClass) {
    this.ui = ui;
  }

  /** 激活并清空（新一轮开始） */
  reset(): void {
    this.stopSpinner();
    this.lines = [];
    this.collapsed = true;  // 默认折叠
    this.live = true;
    this.active = true;
    this.startSpinner();
  }

  /** 流式追加 thinking token */
  appendToken(token: string): void {
    if (!this.active) this.active = true;
    if (this.lines.length === 0) this.lines.push("");
    const lastIdx = this.lines.length - 1;
    const parts = token.split("\n");
    this.lines[lastIdx] += parts[0];
    for (let i = 1; i < parts.length; i++) {
      this.lines.push(parts[i]);
    }

    if (!this.live) {
      this.live = true;
      this.startSpinner();
    }
  }

  /** thinking 结束，停止转圈 */
  finalize(): void {
    this.live = false;
    this.stopSpinner();
    this.collapsed = true;
  }

  /** 完全停用（最终清理时调用，render 返回空） */
  deactivate(): void {
    this.stopSpinner();
    this.live = false;
    this.active = false;
    this.collapsed = false;
    this.lines = [];
  }

  /** 切换折叠/展开 */
  toggle(): void {
    if (!this.active) return;
    this.collapsed = !this.collapsed;
  }

  isCollapsed(): boolean {
    return this.collapsed;
  }
  isLive(): boolean {
    return this.live;
  }
  isActive(): boolean {
    return this.active;
  }

  // ================================================================
  // Component 接口
  // ================================================================

  invalidate(): void {
    // no cache
  }

  render(width: number): string[] {
    // 不活跃时占 0 高度
    if (!this.active) return [];

    const result: string[] = [];
    const dim = (s: string) => `\x1b[90m${s}\x1b[0m`;
    const trunc = (s: string) => truncateToWidth(s, width);

    if (this.live && this.collapsed) {
      const spinner = SPINNER_FRAMES[this.spinnerFrame] || SPINNER_FRAMES[0];
      result.push(dim(trunc(`${spinner} thinking...`)));
      const visible = this.lines.slice(-3);
      for (const line of visible) {
        result.push(dim(trunc(line || " ")));
      }
      while (result.length < FIXED_HEIGHT) {
        result.push(dim(" "));
      }
    } else if (this.collapsed) {
      // 非流式折叠：前 2 行 + 剩余行数提示
      const preview = this.lines.slice(0, PREVIEW_LINES);
      for (const line of preview) {
        result.push(dim(trunc(line)));
      }
      const remaining = this.lines.length - PREVIEW_LINES;
      if (remaining > 0) {
        result.push(dim(trunc(`...(已折叠 ${remaining} 行, Ctrl+O 展开)`)));
      } else {
        result.push(dim(trunc(`[Ctrl+O 展开推理]`)));
      }
    } else {
      // 展开（流式或已完成）：完整内容
      for (const line of this.lines) {
        result.push(dim(trunc(line)));
      }
    }

    return result;
  }

  // ================================================================
  // Spinner
  // ================================================================

  private startSpinner(): void {
    this.spinnerTimer = setInterval(() => {
      this.spinnerFrame = (this.spinnerFrame + 1) % SPINNER_FRAMES.length;
      this.ui.requestRender();
    }, SPINNER_INTERVAL_MS);
    if (this.spinnerTimer?.unref) this.spinnerTimer.unref();
  }

  private stopSpinner(): void {
    if (this.spinnerTimer !== null) {
      clearInterval(this.spinnerTimer);
      this.spinnerTimer = null;
    }
  }
}
