// =============================================================================
// mypi TUI — 基于 pi-tui 框架的终端交互层
// =============================================================================

import { TUI, Container, Text, ProcessTerminal, visibleWidth, SelectList, type SelectItem, type EditorTheme, type SelectListTheme, type AutocompleteProvider } from "@earendil-works/pi-tui";
import { BorderedEditor } from "./bordered-editor.ts";
import { ThinkingView } from "./thinking-view.ts";
import type { TUIRenderer } from "./types.ts";

/** 选择列表主题（showSelector 弹窗 + Editor 命令菜单共用） */
const SELECT_LIST_THEME: SelectListTheme = {
  selectedPrefix: (t) => `\x1b[36m→ \x1b[0m${t}`,
  selectedText: (t) => `\x1b[36m${t}\x1b[0m`,
  description: (t) => `\x1b[90m${t}\x1b[0m`,
  scrollInfo: (t) => `\x1b[90m${t}\x1b[0m`,
  noMatch: (t) => `\x1b[90m${t}\x1b[0m`,
};

/** 输入框 Editor 主题（青色边框 + 复用选择列表主题） */
const EDITOR_THEME: EditorTheme = {
  borderColor: (str) => `\x1b[34m${str}\x1b[0m`,
  selectList: SELECT_LIST_THEME,
};

function formatContextStatus(percent: number, tokens: number, maxTokens: number): string {
  const pct = `${(percent * 100).toFixed(1)}%`;
  const tokenStr = tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens);
  const maxStr = maxTokens >= 1000 ? `${(maxTokens / 1000).toFixed(1)}k` : String(maxTokens);
  const color = percent > 0.8 ? "\x1b[33m" : "\x1b[32m"; // >80% 黄色, 否则绿色
  return `${color}ctx: ${pct} (${tokenStr}/${maxStr})\x1b[0m`;
}

export class AppTUI implements TUIRenderer {
  private terminal: ProcessTerminal;
  private tui: TUI;
  private messages: Container;
  private banner: Text;
  private transcript: Text;
  private thinkingView: ThinkingView;
  private answerText: Text;
  private editor: BorderedEditor;
  private contextStatus: Text;
  private root: Container;

  private answerBuf = "";
  private transcriptText = "";
  private resetThinkingOnNextTurn = false;  // 新用户输入时清旧 thinking

  public onSubmit: ((input: string) => void) | null = null;
  public onAbort: (() => void) | null = null;

  constructor() {
    this.terminal = new ProcessTerminal();
    this.tui = new TUI(this.terminal);

    this.banner = new Text("", 0, 0);
    this.transcript = new Text("", 0, 0);
    this.thinkingView = new ThinkingView(this.tui);
    this.answerText = new Text("", 0, 0);
    this.messages = new Container();
    this.editor = new BorderedEditor(this.tui, EDITOR_THEME);
    this.contextStatus = new Text("ctx: 0.0%", 0, 0);
    this.root = new Container();

    this.messages.addChild(this.banner);
    this.messages.addChild(this.transcript);
    this.messages.addChild(this.thinkingView);
    this.messages.addChild(this.answerText);

    this.root.addChild(this.messages);

    this.tui.addChild(this.root);
    // 输入框：矩形边框 Editor 占主体宽度，右侧预留 ctx 显示区
    // （ctx 固定挂在 bottom-right——矩形外的右下角，紧贴矩形）
    const ctxReserve = 30;
    this.tui.showOverlay(this.editor, {
      anchor: "bottom-left",
      row: "100%",
      width: Math.max(40, this.tui.terminal.columns - ctxReserve),
    });
    // ctx 必须显式 width（默认 overlay 宽 80 列会 pad 覆盖矩形右端）——只占右侧预留区
    this.tui.showOverlay(this.contextStatus, {
      anchor: "bottom-right",
      row: "100%",
      width: ctxReserve,
    });
    this.tui.setFocus(this.editor);

    // Ctrl+C
    this.tui.addInputListener((data: string) => {
      // Ctrl+O: 展开/折叠 thinking
      if (data === "\x0f") {
        if (this.thinkingView?.isActive()) {
          this.thinkingView.toggle();
          this.tui.requestRender();
        }
        return { consume: true };
      }
      if (data === "\x03") {
        if (this.onAbort) {
          this.onAbort();
        } else {
          this.tui.stop();
          process.exit(0);
        }
        return { consume: true };
      }
      return undefined;
    });

    // Enter 提交（Editor 内建：Enter=提交、Shift+Enter=换行、↑↓=历史导航）
    this.editor.onSubmit = (value: string) => {
      if (!value.trim()) return;
      this.editor.setText("");
      this.editor.addToHistory(value.trim());
      this.onSubmit?.(value.trim());
    };
  }

