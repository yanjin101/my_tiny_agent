# Agent Factory 规格
> 创建日期: 2026-07-27 00:00
> 场景: 编写 Agent Factory 模块规格说明

## 业务场景

`ResolvedProfile` 是静态元数据（这个角色需要什么能力）。工厂层将其转化为当前运行环境可执行的 `SubagentSpec`（在 kimi-code 上应该用哪个 subagent_type、prompt 怎么组装）。

**这是三层结构的第二层（适配层）：将业务角色适配到运行环境的子 agent 实例化规格。**

## 约束

- **不绑定实例化方式** — 工厂只产出 spec，不执行也不决定临时/持久
- **映射表可换** — Capability → subagent_type 的映射基于当前环境（kimi-code），环境变了映射表换
- **prompt 只含角色约束和任务** — 不含实例化方式的描述

## 接口

```typescript
// 单个子 agent 规格
createSubagent(profile: ResolvedProfile, task: string): SubagentSpec

// 批量（等长数组，用于多 agent 并行）
createSubagents(profiles: ResolvedProfile[], tasks: string[]): SubagentSpec[]
```

## 核心类型

```typescript
interface SubagentSpec {
  name: string;              // 诊断用
  profileName: string;       // 来源角色
  subagentType: "explore" | "coder" | "plan";  // 当前环境的 agent 类型
  taskPrompt: string;        // systemPrompt + 任务
  tools: string[];           // 工具白名单（供消费方校验）
}
```

## 映射表

| Capability | subagent_type | 原因 |
|-----------|--------------|------|
| read-only | explore | explore 纯只读，匹配 |
| read-write | coder | coder 全权限，靠 roleAdditional 约束只改文档 |
| execute | explore | explore 有 Bash 无 Write/Edit，匹配 |
| full | coder | coder 全权限，匹配 |

映射表记录在 `factory.ts` 中，换环境时替换此表即可。

## 成功标准

1. `createSubagent(researcher, task)` 产出 subagentType=coder
2. `createSubagent(verifier, task)` 产出 subagentType=explore
3. taskPrompt 包含 roleAdditional + 任务描述，不含实例化决策
4. 批量接口 profiles/tasks 长度不匹配时抛错
5. 测试覆盖 4 种 capability 映射 + 批量 + 参数校验
