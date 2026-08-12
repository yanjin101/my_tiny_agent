# Subagent Runtime
> **⚠️ 已归档（2026-08-12，plan 36）**：实现（`src/subagent-runtime/`）已移 `project_develop_docs/archive/2026-08-12-dead-code/`（仅测试引用死代码）。受控 subagent 执行归 kimi 原生 Agent 工具 + `.agents/agents/module-dev.md`。本文档保留作设计参考。
> 创建日期: 2026-07-27 00:00
> 场景: 定义 Subagent Runtime 模块管理临时 Agent 实例生命周期

接收 ResolvedProfile + 任务，创建临时 Agent 实例执行，返回结果后销毁。

## 开发文档

- Spec: [specs/modules/subagent-runtime.md](specs/modules/subagent-runtime.md)