  showBanner(model: string, toolNames: string[]): void {
    this.banner.setText(this.createBannerText(model, toolNames));
  }

  private createBannerText(model: string, toolNames: string[]): string {
    const tools = toolNames.join(", ");
    const rawLines = [
      `mypi Agent v0.1`,
      `model: ${model}`,
      `tools: ${tools}`,
      `type "exit" to quit`,
      `Ctrl+O 展开/折叠思考过程`,
    ];
    const contentWidth = Math.max(...rawLines.map((l) => visibleWidth(l)));
    const boxWidth = Math.min(Math.max(contentWidth + 4, 50), 60);
    const pad = "─".repeat(boxWidth - 2);
    const blue = "\x1b[34m";
    const reset = "\x1b[0m";
    const result: string[] = [`${blue}┌${pad}┐`];
    for (const line of rawLines) {
      const maxContent = boxWidth - 4;
      const vw = visibleWidth(line);
      let display = line;
      if (vw > maxContent) {
        display = line.slice(0, maxContent - 3) + "...";
      }
      const dvw = Math.min(vw, maxContent);
      const rightPad = boxWidth - 4 - dvw;
      result.push(`│ ${display}${" ".repeat(rightPad)} │`);
    }
    result.push(`└${pad}┘${reset}`);
    return result.join("\n");
  }

  start(model: string, toolNames: string[]): void {
    this.showBanner(model, toolNames);
    this.tui.start();
  }
  stop(): void { this.tui.stop(); }

  // ================================================================
  // Agent 事件 — 不增删子组件，仅通过 ThinkingView 内部状态切换
  // ================================================================

  onUserInput(input: string): void {
    this.transcriptText += `\n\x1b[33m> ${input}\x1b[0m\n`;
    this.transcript.setText(this.transcriptText);
    this.resetThinkingOnNextTurn = true;
  }

  /** 系统消息（slash 命令反馈等）——显示在消息区，非用户输入 */
  onSystemMessage(message: string): void {
    this.transcriptText += `\n\x1b[36m[system] ${message}\x1b[0m\n`;
    this.transcript.setText(this.transcriptText);
    this.tui.requestRender();
  }

  // ================================================================
  // 弹窗选择列表（slash 选择项交互，参考 pi agent 选择器）
  // 复用 pi-tui 内置 SelectList：↑↓ 选择、输入过滤、Enter 确认、Esc 取消
  // ================================================================

  private selectorActive = false;

  /**
   * 弹出选择列表，覆盖在输入框上。
   * @param items      候选项（value=选中返回值 / label=主列 / description=描述列）
   * @param onSelect   用户 Enter 选中某候选项
   * @param onCancel   用户 Esc 取消（或选择器被关闭）
   */
  showSelector(items: SelectItem[], onSelect: (item: SelectItem) => void, onCancel?: () => void): void {
    if (this.selectorActive || items.length === 0) return;
    this.selectorActive = true;

    const list = new SelectList(items, 8, SELECT_LIST_THEME);

    const overlay = this.tui.showOverlay(list, { anchor: "top-center", row: "20%" });
    this.tui.setFocus(list);

    const close = (): void => {
      if (!this.selectorActive) return;
      this.selectorActive = false;
      overlay.hide();
      this.tui.setFocus(this.editor);
      this.tui.requestRender();
    };

    list.onSelect = (item: SelectItem) => {
      close();
      onSelect(item);
    };
    list.onCancel = () => {
      close();
      onCancel?.();
    };
  }

