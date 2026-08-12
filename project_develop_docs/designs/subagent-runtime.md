# Subagent Runtime 设计
> **⚠️ 已归档（plan 36）**：实现（`src/subagent-runtime/`）已移 `project_develop_docs/archive/2026-08-12-dead-code/`。本文档保留作设计参考——**勿按本文档重建 subagent-runtime**（归 kimi 原生 Agent 工具 + module-dev agent）。
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 design（规格见 specs/modules/subagent-runtime.md）

## 设计要点

- **一次性实例**：每次 executeSubagent 创建临时 Agent，执行完即 GC，不保持会话
- **工具过滤**：从全局 ToolRegistry 过滤出 profile.tools 白名单中的工具，subagent 只见自己被授权的能力
- **错误不抛**：无 API Key / 执行异常 → 返回 `error` 字段，由调用方处理
- **并行**：executeSubagents 用 Promise.all 并发执行多个子任务

## 文件

```
src/subagent-runtime/
├── types.ts         ← SubagentResult、SubagentTask
├── index.ts         ← executeSubagent / executeSubagents
└── subagent-runtime.test.ts
```

## 规格

`specs/modules/subagent-runtime.md`（业务场景与接口定义）
