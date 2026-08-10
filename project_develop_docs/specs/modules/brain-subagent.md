# 大脑 subagent 集成规格（brain-subagent——被管会话委派 subagent + 原生 task 事件驱动）

> 创建日期: 2026-08-10 05:40
> 场景: subagent-bridge（plan 22）落地后，用户拍板**大脑（壳内被管 kimi 会话）用它委派 subagent**：大脑经 CLI/Bash 调 serve 端点 spawn judge 实例（agent-server 管控的独立会话）→ 完成事件驱动回大脑 loop（原生 task）。用户明确：**不用 kimi 原生 subagent**（临时实例不受壳管控、审批不可见）、**不用 MCP**（大脑有 Bash，跟主 agent 一样 CLI 形态）。
> 状态：草稿（2026-08-10 用户拍板方向，待 design）

## 业务场景

大脑（壳内被管 kimi 会话，策略层）需要委派 subagent 做子任务（子验证/子调研/并行检查）时，经 **CLI/Bash 形态**调 serve 端点 spawn **judge 实例**（壳 spawn 的独立 kimi 会话——agent-server 统一管控：生命周期 + 审批 + 事件流全程可观测），完成信号**事件驱动**回大脑 loop（大脑原生 task：后台 bash 等信号 → notification 注入），大脑感知后处置并回传。

## 功能范围

### 什么要做

- **大脑入口（MCP 工具面）**：大脑会话 mcpServers 挂 **steer MCP server**（http 长驻，service 管理——复用 screen-tools/brain-control 模式），工具 `steer_start`（task → task_id=session_id）/ `steer_status`（task_id → 状态/结果，**单次查询不挂起**；等完成信号由大脑后台 bash **定时轮询**承担——plan 24 去超时挂起）——**带 task_id 的 MCP 版**（用户拍板大脑用它）
- **serve 异步 subagent 端点**（MCP server 后端）：`POST /api/subagent/start {task, session?}` → 快速返回 `{task_id}`（= session_id，spawn judge 实例 + 注入任务书后台跑）+ `GET /api/subagent/{task_id}` → 查状态/结果（**单次查询立即返**——定时轮询由调用方 bash 承担，plan 24 去挂起）——**serve 已移除（2026-08-10）**：MCP 工具面后端直连 sessionOps（见 steer-mcp.ts），本端点不再实现（保留描述供追溯）
- **大脑 workflow**（使用规范）：MCP steer_start → 拿 session_id → 起后台 bash 等完成信号 → notification 注入大脑 loop → 处置结果 → 回传
- **审批可观测**：judge 实例是壳会话——其 request_permission/事件流经壳可见（壳统一管理，既有能力）

### runSubagent 两形态（区别登记，2026-08-10 用户拍板）

> 两形态**都是异步**（后台执行 + 事件驱动通知）。**感知机制 = kimi run bash 原生能力**：大脑/主 agent 起后台 bash（`Bash(run_in_background=true)`）等完成信号，bash 退出/有输出 → **kimi 引擎自动注入 notification 到调用方 loop**（无需本项目实现任何"轮询/长轮询"逻辑——那是 kimi run bash 机制自带的；bash 内部怎么等（curl/sleep）是使用细节，非本项目代码）。**区别维度 = subagent 生命周期谁管理**，非同步/异步。

| 形态 | 生命周期归属 | 载体 | task_id | 用途 |
|------|-------------|------|---------|------|
| **CLI 版（主 agent 管理）** | **主 agent 自己管**（发起/等待/消费/重启——监督桥重启义务 = 主 agent 管） | openhands-mcp judge / bash 等通知 | 无（主 agent 自己持有上下文） | 主 agent 手动验证 / 监督桥 |
| **MCP 版（壳管理）** | **壳管**（task_id 在壳侧，大脑只消费） | steer MCP server（steer_start/status） | task_id = session_id（壳会话，agent-server 管理） | **大脑委派 subagent** |

> 两形态共享 runSubagent 骨架（会话 spawn/复用 + 任务书 + 轮询 + 结论）；区别在生命周期归属（主 agent 自管 vs 壳管）与 task 标识（无 id vs session_id）。**大脑用 MCP 版（带 task_id）**——因 judge agent 由 agent-server 管理，会话需 id 追踪。