  /** 设置 Editor 的 autocomplete provider（slash 命令菜单等，由 src/index.ts 注入） */
  setAutocompleteProvider(provider: AutocompleteProvider): void {
    this.editor.setAutocompleteProvider(provider);
  }

  onContextUsage(percent: number, tokens: number, maxTokens: number): void {
    this.contextStatus.setText(formatContextStatus(percent, tokens, maxTokens));
    this.tui.requestRender();
  }

  onTurnStart(): void {
    this.answerBuf = "";
    this.answerText.setText("");
    // 新用户输入的第一轮 → 清空旧的 thinking，保留新用户输入后的思考链路
    if (this.resetThinkingOnNextTurn) {
      this.thinkingView.reset();
      this.resetThinkingOnNextTurn = false;
    }
    // 同一次输入内的多轮 tool call → 不 reset，thinking 继续累积
    this.tui.setFocus(null);
    this.tui.requestRender();
  }

  onThinking(token: string): void {
    this.thinkingView.appendToken(token);
    this.tui.requestRender();
  }

  onAnswer(token: string): void {
    this.thinkingView.finalize();
    this.answerBuf += token;
    // 流式回答超过 100 行时截断顶部，防止内容溢出导致 overlay 跳动
    const answerLines = this.answerBuf.split("\n");
    if (answerLines.length > 100) {
      this.answerBuf = answerLines.slice(-100).join("\n");
    }
    this.answerText.setText(this.answerBuf);
    this.tui.requestRender();
  }

  onToolStart(toolName: string): void {
    this.thinkingView.finalize();
    // 工具调用信息也记入 thinking lines，展开时可见
    this.thinkingView.appendToken(`\n🔧 调用工具: ${toolName}\n`);
    this.answerBuf += `\n\x1b[36m🔧 调用工具: ${toolName}\x1b[0m\n`;
    this.answerText.setText(this.answerBuf);
    this.tui.requestRender();
  }

  onToolEnd(result: string): void {
    const snippet = result.slice(0, 300);
    // 工具结果也记入 thinking lines
    this.thinkingView.appendToken(`  → ${snippet}${result.length > 300 ? "…" : ""}\n`);
    this.answerBuf += `\x1b[90m  → ${snippet}${result.length > 300 ? "…" : ""}\x1b[0m\n\n`;
    this.answerText.setText(this.answerBuf);
    this.tui.requestRender();
  }

  onError(msg: string): void {
    this.answerBuf += `\n\x1b[31m❌ ${msg}\x1b[0m\n`;
    this.answerText.setText(this.answerBuf);
    this.tui.requestRender();
  }

  /** 本轮结束 */
  onEnd(): void {
    this.transcriptText += this.answerBuf + "\n";
    // 限制历史行数不超过 200 行，防止内容无限增长导致 overlay 跳动
    const lines = this.transcriptText.split("\n");
    if (lines.length > 200) {
      this.transcriptText = lines.slice(-200).join("\n");
    }
    this.transcript.setText(this.transcriptText);
    this.answerBuf = "";
    this.answerText.setText("");
    // 思考内容保留在 finalized+collapsed 状态，用户按 Ctrl+O 可展开查看
    // 下轮 turn_start 的 reset() 会清空

    this.tui.setFocus(this.editor);
    this.tui.requestRender();
  }

  reset(): void {
    this.transcriptText = "";
    this.transcript.setText("");
    this.answerText.setText("");
    this.answerBuf = "";
    this.thinkingView.deactivate();
    this.tui.requestRender();
  }
}
