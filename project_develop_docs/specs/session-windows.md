# Session 容器模型规格（fork = 深拷贝完整容器）

> 创建日期: 2026-08-02 22:10
> 场景: 与用户讨论 session 多窗口后的方向修正——废弃"1 agent : N session 多窗口"方案，回到容器模型：每个 agent 是自包含的会话容器（engram + wire + meta 一体），开新窗口 = fork 深拷贝完整容器，两窗口零共享。

## 业务场景

产品目标（PRODUCT_GOAL.md 要求 2 的 Session 管理）：

> 用户 A 开了窗口 1：让 Agent 查天气记待办；用户 A 开了窗口 2：让 Agent 写周报记待办。这两个窗口应该是**独立的 session**，用户 A 可以随时接着窗口 1/2 继续聊，彼此不会影响。

**交互模型（用户期望）**：
- `mypi` 启动 → 自动恢复最近活跃的会话容器（engram + wire 一体，上次现场）
- 开新窗口 → **fork 深拷贝**：复制当前容器为独立新容器（engram 快照 + wire 快照 + 新 agentId），从此零共享
- 恢复历史 → `/resume` 选历史容器（slash 机制，Roadmap）

**与旧方案的差异**：废弃"同一 agent 下多个 session 窗口"（sessions/ 目录 + session list/new/switch）——窗口即容器，不并列在同一身份下。

## 核心定义

**容器 = agent**（自包含会话现场）：

```
~/.mypi/agents/{agentId}/          ← 一个容器 = 一个窗口 = 一个 agent
├── meta.json       ← 身份（workspacePath、updatedAt、isPrimary、parentAgentId）
├── engram.md       ← 经历概况（身份记忆，容器级）
└── wire.jsonl      ← 全量对话历史（流水线记忆，容器级）
```

- **1 agent : 1 wire**（wire 直接放 agent 目录，回到旧布局——无需 sessions/ 子目录）
- **身份 = 容器**：engram + wire + meta 一体，恢复时一起加载
- **fork 深拷贝**：新容器 = 父容器完整快照（engram 复制 + wire 复制 + 新 agentId + parentAgentId 标记），子代完全独立（不活引用，后续各自演进互不影响）

## 接口

| 接口 | 说明 |
|------|------|
| `memory fork`（增强） | 复制父容器为完整快照：新 agentId + 复制 engram.md + 复制 wire.jsonl + parentAgentId 标记 |
| `memory list` | 列举全部容器（agentId + workspace + updatedAt + isPrimary + parent） |
| `memory switch <agentId>` | 切换恢复目标（touch，下次启动恢复它） |
| `/fork session`（slash，Roadmap） | 会话内开新窗口（触发 fork 深拷贝）——slash 机制落地后提供 |
| `/resume`（slash，Roadmap） | 会话内恢复历史容器——slash 机制落地后提供 |
| 启动提示（Roadmap） | `mypi` 启动打印"已自动恢复 agent X（上次活跃）" |

## 隔离语义

fork 深拷贝后，两个容器**零共享**：

| 资源 | 父容器 | fork 子容器 |
|------|--------|------------|
| `meta.json` | 原身份 | 新 agentId + parentAgentId 标记 |
| `engram.md` | 原概况 | 快照拷贝（`inheritedEngramSource` 标记），独立演进 |
| `wire.jsonl` | 原历史 | 快照拷贝（fork 时刻的全部历史），独立演进 |

- 子容器继承的 engram/wire 是**冻结快照**：父容器后续更新不影响子代，子代后续更新不影响父代
- `parentAgentId` 仅作血缘标记（审计），不活引用

## 约束

- wire 唯一事实源不变（恢复靠重放，无 sqlite）
- 零第三方依赖；CLI 遵守 CLI Harness 标准
- 恢复目标 = 最近活跃容器（updatedAt 最新），`isPrimary` 兜底
- 废弃 sessions/ 多窗口目录（不留残余）

## 成功标准

1. `memory fork` 后新容器 = 完整快照（engram + wire 都复制），带 fork 时全部历史
2. 父容器与子容器互不影响：父继续写不进子，子继续写不进父
3. `mypi` 启动自动恢复最近活跃容器（现状保留）
4. 无 sessions/ 目录残留（废弃多窗口后目录结构干净）
