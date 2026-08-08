# Plan: computer-use 大脑介入通道（serve HTTP：事件推送 + 命令执行面）

> 创建日期: 2026-08-04 12:50
> 场景: openhands-client 状态机/命令/事件已落地，缺"主 agent（大脑）接收升级事件 + 决策执行"的通道（design §8.5 介入时序的 MA→主 与 主→MA 两段）。落地形态 = serve HTTP 常驻端点（design §4 控制面 API 形态之一：serve HTTP 调试/常驻）——主 agent 轮询状态/事件、发命令，与 computer-use 会话异步解耦。
> 状态：已完成（2026-08-04；serve 5 单测全过 + 全量测试 + tsc + check 全绿。真实冒烟验证：status→run→events 长轮询推送 engine.state 通）
> 关联 spec: `project_develop_docs/specs/computer-use/architecture.md`（§5 升级机制）
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md`（§8 大脑介入 + §4 控制面命令）

## 目标

1. **事件推送通道**（MA→主）：`GET /api/events?since=<seq>` 长轮询——从 FactLog 增量读事件（含 escalate→WAITING 的 engine.upgrade 落盘 Fact），主 agent 轮询即知升级
2. **命令执行面**（主→MA）：`POST /api/command {name, args}`——映射 design §8.4 决策矩阵（resume --instruction / finish / abort / pause / confirm / run / cleanup）
3. **状态查询**：`GET /api/status`——快照（无副作用）
4. **零新依赖**：Node `node:http` 内置 server；serve 与 CLI 壳共享状态目录（engine.state / engine.facts.jsonl）

## 变更范围

**新增**：
- `openhand_service/serve.ts`：HTTP server（status/events/command），持有单 OpenHandsClient 实例（共享状态目录）；长轮询（EventBus 订阅 + 超时兜底）
- `openhand_service/serve.test.ts`：单测（起 serve + fetch 断言 status/command/events 长轮询）

**修改**：
- `openhand_service/index.ts`：导出 serve 门面
- `test/run-all.ts`：注册 serve 测试
- 文档：spec/AGENTS.md/plan 状态

**不做**：
- 主 agent 内置 computer-use 工具（工具注册在 `src/tools/builtins/` 下，作为独立模块评估）——serve 通道就绪后，工具层消费 serve（HTTP）或进程内 import，另行立项
- 8.4 决策矩阵的 LLM 决策逻辑（主 agent 行为，靠 workflow/skill 引导，不写死代码）
- 真实壳接入（litellm 阻塞）

## 前置条件

- [x] openhands-client 命令（run/resume/pause/abort/confirm/finish/cleanup/status）已完成（23 测试）
- [x] FactLog（seq 增量）+ EventBus（onEngine/onSignal）可读/可订阅
- [x] escalate → WAITING + engine.upgrade 事件已实现（commands.ts handleAgentMessageChunk）

## 分步执行

### Step 1: serve.ts
- `startServe(options: {stateDir, projectRoot?, port?, host?, allowPrefixes?, clientFactory?, log?})` → `{baseUrl, close, getClient}`
- 端点：
  - `GET /api/status` → `{ok, data: snapshot}`
  - `GET /api/events?since=<seq>&timeout=<ms>` → 长轮询：`FactLog.readFrom(since+1)` 有增量立即返回；无则等 EventBus（engine.upgrade/signal）或超时（默认 10s）→ `{ok, events, next_seq}`
  - `POST /api/command {name, args}` → 命令分发（run→spawn 工具服务? 不——serve 场景工具服务由 CLI 壳 spawn；serve 只做状态/命令）→ `{ok, data: snapshot|结果}`
- 错误：`{ok:false, code, message}`（ERR_OPENHANDS_SERVE_*）
- 命令白名单：run/resume/pause/abort/confirm/finish/cleanup/status
- 测试友好：port 0（随机）、clientFactory 注入

### Step 2: serve.test.ts
- status → 快照（IDLE 初始）
- command run → RUNNING + events 有 engine.state
- events 长轮询：无增量 → 等 timeout 返回空；有增量（模拟 escalate）→ 立即返回
- 错误路径：未知命令 → ERR_OPENHANDS_SERVE_UNKNOWN_CMD；非法命令（IDLE pause）→ ERR_OPENHANDS_CLIENT_COMMAND 透传
- 与 CLI 共享状态目录：serve 起的 client 与 CLI 壳写同一 engine.state（断言）

### Step 3: 门面 + 注册
- index.ts 导出 startServe / ServeServer 类型
- run-all.ts 注册 serve 测试

### Step 4: 文档
- spec 补大脑介入通道（serve HTTP）；AGENTS.md 树（如需要）；plan 状态 → 已完成

## 验证（闭环，检查所有原始目标）

1. 事件推送通道：`POST /api/command run` 后 `GET /api/events?since=0` 返回 engine.state 事件（Fact 增量）
2. 命令执行面：8.4 决策矩阵命令全部可经 `/api/command` 调用（mock client 断言分发）
3. 状态查询：`GET /api/status` 无副作用
4. 长轮询：无新事件等待超时返回空；有事件即时返回（时间断言）
5. 全量回归：测试全过 + tsc + check 18 项 0 错误
