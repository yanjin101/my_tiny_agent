# TUI 模块实施计划
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 plan（tui 模块开发记录）

## 目标

实现终端交互层：banner、流式输出、思考展开/折叠、上下文指示。

## 步骤（已实施）

1. `types.ts` — TUIRenderer 契约
2. `thinking-view.ts` — ThinkingView（展开/折叠/finalize/reset）
3. `index.ts` — AppTUI（组件树 + 事件方法 + 行数保护）
4. index.ts 接线：AgentEvent → AppTUI on* 方法

## 验证

- `npm run check` 通过
- 手动：`npm run dev` 观察渲染与 Ctrl+O/Ctrl+C 交互
