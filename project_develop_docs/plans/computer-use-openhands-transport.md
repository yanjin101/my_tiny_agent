# Plan: openhands-client OpenHandsTransport（agent-server REST/WS client）

> 创建日期: 2026-08-04 09:30
> 场景: design §3.5（D-T-1~6 拍板）落地——openhands-client 从 InMemory 骨架切换到真实 openhands-acp-agent-server 连接。端点已从 `conversation_router.py` / `sockets.py` 取证。
> 状态：已完成（2026-08-04；mock 单测 12 个全过 + tsc 通过 + check 18 项 0 警告。真实 agent-server 集成测试待 D-T-6 环境）
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md` §3.5

## 变更范围

**新增**：
- `openhand_service/transport-openhands.ts` — OpenHandsTransport（ITransport 实现：agent-server REST/WS client）
- `openhand_service/transport-openhands.test.ts` — 单测（mock fetch/WebSocket，不依赖真实环境）

**修改**：`test/run-all.ts`（注册测试）

**不改动**：
- 命令层（OpenHandsClient/commands.ts 零改动——ITransport 接口已就绪，可插拔）
- 真实 agent-server 集成测试（依赖 Python + openhands-acp-agent-server 环境，D-T-6，后续阶段）

## 前置条件

- [x] design §3.5 已确认（D-T-1~6）
- [x] 端点取证完成：`POST /api/conversations`（创建）、`POST /api/conversations/{id}/run|pause|interrupt`、`DELETE /api/conversations/{id}`、`GET /api/conversations`、WS `/sockets/events/{id}`（首消息 auth）
- [x] 技术可行性：Node v24 全局 `fetch` + `WebSocket`（零新依赖）

## 分步执行

### Step 1: transport-openhands.ts 骨架
- 文件：`openhand_service/transport-openhands.ts`
- 改动：`OpenHandsTransport` 类实现 ITransport——构造（baseUrl、apiKey?）；HTTP 封装（fetch，JSON）；WS 封装（全局 WebSocket，断线重连预留）
- 验证：编译 + 单测（URL 拼接、请求头）

### Step 2: ITransport 方法映射（design §3.5.3）
- 改动：
  - `sessionNew` → `POST /api/conversations`（StartConversationRequest：agent=ACPAgent 配置 acp_command + mcpServers）
  - `sessionPrompt` → `POST /api/conversations/{id}/run`（send_message + run）
  - `sessionCancel` → `POST /api/conversations/{id}/interrupt`
  - `sessionResume` → `POST /api/conversations/{id}/run`（resume 语义）
  - `sessionList` → `GET /api/conversations`
  - `approvePermission` → 审批响应端点（实现时按 conversation_router 取证 confirmation_policy 相关端点）
  - `onEvent` → WS `/sockets/events/{id}`（首消息 auth `{"type":"auth","session_api_key":...}`）
  - `close` → `DELETE /api/conversations/{id}` + 关 WS
- 验证：单测（mock fetch 断言 URL/方法/请求体）

### Step 3: WS 事件解析（design §3.5.4）
- 改动：WS 消息 → TransportEvent——`ACPToolCallEvent` → tool_call_start/progress/terminal；`AgentMessageChunkEvent` → agent_message_chunk；`UsageEvent` → usage；`ConversationStateUpdateEvent` → 状态机输入（onEvent 消费方处理）；审批事件 → request_permission
- 验证：单测（mock WS 收消息 → 断言解析结果）

### Step 4: 测试注册
- 文件：`test/run-all.ts`
- 验证：`npx tsx test/run-all.ts` 全过

### Step 5: 规范验证
- 验证：`npm run check` 全过（module-structure/types.ts 已存在）

## 验证（闭环：检查所有原始目标）

1. ITransport 全部方法映射正确（URL/方法/请求体——design §3.5.3）
2. WS 事件解析正确（5 类事件 → TransportEvent——design §3.5.4）
3. 可插拔：OpenHandsClient 换 OpenHandsTransport 后命令层零改动（构造注入即可）
4. `npm run check` + `npx tsx test/run-all.ts` 全过

## 回滚方案

- 全部新增文件 + 1 处 run-all.ts 注册——删除文件 + 还原注册行即可；命令层/现有测试零改动

## 风险与后续

- **approvePermission 端点**：OpenHands 审批回写端点需实现时按 conversation_router 取证确认（可能走 confirmation_policy 或专门端点）——若未确认，MVP 先映射 confirmation_policy + 标注
- **StartConversationRequest 请求体**（agent 配置传 ACPAgent + acp_command + mcpServers）需按 `conversation_router.py` 的模型取证——实现时确认
- **集成测试**：真实 agent-server + kimi acp 环境（D-T-6）后续阶段——本 plan 只做 mock 单测
- **WS auth**：本地 agent-server 可能无需 session_api_key（首消息 auth 传空/跳过）——实现时按服务端行为处理
