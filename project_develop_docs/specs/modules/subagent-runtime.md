# Subagent Runtime 规格
> **⚠️ 已归档（plan 36）**：实现（`src/subagent-runtime/`）已移 `project_develop_docs/archive/2026-08-12-dead-code/`（仅测试引用死代码）。受控 subagent 执行归 kimi 原生 Agent 工具 + `.agents/agents/module-dev.md`。本文档保留作设计参考——**勿按本文档重建 subagent-runtime**。
> 创建日期: 2026-07-27 00:00
> 场景: 编写 Subagent Runtime 模块规格说明

## 业务场景

前两层（metadata + factory 产出了 `SubagentSpec`，第三层负责真正的执行：拿 spec → 创建 Agent 实例 → 执行任务 → 返回结果 → 销毁。

**这是三层结构的第三层（执行层）：subagent 的生命周期管理。**

关键语义：subagent 默认是**临时一次性实例**。创建、执行、返回、销毁，不保持会话。
消费方（当前是 AI Agent 调用 kimi-code 的 Agent tool，未来是 mypi 自己的 Agent 运行时）
按 spec 决定实例化方式。

## 约束

- **不依赖 kimi-code** — 本层只使用 mypi 自有的 Agent 类（`src/agent.ts`）和 ToolRegistry
- **工具过滤** — 只能使用 spec.tools 白名单中的工具，物理上不能越界
- **无状态** — 执行完不保留 session，不持久化
- **超时保护** — 子 agent 执行有最大轮次限制

## 接口

```typescript
// 执行一个子 agent 任务
executeSubagent(spec: SubagentSpec): Promise<SubagentResult>

// 执行多个子 agent（并行）
executeSubagents(specs: SubagentSpec[]): Promise<SubagentResult[]>
```

## 核心类型

```typescript
interface SubagentResult {
  profileName: string;
  output: string;          // 最终回复
  toolCalls: number;       // 调用了多少次工具
  rounds: number;          // 执行了多少轮
  error?: string;          // 如果失败
}
```

## 执行流程

```
SubagentSpec { taskPrompt, tools, subagentType }
    │
1. 根据 tools 过滤 ToolRegistry
    │  （不在此白名单的工具即使注册了也不能被调用）
    │
2. 创建 Agent 实例
    │  new Agent({ systemPrompt: spec.taskPrompt, maxRounds }, filteredTools)
    │
3. 从 taskPrompt 中提取"当前任务"部分作为用户输入
    │  agent.run(task)
    │
4. 收集结果
    │  { profileName, output, toolCalls, rounds }
    │
5. 返回 → Agent 实例可被 GC 回收
```

过滤工具的方式：`ToolRegistry` 内部维护一个 `enabledTools` 集合，
不在 spec.tools 中的工具不会被 LLM 看到也无法执行。

## 与现有 Agent 类的关系

`src/agent.ts` 的 `Agent` 类已经支持：
- 自定义 system prompt
- 自定义工具集（通过 ToolRegistry）
- 事件订阅
- 最大轮次控制

本层是薄封装：将 Agent 类适配为 subagent 的一键调用。

当前消费方是 AI Agent（我读取 spec 后调 kimi-code 的 Agent tool），
本层实现后消费方切换为 mypi 自己的运行时。

## 成功标准

1. executeSubagent 接收 spec 后返回 SubagentResult
2. 工具白名单正确过滤（spec.tools 之外的工具不可用）
3. 超时保护生效（超过 maxRounds 强制结束）
4. 错误场景有明确的错误信息
5. 测试覆盖：正常执行、工具过滤、超时、错误处理
