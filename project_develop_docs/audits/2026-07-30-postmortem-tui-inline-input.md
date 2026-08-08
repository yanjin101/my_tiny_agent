# Postmortem: TUI 输入框跳动修复（改内联渲染）
> 场景: 复盘 TUI 输入框改内联渲染解决跳动问题的修复过程

> 时间：2026-07-30
> 工作流：vibe-quick-fix（补）
> 实施人：implementer → verifier

## 修复了什么

**现象：** mypi 终端输出时，底部输入框上下跳动。

**根因分析：** 输入框通过 `showOverlay` 渲染为 overlay，使用 `row: "100%"` 定位到底部。但 Overlay 的渲染位置基于 `availHeight`（视口高度），当主内容区高度频繁变化（ThinkingView 行数增长 + 流式 answer 逐 token 追加 + 100ms spinner 重绘），Windows 终端在处理快速差异渲染时会出现 overlay 位置的抖动。

**修复：** 去掉两个 overlay（inputField + contextStatus），改为 `root.addChild()` 直接追加到主内容末尾。输入框成为内容流的一部分，终端向上滚动时输入框自然保持在底部，不再依赖 overlay 的绝对定位。

## 验证结果

- npm run typecheck: ✅ 零错误

## 发现的问题

1. 第一次修复（固定 ThinkingView 高度）方向不对，根因不在内容高度变化，而在 overlay 的渲染机制
2. 第二次才找到正确根因——应避免使用 overlay

## 改进措施

1. TUI 组件优先用内联布局（addChild），overlay 只用于真正的浮动层（弹窗、提示）
2. 问题排查应逐层验证假设，不要一次改多个变量
