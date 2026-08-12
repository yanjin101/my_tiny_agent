---
title: Designs 写作与维护工作流
description: designs/mirror/ 的维护流程 — 项目目录结构 → 架构设计文档
type: workflow
---

# Designs — 镜像维护工作流

## 职责

`designs/mirror/` 是项目架构设计的**结构映射**。每个项目顶层目录对应一份镜像文档，记录架构角色、内部约定和外部关系。

## 当前结构

```
src/                       → mirror/src.md
src/tools/                 → mirror/tools.md
project_develop_docs/      → (文档目录，非源码架构)
```

## 工作流：新增目录/模块时

1. 在 `mirror/` 下创建对应 `{name}.md`
2. 写入：架构角色、内部约定、外部关系、关键文件
3. 更新 `mirror/README.md` 的映射表

## 工作流：目录重构后

1. 删除旧的镜像文档
2. 按新结构创建新文档
3. 更新 `mirror/README.md` 的映射表
4. 更新此文档的「当前结构」表

## 设计原则

- **单一来源**：每个目录只在 mirror 中有一份架构描述
- **不复制代码**：mirror 记录"为什么这么组织"，不记录"代码长什么样"
- **结构同步**：目录结构变更后，mirror 必须在同一 PR 中更新

## 设计文档写作原则（终态优先，无噪音）

设计文档描述**目标终态**（系统最终应该长什么样），不写临时性、过程性信息。实现者可能是不带会话上下文的别的 agent，任何过程残留对他们都是噪音：

**禁止写入设计文档的内容：**
- **过程标记**：`已定案`、`待定`、`MVP 先做 X`、`可随 Y 扩展`——这些是讨论过程，不是设计。设计直接写最终决策本身。
- **实施顺序**：分阶段（Phase 1/2/3）、实施步骤——属于 Plan 文件。
- **演进说明**：`未来加字段不改接口`、`列 roadmap`——设计只描述当前终态；演进是未来的另一个设计。
- **背景讨论**：`为什么改掉 v1 的表述`、决策过程中的争论——属于 research / devlog。

**内容归属：**

| 信息类型 | 放哪 |
|---------|------|
| 系统最终形态、接口、数据结构、约束 | design |
| 实施步骤、阶段划分、验证方式 | plan |
| 调研背景、决策理由、方案对比 | research |
| 踩坑记录、开发过程 | devlogs |

**流程图要求（硬性，2026-08-06 用户要求）**：design 必须含 mermaid 图——① 架构图（组件/分层/数据流）② 流程/时序图（关键交互链路，如状态机转换、介入时序）。doc-flow-diagram check 是"有流程描述必有图"的底线，design 作为实现依据应主动画全，不只被动满足 check。

**合格标准**：把设计文档交给一个没有会话上下文的 agent，TA 只凭 design + spec 就能实现出目标系统，不会因过程残留而困惑或误判范围。

## 设计文档索引

> 按模块索引本目录的设计文档（状态/实现位置以代码事实为准，2026-08-03 整理）。

