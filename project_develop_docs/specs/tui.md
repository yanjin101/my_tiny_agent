# TUI 模块规格
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 spec（tui 模块规格说明）

## 业务场景

Agent 运行需要终端可视化：流式输出、思考过程、上下文占用、工具调用记录。TUI 模块基于 `@earendil-works/pi-tui` 提供完整的终端交互界面。

## 核心定义

- **`TUIRenderer`** — 渲染器契约：Agent 事件（onTurnStart/onThinking/onAnswer/onToolStart/onToolEnd/onContextUsage/onError/onEnd/onUserInput）→ 渲染
- **`AppTUI`** — 实现 TUIRenderer 的主类

## 接口

- `start(model, toolNames)` / `stop()` / `reset()`
- 事件方法：见 TUIRenderer（与 AgentEvent 一一对应）
- 交互：Ctrl+O 展开/折叠思考、Ctrl+C 中断、Esc 退出

## 约束

- 内容防溢出：回答 >100 行截断、历史 >200 行截断
- 上下文指示：右上角 `ctx: {percent}% ({tokens}/{maxTokens})`，>80% 黄色
