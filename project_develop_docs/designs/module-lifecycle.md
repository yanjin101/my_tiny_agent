# Design: 模块生命周期确认（Scope = identity + lifetime of owned state）

> 创建日期: 2026-08-06 18:30
> 场景: 2026-08-06 目录重构（openhand_service / infra / mcp_service 抽离）后，按 kimi agent-core-v2 `service-design.md` 第一性原理（`~/agent/kimi-code/packages/agent-core-v2/docs/service-design.md`）系统确认各业务模块与组件模块的生命周期归属——**Scope = 拥有状态的 identity + lifetime**。本文档是重构后的生命周期总纲，各模块明细仍以各自 README 为准。
> 迁移标注（2026-08-08）：Scope 原语（§0 四层 + 自检句 + 反模式）为通用方法论，已提炼进项目级 AGENTS.md「模块生命周期 Scope 分类」节；本文档 §1 起各模块位置列引用旧 mypi 实现（openhand_service/infra/mcp_service 等未迁移目录）——保留为历史参考（参考源 = MYPI_REF），新项目模块按原语重新判定归属。

## 0. 原语（service-design.md §2 核心）

> **First principle: Scope = the identity + lifetime of the owned state.**

四层 scope 决策（按状态身份）：

| Scope | 状态身份（keyed by） | 生命周期 |
|-------|---------------------|---------|
| `App` | 无（全局单例） | 进程 |
| `Workspace` | workspaceId | 工作区（进程内不关闭） |
| `Session` | sessionId | 一次会话 |
| `Agent` | agentId | 一个 agent |

**自检句**：*"当此 scope 被销毁时，这份状态应该随之消失吗？"*
- 是 → scope 正确
- 必须存活于 scope 之外 → scope 太短，上移一层
- 本应每单元一份却被共享 → scope 太长，下移一层

**核心反模式**：在 `App` scope 的 Service 里用 `Map<sessionId, …>` 存 per-session 状态 = 泄漏（无人清理 + 丢失类型安全）。

**Multi-Scope 拆分**：一个域同时在多个 lifetime 拥有状态 → 按 lifetime 边界拆成 "全局 registry（App）/ factory" + "per-instance"。

**依赖方向（§5）**：依赖方向 = "需要知道"的方向；**基础层不得依赖上层**（reuse 反转 = 环）。

## 1. 模块生命周期总览（重构后，2026-08-06）

| 模块 | 位置 | 拥有状态 | 状态身份 | Scope 判定 | lifetime |
|------|------|---------|---------|-----------|---------|
| **service**（进程管理器） | `infra/service-manager.mts` | pid 文件 `service.pid.json`（进程注册表） | 无（全局唯一，keyed by 服务名） | **App**（全局 registry） | 进程——`service start` 建、`service stop` 清；同一时刻仅一个实例（`ERR_SERVICE_RUNNING` 防重入） |
| **check-stall CLI**（停滞检测） | `mcp_service/mcp_tools/computer-use/script/computer-use.js` | 无状态（每次调用查壳快照 execution_status/idle_seconds） | 无 | 无（无常驻进程） | 调用即用（CLI 语义）——A1：watchdog 已删 |
| **agent-server**（壳） | 外部 openhands-sdk | 会话持久化（conversations/） | sessionId（被管会话） | **App 常驻**（跨会话复用）；内部按 Session 管理被管会话 | 进程（App）——被管会话按需 create/close |
| **brain-control MCP** | `openhand_service/tools/brain-control.ts` | per-target `client`/`transport`/`stateDir`（`brain-control-<name>`） | target 名（cerebellum/brain） | **App 常驻**（http 长驻，service 管理）；**内部每个 target = 独立 Session**（独立 client + state dir，坑 50 防污染） | 进程（App）；target 会话按需 create/cleanup |
| **screen-tools MCP** | `openhand_service/tools/http-entry-screen.ts` + `tools/` | 截图缓存 `Map`（ScreenshotCache）+ OCR 服务子进程 | 无（进程内单例） | **App 常驻**（http 长驻，service 管理） | 进程——与 service 同生共死；截图缓存有界（maxEntries LRU，防无限增长） |
| **OpenHandsClient**（消费层） | `openhand_service/commands.ts` | `StateStore`（engine.state）+ `FactLog`（facts.jsonl）+ `EventBus` | **Session**（state dir 由调用方注入，文件名固定 engine.state） | **Session**——状态身份 = 一个被管会话 | 一次 run→finish/cleanup；`cleanup()` 清 state dir |
| **computer-use goal_runtime** | `mcp_service/mcp_tools/computer-use/computer_use_goal_runtime/goal_memory/` | goal 状态：workflow.md / pitfalls.md / audits/ | **大脑 agent 身份**（一个 goal = 大脑 agent 的一次任务生命周期；`goal_memory/<goal主题>/` 目录名 = 该 agent 的状态分区） | **Agent**——goal 的生命周期就是大脑这个 agent 的生命周期（keyed by 大脑 agent 身份，不是自造层） | 大脑 agent 的一次任务生命周期（创建→活跃→封存→遗忘，见 goal_runtime/agent.md） |
| **screen-mcp 引擎** | `mcp_service/mcp_tools/screen-mcp/` | Paddle OCR 模型（内存）+ win-ocr 子进程 + 截图缓存 | 无（进程内单例） | **App**（独立进程，被 screen-tools MCP spawn，非 service 管理——见 §3 边界） | 进程 |