### 什么不做（Out of Scope，必填）

- **不用 kimi 原生 subagent**（Agent 工具）：临时实例不受 agent-server 管控、审批过程不可见（用户拍板 A 方案）
- **大脑不用 CLI 版 runSubagent**：大脑用 **MCP 版（带 task_id，壳管生命周期）**——CLI 版（主 agent 自管）留给主 agent 手动验证/监督桥（用户拍板两形态区别登记）
- **不改 kimi 宿主/壳**：事件驱动 = 大脑原生 task（Bash 后台 + notification，kimi 引擎自身机制）；壳只需既有会话管控
- **不替代 judge 验证/监督桥**：judge 验证（trace 证据）与监督桥（主 agent 自律）保持；本 spec 是大脑委派子任务的入口

## 约束

- **kimi 机制边界**（研究取证 agent-76）：
  - 被管会话与主 agent 同引擎（loop + taskService + BashTool）——Bash 后台任务完成 → notification 注入**被管会话自己的 loop**（引擎层一致，idle-notification-repro 证实）
  - 大脑 profile 须含 TaskList/TaskOutput/TaskStop（默认 agent profile 已含；自定义 profile 需显式包含，否则 Bash 后台被拒）
  - notification 自动 `"turn"` 对 agent-server **隐形**（ACP 过滤事件）——大脑需显式上报结果；notification `"turn"` 期间外部 prompt 排队（大脑忙碌）
  - 外部 subagent（壳 spawn 的 judge 实例）不在 kimi 引擎 task 体系——事件驱动须"大脑自己起 bash 等完成信号"
