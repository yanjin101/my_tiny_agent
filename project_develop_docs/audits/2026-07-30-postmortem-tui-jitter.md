# Postmortem: TUI 输入框跳动修复
> 场景: 复盘 TUI 输入框跳动问题的修复过程

> 时间：2026-07-30
> 工作流：vibe-quick-fix（补）
> 实施人：implementer → verifier

## 修复了什么

**现象：** mypi 终端输出时，最下方的输入框上下跳动。

**根因：** `TranskingView` 在流式折叠状态下，`render()` 返回的行数随 `this.lines` 数组动态增长（从 0 到 N 行）。主内容区高度不断变化，导致底部的 overlay 输入框位置抖动。

**修复：** 折叠状态下固定为 4 行高度（转圈行 + 最多 3 行预览 + 空行补齐），内容高度不再变化，输入框位置稳定。

## 验证结果

- npm test: ✅ 通过
- npm run typecheck: ✅ 零错误

## 发现的问题

1. 未走 `vibe-quick-fix` 流程就直接修改代码了
2. 修改后未补 postmortem

## 改进措施

1. bug fix 必须先选 workflow，修完写 postmortem
2. `TranskingView` 的折叠态渲染应该固定高度——同类问题以后从设计上避免
