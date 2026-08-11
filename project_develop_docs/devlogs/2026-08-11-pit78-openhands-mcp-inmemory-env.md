# pit 78: service 拉起 openhands-mcp 未注入 OPENHANDS_BASE_URL → InMemoryTransport（goal 不连真实壳）

> 日期: 2026-08-11
> 场景: e2e-goal-closure 端到端测试（判据 D：给 goal → 大脑启动）——goal start 返回 `{execution_status:"running", session_id:"mem-1"}`，但壳会话列表始终无新会话、观测页无数据流。

## 现象

- `openhands-mcp goal start --objective ...` 返回 running，session_id 是 `mem-1`（非壳 UUID）
- 壳 `/api/conversations/search` 列表无 running 会话；观测页 8124 两会话流空
- 等待 60s+ 仍无会话出现——goal 声称启动但壳无实际执行

## 根因（已定位）

- `src/openhands-client/transport.ts:40`：`mem-${nextId++}` 是 **InMemoryTransport（内存 mock）** 生成的会话 id
- `src/openhands-mcp/cli.ts:62-64`：makeClient 只在 `OPENHANDS_BASE_URL` 设置时用 OpenHandsTransport（真实壳），未设 → InMemory
- `built-in-cli/service/service-manager.ts` openhands-mcp 服务定义（plan 27 引入）**未注入 OPENHANDS_BASE_URL**——service 拉起的长驻 openhands-mcp 全程 InMemory，所有 goal/run 命令不连真实壳

## 修复（已落地）

- `service-manager.ts` openhands-mcp 服务定义加 `env`：agent-server 配置（`agentServerPy`）时注入 `OPENHANDS_BASE_URL: http://127.0.0.1:8000`；未配置 → 不注入（InMemory 兜底，B1 精神保留）
- service 测试 13/13 仍绿

## 附带发现（状态残留污染）

- InMemory 假会话 `mem-1` 被写入 `.mypi/openhands/engine.state`（状态机快照持久化）
- openhands-mcp 连真实壳后，cleanup 试图对 mem-1 发 interrupt → 壳 422（会话不存在）
- **预防**：e2e 测试前置 = 清 `.mypi/openhands/engine.state`（或确认 idle 无残留）再给 goal；InMemory 假会话不该持久化进状态文件（待评估：InMemory 分支是否跳过状态持久化）

## 预防分流

- 🔒 **service.test 加断言**（待办）：agent-server 配置 → openhands-mcp def 的 `env.OPENHANDS_BASE_URL` 存在；未配置 → 无 env（B1 回归）
- 📖 **e2e 测试 workflow 前置**（本实例已登记待确认项）：start 后验证 openhands-mcp 走真实壳（status 返回真实壳会话 / goal 会话出现在壳列表），再给 goal
- 📖 案例留档：本文件