- **坑 44/53**：大脑不 sleep+tail 阻塞旁观（用后台 bash + notification）；监督/委派判断权在大脑（bash 只传输）
- serve 端点（/api/steer/check 同步 + /api/subagent/* 异步）复用 runSubagent 骨架——**serve 已移除（2026-08-10）**，MCP 工具面后端直连 sessionOps；大脑 workspace 可达 trace（.mypi/traces/）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话/决策过程） | 落点 |
|------|------|--------------------------|------|
| subagent 本体 | **judge 实例**（壳 spawn 独立会话，agent-server 管控） | 用户："b虽然简单但是judge不是通用的 是临时的 这个临时的judge不受agent-server管控 也就看不到审批的过程"——kimi 原生 subagent 临时不受管控、审批不可见；judge 实例壳统一管理（生命周期+审批+事件流可观测） | 功能范围 1 / design |
| 大脑入口 | **MCP 工具面**（steer MCP server：steer_start/steer_status，带 task_id） | 用户 2026-08-10 拍板："大脑使用mcp版的带task id的"——大脑需要 task_id（= session_id，judge 由 agent-server 管理），MCP 结构化契约（schema + 返回 session_id）比 bash curl 清晰；复用本项目 http MCP 长驻模式 | 功能范围 1 / design |
| 事件驱动 | **大脑原生 task**（后台 bash 等完成信号 → notification 注入大脑 loop） | 用户："我倾向原生task"；研究确认被管会话 Bash 后台 → notification 注入被管 loop 成立 | 功能范围 2/3 |
| 完成信号载体 | serve **异步端点**（start 返回 task_id + GET 单次查询）+ **调用方 bash 定时轮询**（plan 24 推翻"有界挂起"——一个监督者（steer）轮询多个执行者）——**serve 已移除（2026-08-10）**：MCP 工具面直连 sessionOps 承接（steer_start 即返 task_id / steer_status 单次查询） | 用户："去掉超时挂起定时轮询比较好 因为这样后续可以一个judge judge多个agent执行者 轮询多个agent执行者 处理完一个agent 刚好另一个agent也执行了差不多了也要judge" | 功能范围 2 / plan 24 |
| 审批可观测 | judge 实例审批/事件流经壳可见（壳统一管理） | 用户选 A 的核心理由 | 功能范围 4 / design |

## 测试接缝（Seam，大功能必填）

- **接缝 1（steer MCP 工具面，直连 sessionOps）**：**serve 已移除（2026-08-10）**——原 serve `/api/subagent/start` + `/api/subagent/{id}` 接缝改在 steer-mcp 工具分发上测（见 `src/openhands-tools/steer-mcp/steer-mcp.test.ts`）：mock sessionOps → 断言 steer_start 返回 task_id、steer_status 单次查询返回状态/结果
- **接缝 2（大脑 workflow）**：在"大脑侧 bash 流程"上测试——mock sessionOps（steer MCP 工具面后端）→ 断言 spawn → 等信号 → notification 处置链路（脚本/文档级验证）

## 接口定义

> **serve 已移除（2026-08-10）**：MCP 工具面后端直连 sessionOps（见 steer-mcp.ts），以下 serve 端点定义不再实现（保留供追溯）。

```
# serve 异步 subagent 端点（历史规划——serve 已移除 2026-08-10，未实现）
POST /api/subagent/start
  body: { task: string, session?: string }   # 任务书（必填）/ 复用会话（可选）
  resp: { ok: true, data: { task_id: string, session_id: string } }   # task_id = session_id（快速返回，后台跑）

GET /api/subagent/{task_id}
  resp: { ok: true, data: { status: "running"|"finished"|"error", output?: string, session_id: string } }
        # 单次查询立即返（plan 24 去挂起）：finished 即返 output；running/error 返状态。
        # 等完成信号由调用方 bash **定时轮询**承担（一个监督者（steer）轮询多个执行者——plan 24）；
        # 本端点只提供"查状态/结果"快照，无挂起、无 timeout 参数。

# steer MCP server（大脑工具面，http 长驻 service 管理）
steer_start { task: string, session?: string }   → { task_id, session_id }（异步，后台跑）
steer_status { task_id: string } → { status, output? }（**单次查询不挂起**——等完成信号由大脑后台 bash **定时轮询**承担，plan 24 去超时挂起）

# 大脑 workflow（MCP 工具面形态）
大脑 run() 内:
  1. steer_start {task: "<任务书>"} → task_id(=session_id)
  2. Bash(run_in_background=true) 起后台 bash 等完成信号（bash 内部等待是使用细节，
     kimi run bash 机制自带"完成 → notification 注入大脑 loop"——无需本项目实现轮询逻辑）
  3. 大脑感知 notification（原生 task）→ 处置结果 → 回传
```

## 成功标准

- [x] serve 异步端点：start 返回 task_id（= session_id，快速）；GET 查询接口（finished 即返 output / running / error——等信号由 kimi run bash 机制承担，不实现轮询）——**serve 已移除（2026-08-10）**：该验收由 steer MCP 工具面直连 sessionOps 承接（见 steer-mcp.test.ts）
- [x] steer MCP server：steer_start/steer_status 工具（http 长驻，service 管理，CLI Harness/help 契约）——大脑会话可挂载调用
- [x] 大脑 workflow：steer MCP 工具面端到端（steer_start 即返 task_id → steer_status 查询 finished → judge 实例输出有证据判定）；大脑侧后台 bash + notification 由 kimi 机制承担（端到端记录见 plan 23 Step 4）
- [x] 审批可观测：judge 实例的壳会话可见（925cc6ea 等壳 conversations/search 确认——生命周期/事件流壳管）
- [x] 复用 runSubagent 骨架；judge 验证/监督桥（CLI 版）回归不变（judge 25 + serve 32 + service 11 全绿）
- [x] 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环

## 待办/开放问题

- 大脑 workflow 的具体形态（skill 文档 vs 大脑 agent.md 纪律）——首个场景先文档化使用规范
- ~~异步端点的任务存储（serve 内存 task 表？持久化？）~~ → **已定（plan 24）**：serve 不持后台任务（状态直查壳）；task 生命周期 = 壳会话（task_id = session_id）；**调用方 bash 定时轮询**（一个监督者（steer）轮询多个执行者）——（serve 已移除 2026-08-10：该定论随 serve 移除不落地，steer MCP 工具面同样不持后台任务，状态直查壳）
- 大脑委派 subagent 的具体任务场景（子验证/子调研/并行检查）——首个场景先通用委派
