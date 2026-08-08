---
title: project_develop_docs 目录总控
description: 项目文档各子目录的职责、写入时机、内容规范
type: index
---

# project_develop_docs — 项目文档目录

## 职责

`project_develop_docs/` 是 mypi 的项目文档根目录，所有项目级别的文档（非代码、非用户数据）都放在这里。

**不负责：**
- 项目源代码 → `src/`
- 用户学习记录 → `user_data/`（历史参考：旧项目目录，参考源 = MYPI_REF）
- 项目使用方法 → 根目录 `README.md`

## 迁移标注（2026-08-08）

本文档资产自旧 mypi 项目迁移（仅知识资产，代码不迁）。**历史文档（plans / designs / archive / devlogs / research / 旧 audits）中的代码路径指向旧实现**（如 `openhand_service/`、`mcp_service/`、`infra/`、`built-in-cli/trace/` 等未迁移目录）——这些是对旧实现的决策记录，作为**历史参考**保留，不逐条追改；需要对照时按参考源定位（环境变量 `MYPI_REF`）。新项目的活跃规范以 `specs/project/`（check.config.json + terminology.md）与 AGENTS.md 为准。

## 文档结构总览

| 目录/文件 | 职责 | 规范文件 |
|-----------|------|----------|
| 本 README | 总控入口 | 本文档 |
| `复利工程方法论.md` | 开发哲学（9 条原则） | 独立文件 |
| `模块开发规范.md` | 模块开发完整流程 | 独立文件 |
| `维护流程/` | 文档质量检查 + 定期整理 | [README](维护流程/) |
| `specs/` | 项目规格与定义（WHAT & WHY） | [README](specs/README.md) |
| `designs/` | 项目设计文档（HOW） | [README](designs/README.md) |
| `plans/` | 项目改进计划（TASK BREAKDOWN） | [README](plans/README.md) |
| `research/` | 技术调研与分析（外部项目） | 独立文件 |
| `audits/` | 代码审查与质量审计 | [README](audits/README.md) |
| `devlogs/` | 开发踩坑记录 | [README](devlogs/README.md) |
| `dev-workflows/` | Profile 编排工作流（vibe 模式） | [README](../dev-workflows/README.md) |
| `templates/` | 可复用文档模板 | 独立文件 |

## 快速参考：我刚做了 X，该更新什么？

| 你做了什么 | 必须更新 | 可能更新 |
|-----------|----------|----------|
| 定义模块定位 | `specs/{module}.md` | — |
| 设计模块流程 | `designs/{module}.md` | — |
| 拆好改进步骤 | `plans/{name}.md` | — |
| 实现了功能 | 相关 specs/designs/plans 标记完成 | 项目根 `README.md` |
| 新增/移动了目录 | 本 README + `AGENTS.md` 项目结构节 | — |
| 做了代码审查 | `audits/{date}-{topic}.md` | — |
| 踩到开发坑了 | `devlogs/{topic}.md` | 相关 design（坑揭示设计缺陷则更新） |
| 废弃了一个模块 | spec 标记废弃；design 清理 | plan 归档或删除 |

**核心原则：模块/功能变了 → 文档跟着变。改了不更新文档 = 欠债。**

## 什么时候写什么

```
想法产生
    │
    ▼
模块解决什么问题？ ──没想清楚──▶ 先讨论，别写文档
    │ 想清楚了
    ▼
┌─────────────┐
│  specs/     │  写 WHAT & WHY
└──────┬──────┘
       │ 确认
       ▼
┌─────────────┐
│  designs/   │  写 HOW
└──────┬──────┘
       │ 确认
       ▼
┌─────────────┐
│  plans/     │  写 TASK BREAKDOWN
└──────┬──────┘
       │ 确认
       ▼
   改代码实现
       │
       ├── 实测出问题？──▶ ┌─────────────┐
       │                   │  devlogs/   │  写踩坑记录
       │                   └──────┬──────┘
       │                          │ 值得升级？
       │                          ├─ 是 → 走升级流程
       │                          └─ 否 → 保留
       ▼
   标记完成
```

## README 维护规则

`project_develop_docs/` 下的每个子目录都应该有一个 `README.md` 作为入口。
每次新增、移动或删除子目录时，必须同步更新本 README 以及 `AGENTS.md` 的项目结构节。

## 文档通用规范

`project_develop_docs/` 下所有规格/设计/计划/审计/调研/踩坑类文档（不包含各目录的 `README.md` 和 `templates/` 内的模板），必须在顶部包含时间和场景信息：

```markdown
> 创建日期: 2026-07-31 14:30
> 场景: {为什么写这篇文档、基于什么决策}
```

格式为 `YYYY-MM-DD HH:MM`（24 小时制），时间精确到分钟。如果精确时间不可考，用 `00:00` 占位。
文件名中已包含日期的文档（如 `research/2026-07-31-xxx.md` 或 `audits/2026-07-31-postmortem-xxx.md`）可以省略 `> 创建日期` 行（文件名本身就是日期），但 `> 场景` 仍是必填。

时序约束：spec 的创建时间应早于或等于 design，design 早于或等于 plan，plan 早于或等于代码模块的创建时间（`src/{module}/README.md` 的 `> 创建日期`）。`npm run check` 会自动校验这个顺序。
