# Postmortem: 上下文百分比计数
> 场景: 复盘上下文百分比计数功能的实施过程

> 时间：2026-07-23
> 工作流：vibe-implement
> 实施人：implementer

## 做了什么

在 TUI 输入栏右侧实时显示上下文使用百分比，参考 kimi-code 的 Footer 实现。

### 变更范围

- **`src/types.ts`** — AgentEvent 新增 `context_usage` 事件类型
- **`src/agent.ts`** — 新增 `estimateTokenCount()` 估算函数、`emitContextUsage()` 方法，在初始化/用户输入/tool call 轮次后 emit
- **`src/tui/index.ts`** — 新增 `contextStatus` Text 组件（bottom-right overlay）、`onContextUsage()` 方法
- **`src/index.ts`** — 订阅 `context_usage` 事件
- **`project_develop_docs/designs/memory-architecture.md`** — 更新状态标记

## 自检结果

| 检查项 | 结果 |
|--------|------|
| AGENTS.md 更新 | ❌ 此次补 |
| README 更新 | ❌ 未涉及 |
| spec/design 一致 | ✅ memory-architecture.md 已标记 |
| 测试覆盖 | ✅ 新功能通过现有测试套件 |
| package.json 依赖 | ✅ 无新增依赖 |

## 发现的问题

1. pi-tui 的 `Text` 构造器签名是 `(text, paddingX, paddingY, customBgFn?)`，不支持 `width` 选项，踩了个类型错误
2. token 估算用的是简单字符计数 `/ 4`，精确度有限，但用于百分比展示足够

## 改进措施

1. TUI 组件实例化前先查构造器签名，不凭经验猜
2. 未来可从 LLM 响应的 `usage` 字段取精确 token 数替换估算值
