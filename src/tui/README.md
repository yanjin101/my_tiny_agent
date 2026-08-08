# tui

终端交互层——基于 `@earendil-works/pi-tui`。

## 是什么

`AppTUI` 实现 Agent 事件的终端渲染：banner、消息区、思考过程展开/折叠（`ThinkingView`）、流式回答、工具调用记录、上下文占用指示（右上角 `ctx: 45.3%`）。实现 `TUIRenderer` 契约。

## 目录

```
src/tui/
├── types.ts         ← TUIRenderer 接口（Agent 事件 → 渲染）
├── index.ts         ← AppTUI 主类
└── thinking-view.ts ← 思考过程展开/折叠组件
```

## 关键交互

- `Ctrl+O` 展开/折叠思考过程
- `Ctrl+C` 中断（无回调时退出）
- `Esc` 退出
- 回答超过 100 行、历史超过 200 行时自动截断，防止 overlay 跳动

## 渲染流程

```mermaid
flowchart TD
    A["Agent 事件流<br/>（agent_start/turn_start/message_stream/tool_execution...）"] --> B["TUIRenderer 契约<br/>AppTUI 接收"]
    B --> C{"事件类型"}
    C -- "消息流" --> D["流式回答渲染<br/>ThinkingView 折叠区"]
    C -- "工具调用" --> E["工具调用记录行"]
    C -- "上下文占用" --> F["右上角 ctx 指示<br/>（如 ctx: 45.3%）"]
    D --> G["回答超 100 行截断<br/>历史超 200 行截断"]
    E --> G
    F --> G