## 2. Scope 判定依据（对照原语决策树）

### 2.1 service（App）—— 为什么不是别的层

- **Q1 有可变状态吗？** 有（pid 注册表）
- **Q2 状态身份？** 全局唯一（服务名 → pid），无 per-session/workspace/agent 维度 → **App**
- **反模式自检**：没有 `Map<sessionId,…>`——pid 文件是全局注册表，天然 App ✓
- **lifetime 自检**：`service stop` 时 pid 文件删除 = 状态随 App 消亡 ✓

### 2.2 OpenHandsClient（Session）—— 核心判定

- **Q1 有可变状态吗？** 有（StateStore + FactLog + EventBus）
- **Q2 状态身份？** 一个被管会话（state dir 由构造方注入，文件名 `engine.state`；brain-control 按 target 隔离 `brain-control-<name>`）
- **反模式对照**：brain-control 若把两个 target 的 state 塞进一个共享 `Map` → 泄漏 + 串状态；**实际已按 target 拆独立 client/stateDir**（坑 50 修复）——这正是 Multi-Scope 拆分的正确形态 ✓
- **lifetime 自检**：`cleanup()` 删除会话状态；会话结束状态应消失 ✓
- **Multi-Scope 视角**：`createOpenHandsClient` = App 级 factory（每次构造独立 Session 实例），OpenHandsClient = Session 实例——标准的 "factory + instance" 拆分 ✓

### 2.3 screen-tools MCP / brain-control MCP（App 常驻）+ check-stall CLI（无常驻）

三者都是**跨会话复用**的组件：
- check-stall CLI：判停滞**无状态**——不持有 lastToolTime（每次调用查壳快照 execution_status/idle_seconds，返回原始值），判断权在调用方（主 agent cron fire 后按业务阈值判定）
- screen-tools MCP：截图缓存是进程内 LRU，不 keyed by 会话（跨会话共享缓存本身无害且有益——同一窗口内容指纹相同）
- brain-control MCP：**App 外壳 + 内部 Session 内核**——MCP server 本体 App 常驻，内部按 target 维护独立 Session client（§2.2）

> **判定关键**：这些组件"持有的状态"若不随进程消亡（如 pid 文件、缓存、模型），或需要跨会话复用（避免每会话重复 spawn/加载），就应上移到 App——这正是 kimi 原语 §2 的 "跨会话复用 → 最长可用 scope"。

### 2.4 goal_runtime（Agent 级）—— goal 的生命周期 = 大脑 agent 的生命周期

kimi 的 Scope 模型（App/Workspace/Session/Agent）中，`Agent` 的语义 = "一个 agent 的身份与生命周期"。computer-use 的 goal_runtime 状态（`goal_memory/<goal主题>/`）**正是大脑这个 agent 的持久状态**——一个 goal = 大脑 agent 的一次任务生命周期：
- **Agent 级（keyed by 大脑 agent 身份）**：一个 goal 关联的目标/验收标准/坑记录/workflow = 大脑 agent 在该任务中的全部状态，lifetime = 大脑 agent 从 start 到复盘封存
- **无状态大脑机制**（2026-08-05）：大脑（壳内会话）只加载本 goal 的 `goal_memory/<goal>/`，不读全局坑库——**状态按大脑 agent 分区，正是避免"App 级 Map 存所有 agent 状态"的泄漏反模式** ✓（对应原语 §3：App 级 registry + per-agent instance）
- **全局 registry**：坑库历史全量（`archive/pitfalls-1-50`）= App 级归档（只读，不参与运行时）；活跃坑 = 大脑 agent 自己的 pitfalls.md

> **对照原语**：goal_runtime = kimi `Agent` scope 的直接对应——`IAgentWireRecordService`（Agent，此 agent 的记录流）之于 kimi，恰如 `goal_memory/<goal>/`（大脑 agent 的状态分区）之于 computer-use。

## 3. 依赖方向（对照原语 §5）

### 3.1 依赖图