| 模块 | 设计文档 | 状态 | 实现位置 |
|------|---------|------|---------|
| agent 核心（01 移植） | `agent-core-port.md` | 已完成（2026-08-08） | `src/` |
| OpenHands 消费层（02/03） | `openhands-client.md` | 已完成（2026-08-08 定位修正：适配层薄 + 小脑 call 级 + 工具状态文件化） | `src/openhands-client/` |
| self-discipline 布局保护审批 | `self-discipline.md` | ⚠️ **已归档**（2026-08-12，plan 36——guardrail.ts + approval.ts 零消费方死代码，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`；文档保留设计参考，接线目标 = acp-hook 注入） | `project_develop_docs/archive/2026-08-12-dead-code/` |
| shell-self-discipline 壳侧约束 | `shell-self-discipline.md` | 已完成（2026-08-09 REST 下发 confirmation_policy + security_analyzer；⚠️ **已归档**——ACP 形态不消费壳确认链，对壳 sdk 类型会话有效；代码移 `project_develop_docs/archive/shell-guardrail-2026-08-09/`，文档保留双形态结论） | `project_develop_docs/archive/shell-guardrail-2026-08-09/` |
| acp-hook（ACP 审批 hook） | `acp-hook.md` | 实施中（2026-08-09 定义完成：guardrail 判定 + monkey-patch 指令；端到端注入 agent-server 待后续） | `src/openhands-client/acp-hook.ts` |
| OpenHands 控制面 CLI（04） | `openhands-mcp.md` | 已完成（2026-08-08 首个消费方：注册表分发 + --flag/--json 双输入） | `src/openhands-mcp/` |
| 大脑介入通道 serve（05） | `openhands-serve.md` | 已完成（2026-08-08 第二个消费方：status/events 长轮询/command 注册表） | `src/openhands-serve/` |
| cu_*/e2e_* 工具面（06） | `openhands-tools.md` | 已完成（2026-08-09 第三个消费方：MCP server 形态，cu_* 控制小脑 + e2e_* 观测闭环，不注册） | `src/openhands-tools/` |
| OCR 感知引擎（07） | `ocr.md` | 已完成（2026-08-09 双通道：TS PaddleOCR + Python winrt，独立零依赖不注册） | `src/ocr/` |
| screen 工具服务（08） | `screen-tools.md`（主）+ `screen-mcp.md`（引擎子文档） | 已完成（2026-08-09 消费层 + 自研引擎，vision 复用 src/ocr/，不注册——computer-use 未注册拍板，供子 agent 经 MCP 使用） | `src/screen-tools/` + `src/screen-mcp/` |
| computer-use（屏幕操作引擎） | `computer-use/`（`engine.md` + `openhands-shell.md` + `brain-dashboard.md`） | 当前（进行中，D8 大脑走 ACP 解耦目标架构版，见 plans/） | `built-in-cli/computer-use/` + `src/openhands-client/` |
| 项目规范检查 | `check.md` | 已完成 | `built-in-cli/check/` |
| 可移植 check | `portable-check.md` | 已完成 | `built-in-cli/check/` |
| 规则引擎（配置式） | `rules-engine.md` | 已完成 | `built-in-cli/check/` |
| 树一致性检查 | `tree-consistency.md` | 已完成 | `built-in-cli/check/` |
| Trace 可观测性 | `trace.md` | 已完成 | `built-in-cli/trace/` |
| Window-Facts（Win32 窗口事实源） | `window-facts.md` | 已完成 | `built-in-cli/window-facts/` |
| App 级进程管理（09） | `service-manager.md` | 已完成（2026-08-09 start/stop/status + taskkill 进程树，管 screen-tools 常驻 + agent-server 外部引用） | `built-in-cli/service/` |
| Hooks 系统 | `hooks.md` | 已完成 | `src/hooks/` + `.agents/skills/mypi-hooks/` |
| Overseer 自监督 | `overseer.md` | 已完成 | `.agents/skills/mypi-hooks/overseer/` |
| MCP 客户端 | `mcp-client.md` | 已完成 | `src/tools/builtins/mcp/` |
| nuphus 接入 | `nuphus-mcp.md` | 已完成 | `config.toml [mcp.servers.nuphus]` |
| Agent Profiles | `agent-profiles.md` | 已完成 | `profiles/` |
| 上下文压缩 | `compaction.md` | 已完成 | `src/compaction/` |
| 会话窗口（容器模型） | `session-windows.md` | 已完成 | `src/session.ts` |
| slash 命令 | `slash-commands.md` | 已完成 | `src/tui/` |
| 思考系统 | `thinking-system.md` | 已完成 | `src/tui/thinking-view.ts` |
| TUI | `tui.md` | 已完成 | `src/tui/` |
| 工具系统 | `tools.md` | 已完成 | `src/tools/` |
| FetchURL 工具 | `fetch-url-tool.md` | 已完成 | `src/tools/` |
| helpers | `helpers.md` | 已完成 | `src/helpers/` |
| 子 agent 运行时 | `subagent-runtime.md` | ⚠️ **已归档**（2026-08-12，plan 36——仅测试引用死代码，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`；受控 subagent 执行归 kimi 原生 Agent 工具 + module-dev agent） | `project_develop_docs/archive/2026-08-12-dead-code/` |
| CLI Harness 标准 | `cli-harness.md` | 已完成 | `src/cli-harness/` |
| skill 层 | `skill-layer.md` | 已完成 | `.agents/skills/` |
| 代码审查 skill | `code-review-skill.md` | 已完成 | `.agents/skills/code-review/` |
| 归档（被取代/历史） | `archive/` | — | 见各归档文件头部说明 |

**归档准则**（`archive/`）：被新设计取代、或与当前代码事实不符的设计移入归档；归档文件保留原头部（创建日期/场景），在文件内标注被什么取代。
