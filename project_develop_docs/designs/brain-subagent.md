# Design: 大脑 subagent 集成（brain-subagent——MCP 工具面 + 原生 task 事件驱动）

> 创建日期: 2026-08-10 06:00
> 场景: spec `specs/modules/brain-subagent.md` 已定（用户拍板：大脑用 **MCP 版 runSubagent（带 task_id）** 委派 subagent；judge 实例壳管控审批可观测；原生 task 事件驱动；两形态区别登记——CLI 版主 agent 自管 / MCP 版 serve·壳管）。本 design 落地：serve 异步端点 + subagent MCP server（http 长驻）+ 大脑 workflow。
> 关联 spec: `project_develop_docs/specs/modules/brain-subagent.md`
> 版本: v1

## 0. 一句话（trivial）

大脑（壳内被管会话）在 run() 内经 **subagent MCP 工具**（subagent_start/subagent_status）调 serve 异步端点 spawn **judge 实例**（壳管控的独立 kimi 会话，审批可观测）→ 拿 task_id（= session_id）→ **起后台 bash 等完成信号（kimi run bash 机制：bash 退出 → notification 注入大脑 loop，无需本项目实现轮询）** → 大脑处置并回传。subagent 生命周期由 serve/壳管（MCP 版），大脑只消费。

## 1. 核心决策（spec 决策表 → 本 design 落点）

| spec 决策 | 落地 |
|----------|------|
| subagent 本体 = judge 实例（壳管控） | serve 异步端点 spawn judge 实例（sessionOps 会话）——agent-server 统一管生命周期/审批/事件流 |
| 大脑入口 = MCP 工具面（带 task_id） | subagent MCP server（http 长驻，service 管理——复用 screen-tools/brain-control 模式） |
| 事件驱动 = 大脑原生 task | 大脑 Bash(run_in_background) 后台 bash **定时轮询**完成信号 → notification 注入大脑 loop（kimi 引擎，被管会话支持——研究取证 agent-76；plan 24 去超时挂起） |
| 完成信号载体 = serve 异步端点 + 调用方定时轮询 | POST /api/subagent/start（快速返回 task_id）+ GET /api/subagent/{task_id}（**单次查询**——定时轮询由调用方 bash 承担，一个监督者（steer）轮询多个执行者，plan 24） |
| 审批可观测 | judge 实例是壳会话——request_permission/事件流经壳可见（既有能力，验证即可） |

## 2. 架构（大脑委派 subagent 全链路）

```mermaid
sequenceDiagram
    participant B as 大脑（被管 kimi 会话）
    participant M as subagent MCP server（http 长驻）
    participant S as serve
    participant C as 壳（agent-server）
    participant J as judge 实例（壳会话）

    B->>M: subagent_start {task}
    M->>S: POST /api/subagent/start（内部转发）
    S->>C: sessionOps.newSession（spawn judge 实例）
    S->>J: sendMessage(任务书)
    S-->>M: {task_id = session_id}
    M-->>B: {task_id, session_id}
    B->>B: Bash(run_in_background) 后台 bash（等完成信号——kimi run bash 机制自带 notification）
    B->>M: subagent_status {task_id}（或 bash 内 curl serve 查询接口）
    M->>S: GET /api/subagent/{task_id}
    S->>C: 查壳会话状态（finished？）
    C-->>S: execution_status
    S-->>M: finished → output（finalResponse）
    Note over B: bash 退出 → kimi 引擎 notification 注入大脑 loop（原生 task，无需本项目实现轮询）
    B->>B: 感知 → 处置结果 → 回传
```

## 3. serve 异步 subagent 端点

- **位置**：`src/openhands-serve/serve.ts` 新增
- **`POST /api/subagent/start`**：`{ task, session? }` → spawn judge 实例（无 session → sessionOps.newSession；有 → 复用）→ 注入任务书（sendMessage）→ **立即返回** `{ task_id: session_id, session_id }`（已定：**状态直查壳**，serve 不持后台任务——无 App 级 task 表，无无主状态，符合 Scope 原语；start 只做"spawn + 注入任务书"后即返）
- **`GET /api/subagent/{task_id}`**：**单次查询立即返**（plan 24 去挂起）——查壳会话状态（sessionOps.status）：finished → finalResponse 读 output 返回 `{status:"finished", output}`；未完成 → `{status:"running"}`；终态非 finished → `{status:"error"}`。无 timeout 参数、无挂起；**定时轮询由调用方 bash 承担**（一个监督者（steer）轮询多个执行者——大脑后台 bash while 循环，plan 24）
- **错误码**：复用 `ERR_SUBAGENT_BRIDGE_*`（SPAWN/SEND/TRANSPORT——runSubagent 已定义）

