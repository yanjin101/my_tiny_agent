---
name: agent-profiles
description: mypi Agent Profile 路由 — 角色选择（researcher/spec-writer/designer/implementer/verifier）和 Capability 模式。当启动子 agent、选择角色、处理跨角色任务时使用。
type: prompt
whenToUse: 启动子 agent、选择业务角色、决定 Capability 权限、处理跨角色复杂任务时。
---

用户要求启动子 agent 或选择开发角色。

---

# Agent Profile 路由

按**业务职责**选择角色，capability 是保障不是定义。

## 角色选择

| 角色 | Capability | 业务职责 |
|------|-----------|---------|
| `researcher` | read-write | 技术调研、源码阅读、竞品分析 |
| `spec-writer` | read-write | 编写和维护功能规范文档 |
| `designer` | read-write | 架构设计、设计决策记录 |
| `implementer` | full | 代码实现、更新文档、运行测试 |
| `verifier` | execute | 运行测试、回归检查 |

## Capability 模式（4 种）

| 模式 | 工具集 | 适用 |
|------|--------|------|
| `read-only` | Read, Grep, Glob, WebSearch, FetchURL, TaskList, TodoList | 纯信息搜集 |
| `read-write` | + Write, Edit, Bash | 写文档不改代码 |
| `execute` | + Bash（无 Write/Edit） | 跑测试不改代码 |
| `full` | + Write, Edit, Bash, Agent, AgentSwarm | 全权限 |

## 跨角色任务按工作流选择

| 场景 | 工作流 |
|------|--------|
| 直接实现 | `vibe-implement`（implementer 单角色） |
| 新功能需调研 | `vibe-spec-driven`（researcher → spec-writer → implementer → verifier） |
| 架构变更需设计 | `vibe-design-first`（researcher → designer → implementer → verifier） |
| 紧急修 bug | `vibe-quick-fix`（implementer → verifier） |

详见 `project_develop_docs/dev-workflows/`。

## 规则

- 每个角色的 `roleAdditional` 包含行为约束和完成自检清单，启动时必须注入
- Capability 是保障不是定义——verifier 没有 Write 是因为验证业务不需要写
- 跨角色任务拆成多个子任务，依次用不同角色
- 所有角色继承 `base.yaml` 的核心原则

## 完整文档

详见 `src/profiles/README.md`
