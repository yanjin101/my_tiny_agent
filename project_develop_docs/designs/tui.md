# TUI 模块设计
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 design（tui 模块设计说明）

## 设计要点

- **组件树**：root Container → messages（banner + transcript + thinkingView + answerText）+ overlay（inputField 底部、contextStatus 右下）
- **ThinkingView**：思考过程独立组件，支持展开/折叠（Ctrl+O）、finalize、reset
- **事件直通**：AppTUI 的 on* 方法由 index.ts 从 AgentEvent 订阅转发，不增删子组件
- **行数保护**：answerBuf >100 行、transcript >200 行时截断，防止 overlay 跳动

## 文件

```
src/tui/
├── types.ts         ← TUIRenderer
├── index.ts         ← AppTUI
└── thinking-view.ts ← ThinkingView（展开/折叠）
```

## 依赖

`@earendil-works/pi-tui`（唯一第三方 UI 依赖）
