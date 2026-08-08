// =============================================================================
// src/tui/bordered-editor.ts — 带完整矩形边框的输入编辑器
// pi-tui Editor 只画上下两条水平边框线（"no side borders, just horizontal
// lines above and below"）——本组件包一层矩形边框（┌─┐│└┘）补全四边：
//   上边框 ┌───┐ / 内容行 │...│（行宽严格对齐）/ 下边框 └───┘
// 内部 Editor 的 borderColor 置空（横线由本组件绘制），其余能力全转发。
// =============================================================================

import {
  Editor,
  TUI,
  visibleWidth,
  type AutocompleteProvider,
  type Component,
  type EditorTheme,
  type Focusable,
} from "@earendil-works/pi-tui";

/** 带完整矩形边框的输入编辑器（实现 Component + Focusable，可直接挂 overlay） */
export class BorderedEditor implements Component, Focusable {
  private editor: Editor;
  private border: (str: string) => string;

  constructor(tui: TUI, theme: EditorTheme) {
    this.border = theme.borderColor;
    // 去掉 Editor 内置上下横线（空字符串 → 空行，render 时跳过），矩形由本组件绘制
    this.editor = new Editor(tui, { ...theme, borderColor: () => "" });
  }

  // Focusable：focused 同步给内部 Editor（控制硬件光标 marker 渲染）
  get focused(): boolean {
    return this.editor.focused;
  }
  set focused(v: boolean) {
    this.editor.focused = v;
  }

  // 转发 onSubmit（AppTUI 设置提交回调）
  get onSubmit(): ((text: string) => void) | undefined {
    return this.editor.onSubmit;
  }
  set onSubmit(fn: ((text: string) => void) | undefined) {
    this.editor.onSubmit = fn;
  }

  /** 设置 Editor 的 autocomplete provider（slash 命令菜单等） */
  setAutocompleteProvider(provider: AutocompleteProvider): void {
    this.editor.setAutocompleteProvider(provider);
  }

  setText(text: string): void {
    this.editor.setText(text);
  }
  getText(): string {
    return this.editor.getText();
  }
  addToHistory(text: string): void {
    this.editor.addToHistory(text);
  }

  invalidate(): void {
    this.editor.invalidate();
  }

  handleInput(data: string): void {
    this.editor.handleInput(data);
  }

  render(width: number): string[] {
    const innerWidth = Math.max(1, width - 2);
    const lines: string[] = [];
    lines.push(this.border(`┌${"─".repeat(innerWidth)}┐`));
    for (const line of this.editor.render(innerWidth)) {
      // 跳过 Editor 内置横线空行（borderColor 已置空产生的空行）
      if (line.trim() === "") continue;
      // 行宽严格对齐：竖线 + 内容 + 右侧补齐空格 + 竖线 = width
      const pad = " ".repeat(Math.max(0, innerWidth - visibleWidth(line)));
      lines.push(`${this.border("│")}${line}${pad}${this.border("│")}`);
    }
    lines.push(this.border(`└${"─".repeat(innerWidth)}┘`));
    return lines;
  }
}
