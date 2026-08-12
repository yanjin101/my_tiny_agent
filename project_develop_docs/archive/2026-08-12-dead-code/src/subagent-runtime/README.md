# subagent-runtime

Subagent 运行时——三层结构的执行层。

## 是什么

接收 `ResolvedProfile` + 任务描述，创建一次性 Agent 实例执行任务并返回结果。**subagent 是临时一次性实例：不保持会话、不持久化**。

## 目录

```
src/subagent-runtime/
├── types.ts         ← SubagentResult、SubagentTask
├── index.ts         ← executeSubagent / executeSubagents
└── subagent-runtime.test.ts
```

## 关键 API

- `executeSubagent(profile, task, tools, maxRounds?)` — 执行单个子任务
  - 过滤工具：只保留 profile 白名单中的工具
  - 无 API Key 或执行失败 → 返回 `error` 字段（不抛异常）
- `executeSubagents(profiles, tasks, tools, maxRounds?)` — 并行执行多个（profiles/tasks 长度必须一致）
