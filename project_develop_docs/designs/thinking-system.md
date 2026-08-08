# Thinking 系统设计
> 创建日期: 2026-07-23 00:00
> 场景: 设计 Thinking 系统推理过程显示与交互

## 概述

Thinking 系统管理 AI 模型的推理过程在终端中的显示与用户交互。核心设计目标是：

1. **流式实时显示** — 模型生成推理时，转圈动画 + 动态展示最新内容
2. **思维链路保留** — 多轮工具调用间，每轮的 thinking 内容不丢失
3. **折叠/展开交互** — 用户可用 Ctrl+O 切换查看完整推理或概要
4. **输入框固定** — 输入栏不受消息内容高度变化影响

## 架构

```
src/tui/
├── index.ts           ← AppTUI：编排 TUI 事件、ThinkingView 生命周期管理
└── thinking-view.ts   ← ThinkingView：pi-tui Component，负责渲染
```

ThinkingView 是 pi-tui 的 `Component`，始终存在于 `messages` Container 中（不做 addChild/removeChild），通过内部状态切换渲染内容。

## 状态机

```
           ┌─────────────────────────────────────┐
           │         deactivate()                 │
           │  (constructor / onEnd 后不调用)       │
           │        active=false                  │
           │        render → [] (0高度)           │
           └──────────┬──────────────────────────┘
                      │ onUserInput + onTurnStart (首轮)
                      │ resetThinkingOnNextTurn=true
                      ▼
           ┌─────────────────────────────────────┐
           │         reset()                      │
           │   active=true, live=true             │
           │   collapsed=true, lines=[]           │
           │   启动 spinner                       │
           └──────────┬──────────────────────────┘
                      │ appendToken()
                      ▼
  ┌──────────────────────────────────────────────┐
  │   live=true, collapsed=true                   │
  │   render: spinner + last 4 lines             │
  │   ⠋ thinking...                               │
  │   推理内容最后 4 行                            │
  └──────┬───────────────────────────────────────┘
         │                                       │
         │ finalize() (answer/tool)              │ Ctrl+O toggle()
         ▼                                       ▼
  ┌──────────────────────┐         ┌───────────────────────┐
  │ collapsed=true       │         │ collapsed=false        │
  │ render: first 4 lines│  ◄────► │ render: all lines      │
  │ + 剩余行数提示       │ toggle  │ 完整思维链路           │
  └──────────────────────┘         └───────────────────────┘
```

## 多轮工具调用的 thinking 累积

关键设计：**同一次用户输入内的多轮 LLM 调用，thinking 内容累积到同一个 ThinkingView**。

### 事件流示例

```
用户输入: "今天天气怎么样"
  │
  ├─ onUserInput() → resetThinkingOnNextTurn = true
  │
  ├─ onTurnStart() (round 1)
  │   └─ resetThinkingOnNextTurn==true → thinkingView.reset()
  │      resetThinkingOnNextTurn = false
  │
  ├─ onThinking("我先搜索天气信息...")
  │   └─ thinkingView.appendToken() → lines = ["我先搜索天气信息..."]
  │
  ├─ onToolStart("search") → thinkingView.finalize() (collapsed)
  │   lines 保留: ["我先搜索天气信息..."]
  │
  ├─ onToolEnd(...)
  │
  ├─ onTurnStart() (round 2)
  │   └─ resetThinkingOnNextTurn==false → ❌ 不清空
  │
  ├─ onThinking("根据搜索结果，今天中山...")
  │   └─ thinkingView.appendToken() → lines = ["我先搜索天气信息...",
  │                                             "根据搜索结果，今天中山..."]
  │      （appendToken 检测 live=false → 自动重启 spinner）
  │
  ├─ onAnswer("今天中山天气...") → thinkingView.finalize()
  │
  └─ onEnd() → thinking 保持 finalized+collapsed
     用户按 Ctrl+O 可展开查看完整推理！ 👈
```

### 关键实现

```typescript
// AppTUI 中
private resetThinkingOnNextTurn = false;

onUserInput(input) {
    this.resetThinkingOnNextTurn = true;   // 标记新用户输入
}

onTurnStart() {
    if (this.resetThinkingOnNextTurn) {
        this.thinkingView.reset();         // 首轮清空旧 thinking
        this.resetThinkingOnNextTurn = false;
    }
    // 后续轮次不清空 → thinking 累积
}

onThinking(token) {
    this.thinkingView.appendToken(token);   // appendToken 自动重启 spinner
}
```

### ThinkingView.appendToken 的自恢复逻辑

```typescript
appendToken(token) {
    // ... 追加 lines ...
    if (!this.live) {
        this.live = true;
        this.startSpinner();  // 非流式状态 → 自动重启转圈
    }
}
```

这使得多轮 tool call 之间的 thinking 切换自动恢复 spinner，无需外部干预。

## 折叠/展开交互

| 操作 | 效果 |
|------|------|
| Ctrl+O（`\x0f`） | `thinkingView.toggle()` → 切换 collapsed 状态 |
| 流式默认 | collapsed=true，显示 spinner + 最新 4 行 |
| 输出完成 | collapsed=true，显示前 4 行 + `...(已折叠 N 行, Ctrl+O 展开)` |
| 展开时 | 显示全部 lines（多轮 thinking 累积的所有内容） |

## 输入框固定

输入框通过 pi-tui 的 `showOverlay()` 固定在终端底部，不参与消息区域的内容流式排列：

```typescript
this.tui.showOverlay(this.inputField, {
    anchor: "bottom-left",
    row: "100%",
});
```

消息内容高度变化不影响输入框位置。

## 相关常量

| 常量 | 值 | 用途 |
|------|----|------|
| SPINNER_FRAMES | `[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]` | 转圈动画帧 |
| SPINNER_INTERVAL_MS | 100 | 转圈帧切换间隔 |
| PREVIEW_LINES | 4 | 折叠时显示的内容行数 |

## 与 pi-agent 的差异

| 方面 | pi-agent | mypi |
|------|----------|------|
| 多轮 tool call thinking | 每轮独立 AssistantMessage + 独立组件 | 累积到同一 ThinkingView |
| 状态管理 | LLM context 自动携带历史 thinking | ThinkingView.lines 手动累积 |
| thinking 与 answer 的关系 | AssistantMessage.content 中的并列条目 | 分属 ThinkingView + answerText 两个组件 |