```
┌─────────────────────────────────────────────────────────┐
│ Layer 5 (Edge/入口)                                       │
│   script/computer-use.js (CLI)  ──┐                      │
│   package.json scripts            │                      │
└───────────────────────────────────┼──────────────────────┘
                                     ▼
┌─────────────────────────────────────────────────────────┐
│ Layer 4 (Orchestrators)                                  │
│   infra/service-manager.mts  ──spawn──▶ agent-server     │
│        │                           screen-tools MCP      │
│        └──spawn──▶ brain-control MCP                     │
└───────────────────────────────────┬──────────────────────┘
                                     │ (http 长驻，无 import 依赖)
                                     ▼
┌─────────────────────────────────────────────────────────┐
│ Layer 2-3 (Data/Capability)                              │
│   openhand_service/  (消费层：Session 级状态)             │
│     └── spawn ──▶ mcp_service/mcp_tools/screen-mcp/      │
│                        (resolveNuphusBin → 引擎进程)      │
└─────────────────────────────────────────────────────────┘
```

### 3.2 关键依赖方向检查（反模式排查）

| 依赖 | 方向 | 是否符合"需要知道" | 反模式风险 |
|------|------|-------------------|-----------|
| `openhand_service/tools/screen-bridge.ts` → `mcp_service/mcp_tools/screen-mcp/`（spawn 引擎） | 消费层 → 引擎 | ✓（运行时解析 `SCREEN_MCP_BIN` → 项目内引擎路径） | **轻微**：消费层硬编码引擎路径。可接受（引擎在仓库内，`resolveScreenMcpBin` 有 env 覆盖）；若未来引擎独立分发，改 env 注入即可 |
| `script/computer-use.js` → `infra/service-manager.mts` | CLI → 进程管理 | ✓（CLI service 命令调用 App 级进程管理） | 无 |
| `openhand_service/tools/brain-control.ts` → `openhand_service/`（自身） | 内部 | ✓ | 无 |
| `openhand_service` 内部模块 | 全部相对 import | ✓（同层） | 无 |
| **基础层反向依赖** | openhand_service **不** import infra/mcp_service（除 nuphus 运行时 spawn） | ✓ | **符合红线的关键**：消费层不被上层反向依赖 |

> **红线确认（原语 §5）**：`openhand_service`（消费层，较基础）**不得** import `infra`/`mcp_service` 的业务代码——只通过运行时 spawn/env 间接使用，保持依赖方向单向。`infra/brain-watchdog.mts` 已删除（A1：watchdog 独立进程退役），不再存在 infra → openhand_service 的消费依赖。

## 4. 生命周期边界清单（各模块起止）

| 模块 | 创建 | 销毁 | 唯一停止路径 |
|------|------|------|-------------|
| service（App） | `computer-use.js service start` | `service stop`（pid 文件 + taskkill /T + 孤儿兜底） | **唯一停止路径 = service stop**（坑 51） |
| agent-server | service start | service stop | service stop |
| check-stall CLI | 调用即用（无常驻进程） | 无（无进程可停） | —（不涉及 service） |
| screen-tools MCP | service start | service stop | service stop |
| brain-control MCP | service start | service stop | service stop |
| OpenHandsClient（Session） | `createOpenHandsClient`（factory） | `cleanup()`（删 state dir） | client.cleanup / brain-control cu_cleanup |
| brain-control target（cerebellum/brain） | target 首次访问时 create | `cu_cleanup` / 会话结束 | cu_cleanup |
| goal_runtime goal 状态 | goal 首次创建（大脑 start 写 workflow/pitfalls） | goal 封存（archive） | 大脑复盘 cu_review 封存 |
| screen-mcp 引擎 | screen-tools MCP 内部 spawn（运行时） | 引擎进程退出 / screen-tools stop | service stop（经 screen-tools） |

## 5. 未决 / 待确认

1. **screen-mcp 引擎的进程归属**：当前由 `openhand_service/tools/screen-bridge.ts` 运行时 spawn（非 service 管理，随 screen-tools MCP 生命周期）。按原语，引擎状态（模型/缓存）是 App 级——**是否上移到 service 统一管理**（像其他三个 http MCP 一样）待用户决策（坑 51 语境：spawn 方退出 → 孤儿风险）。
2. **goal_memory 目录名语义确认**：`goal_memory/<goal主题>/` 当前用中文目录名（`检测mermaid语法`）分区大脑 agent 状态。语义 = Agent 级状态分区（keyed by 大脑 agent 的任务身份）——目录命名是否对齐术语（如 `agent_memory/<task>/`）待确认（当前 `goal_memory` 命名保留，语义已在本文档澄清为 Agent 级）。
3. **openhand_service 独立 tsconfig 的 typecheck 集成**：`npm run typecheck` 目前只覆盖 src/，是否合并三目录检查待用户决策。

## 6. 相关文档

- kimi 原语：`~/agent/kimi-code/packages/agent-core-v2/docs/service-design.md`（Scope 决策树 / Multi-Scope 拆分 / 依赖方向）
- 架构 spec：`project_develop_docs/specs/computer-use/architecture.md`（D8 大脑解耦、进程生命周期）
- 交互层 design：`project_develop_docs/designs/computer-use/openhands-shell.md`（§3 进程管理）
- 目录结构：`AGENTS.md` 项目结构树（重构后）
