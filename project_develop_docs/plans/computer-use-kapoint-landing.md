# Plan: computer-use 卡点拍板落地（fork/navigate + finish-WAITING + 小脑配置）

> 创建日期: 2026-08-05 04:30
> 状态：已完成（2026-08-05；openhands-client 26 单测全过（+3）+ transport 14 + 全量测试 + tsc + check 18 项 0 错误。D-T-3 **部分验证**：mcp_config 结构壳接受 + kimi spawn 工具服务进程已实测；kimi ↔ 工具服务握手/列工具/调工具留真实任务验证）
> 场景: 卡点 2.1-2.5 设计拍板（audits/2026-08-05-computer-use-design-verification.md 归档）后，把已拍板结论落地到 openhands-client 代码。范围：2.2（finish 支持 WAITING + 拒绝挂起确认）、2.4（fork/navigate 提前）、2.5a/b（小脑启动配置：AGENTS.md 工作目录 + 快模型 + mode=yolo + 工具服务转发）。不涉及：2.5c elicitation 升级链路（需壳对接验证后另 plan）、2.5d（纯边界结论，无代码）。

## 1. 目标

- `finish` 命令支持 WAITING（大脑升级点中止收尾），WAITING 场景拒绝挂起确认请求（对齐 OpenHands `reject_pending_actions`）
- `fork`/`navigate` 控制命令 + transport 映射（STUCK 第三张牌：回退换分支）
- `run` 会话创建带小脑配置：快模型（`acp_model`）+ `mode=yolo`（`acp_session_mode`）+ `mcp_config`（screen 工具服务转发）
- 全部有单测 + tsc + check 全绿

## 2. 任务

### A. finish 支持 WAITING（卡点 2.2 拍板）

**文件**：`openhand_service/commands.ts`、`openhand_service/state-machine.ts`、`openhand_service/openhands-client.test.ts`

1. `commands.finish` 的 `assertStatus` 白名单 `[Status.STUCK]` → `[Status.STUCK, Status.WAITING_FOR_CONFIRMATION]`
2. WAITING 场景：finish = 本地状态收尾 + **拒绝挂起确认请求**——调 transport 的 `approvePermission({accept: false, reason})`（壳 `POST /{id}/events/respond_to_confirmation`，accept=false = reject，解除小脑阻塞；已取证端点存在）
3. 状态转换：WAITING→FINISHED 需在 `state-machine.ts` 的转换表登记（validateTransition 通过）
4. 测试：WAITING 状态 finish → FINISHED + 拒绝调用发生；STUCK 状态 finish 行为不变

### B. fork / navigate 命令（卡点 2.4 拍板）

**文件**：`openhand_service/transport.ts`（接口）、`openhand_service/transport-openhands.ts`（映射）、`openhand_service/commands.ts`（命令）、`openhand_service/state-machine.ts`（如有状态变化）、测试

1. `transport.ts` ITransport 加 `sessionFork(opts: {sessionId, fromEventId?})`、`sessionNavigate(opts: {sessionId, eventId})`
2. `transport-openhands.ts` 映射：
   - `sessionFork` → `POST /api/conversations/{id}/fork`（`ForkConversationRequest{from_event_id?}`，null=整拷贝）
   - `sessionNavigate` → `POST /api/conversations/{id}/navigate`（`NavigateConversationRequest{event_id}`）
3. `commands.ts` 加 `fork`、`navigate` 命令（语义：fork 复制会话到新 id；navigate 就地回退 HEAD；**注意**：navigate 对 ACP 小脑的实际效果需壳对接实证——design §11 开放问题 11 关联，实现按壳端点契约，实证留端到端）
4. 测试：transport mock 锁定端点契约（fork/navigate 请求体）；commands fork/navigate 调用 transport + 状态快照

### C. run 会话创建带小脑配置（卡点 2.5a/b + D-T-3）