## 4. subagent MCP server（http 长驻，service 管理）

- **形态**：复用本项目 http MCP 模式（screen-tools/brain-control——`src/screen-tools/` 或 serve 侧的 http MCP server，`--http --port` 形态），service 管理（serviceDefs 注册新服务 or 复用 brain-control？——**独立新服务**，`src/openhands-tools/` 或 `src/openhands-serve/` 下，命名 `subagent-mcp`）
- **工具**：
  - `subagent_start { task: string, session?: string }` → `{ task_id, session_id }`（异步 spawn + 注入，即返）
  - `subagent_status { task_id: string }` → `{ status, output?, session_id }`（**单次查询不挂起**——等完成信号由大脑后台 bash **定时轮询**承担，plan 24 去超时挂起）
- **后端（已定，2026-08-10）**：**MCP server 直接持有 openhands-client（sessionOps）**，不经过 serve——MCP server 自身就是消费方（复用 createOpenHandsClient + sessionOps，与 e2e-mcp 同模式）；serve 异步端点（HTTP）是"无 MCP 时的通用入口"（主 agent/脚本 curl）——两后端共享骨架（runSubagent/sessionOps），各自独立

## 5. 大脑 workflow（MCP 工具面形态）

```
大脑 run() 内:
  1. subagent_start {task: "<任务书>"} → {task_id, session_id}
  2. Bash(run_in_background=true) 起后台 bash 等完成信号（bash 内部 curl serve 查询接口/等待是使用细节，
     kimi run bash 机制自带"bash 退出 → notification 注入大脑 loop"——本项目不实现轮询）
  3. 大脑感知 notification（原生 task）→ 处置结果（判断/回传）
```

- **大脑 profile 约束**：默认 agent profile 含 Bash + TaskList/TaskOutput/TaskStop（研究确认）——若大脑换自定义 profile 须显式含（否则 Bash 后台被拒）
- **notification 隐形**：notification `"turn"` 对 agent-server 隐形——大脑须显式回传结果（壳/主 agent 才能感知）

## 6. 边界（不改动）

- 不改 kimi 宿主/壳（事件驱动 = kimi 引擎自身 task；壳只需既有会话管控）
- 不改 runSubagent 骨架（两形态共享；judge 验证/监督桥 CLI 版回归不变）
- 不做大脑 workflow 的自动化（首个场景文档化使用规范——大脑 agent.md/skill）
- 不替代 judge 验证/监督桥

## 7. 验收标准

1. serve 异步端点：start 返回 task_id（= session_id，spawn + 注入即返）；GET 查询接口（finished 即返 output / running / error——等信号由 kimi run bash 机制承担，本项目不实现轮询）——单测 mock sessionOps
2. subagent MCP server：subagent_start/subagent_status 工具注册（help 契约）+ 调 serve 或直连骨架——单测
3. 大脑 workflow：端到端验证（大脑 subagent_start → 后台 bash → notification → 处置）——真实 kimi 会话
4. 审批可观测：judge 实例壳会话审批/事件流可见（验证）
5. judge 验证/监督桥（CLI 版）回归不变
6. 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环

## 8. 待办/开放问题

- ~~subagent MCP server 后端形态~~ → **已定（2026-08-10）**：直连 openhands-client（sessionOps），不经 serve HTTP（§4）
- ~~大脑 workflow 文档化落点~~ → **已定（2026-08-10）**：落 serve README「大脑 subagent 委派」节（两形态区别 + 审批可观测）
- ~~serve 异步端点与 MCP server 的关系~~ → **已定（2026-08-10）**：两后端共享骨架（runSubagent/sessionOps），各自独立（MCP 给大脑、HTTP 给通用 curl）