**文件**：`openhand_service/commands.ts`（run）、`openhand_service/types.ts`（RunOptions/agent settings 类型）、`openhand_service/transport-openhands.ts`（sessionNew 请求体）、测试

1. `RunOptions` 加小脑配置：`model`（快模型 id，默认 `deepseek/deepseek-v4-flash`）、`sessionMode`（默认 `yolo`）、`workDir`（角色目录——AGENTS.md 注入，默认当前项目目录）
2. `sessionNew` 请求体 `agent_settings` 带：
   - `acp_model: model`（壳 ACPAgent 支持，AgentProfile 字段已取证）
   - `acp_session_mode: sessionMode`（壳 ACPAgent 支持，`bypassPermissions` 类——**需确认 yolo 是否对应壳的 acp_session_mode 合法值**；若不支持 yolo 值则登记待验，先传 kimi 侧 sessionMode 语义）
   - `mcp_config`（screen 工具服务 stdio 配置，D-T-3 传递方式）——**mcp_config 结构待壳对接确认**（design §11 开放问题 11）
3. `workDir` 透传 `sessionNew` 的 `workspace.working_dir`（壳 LocalWorkspace working_dir = kimi acp spawn cwd = AGENTS.md 注入目录）
4. 测试：sessionNew 请求体断言（含 acp_model/acp_session_mode/mcp_config/workDir）

### D. 端到端验证（D-T-3 部分验证，2026-08-05）

- **mcp_config 结构（阻塞风险已解除）**：源码取证 `settings/model.py MCPServer`（`{name: {command,args,cwd}}`，stdio）+ `acp_agent.py _mcp_config_to_acp_servers`（转 ACP McpServerStdio 传 kimi）
- **已验证（三层证据）**：① 请求体断言——sessionNew 带 `mcp_config: {"screen-tools":{command:"node",args:[tsx,entry.ts],cwd}}` + `acp_model=deepseek-v4-flash` + `acp_session_mode=yolo`（calls 记录确认）；② 壳返回 sessionId（201 创建成功 = 壳 pydantic 接受 mcp_config 结构，非法会 422）；③ **kimi spawn 了 screen 工具服务 entry.ts 进程**（进程实测——脚本自身不 spawn 工具服务，进程只可能来自 kimi 收到 mcpServers）
- **精确结论**：壳接受 mcp_config 结构 + kimi 收到 mcpServers 后 spawn 工具服务进程 = **D-T-3 阻塞风险（mcp_config 结构）解除**。**不是**"小脑能用工具"的完整端到端
- **未验证（完整端到端待补）**：kimi ↔ 工具服务的 MCP 握手是否成功（initialize 通不通）＋ kimi 是否拿到 screen_* 工具列表 ＋ kimi 能否实际调用一次工具（如 `screen_window_title`）——需给小脑发 prompt 让它列工具/调一次工具，留真实 computer-use 任务时验证（非本 plan 范围）

## 3. 验证

1. 单测：A/B/C 新增测试 + 既有全量（`npm test`——run-all.ts 显式注册，新测试要注册）
2. `tsc --noEmit`（esbuild 不查类型，必须 tsc）
3. `npm run check`（18 项 0 错误）
4. D 端到端**部分验证**（2026-08-05 ✅）：真实壳 + mcp_config 转发——三层证据见 §2 D（阻塞风险 mcp_config 结构已解除）；**完整端到端**（kimi 握手/列工具/调工具）留真实 computer-use 任务验证

## 4. 不做（范围外）

- 2.5c elicitation 升级链路代码（AskUserQuestion → request_permission → 壳 WAITING）——依赖壳对接验证，另 plan
- 2.5d（纯边界结论）
- fork/navigate 的 ACP 张力端到端实证（design §11 开放问题 11 关联，壳对接时验证）
- 升级通道 (a) 非阻塞事件的具体事件实现（brain-channel serve 已有 engine.upgrade？确认后并入）
