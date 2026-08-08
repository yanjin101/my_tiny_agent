# Plan: 03-openhands-locator-fix — openhands-client 定位修正（适配层薄 + 小脑 call 级 + 工具状态文件化）

> 状态：已完成（2026-08-08 全部验收标准达成；对抗式审查 2🔴+8🟡 已处置）
> 创建日期: 2026-08-08 03:35
> 场景: 02 核心骨架移植完成后，用户定位校准（2026-08-08 拍板）：openhands-client 是**纯适配层**（判定权在消费方）；小脑 = **一次性执行器**（call 级，不跨 run 复用会话）；工具状态 = **工具自身持久化文件**（Agent 级分区，模式 = 大脑 goal_memory/pitfalls）。本 plan 实施这一定位修正。
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`（核心决策已更新）
> 关联 design: `project_develop_docs/designs/openhands-client.md`（定位修正版）
> Blocked by: `project_develop_docs/plans/archive/openhands-client/02-openhands-client-core.md`（02 已完成并归档）

## 变更范围

**伴随变更（本 plan 执行期间一并落地，审查后登记 2026-08-08）**：

- `src/memory/agent-store.ts` + `src/index.ts` —— **存储定位修正**：`getProjectRoot() ?? process.cwd()` → `process.cwd()`（不向上找 AGENTS.md，从哪启动存哪；用户拍板，01 plan 后改，本 plan 补登记）
- `package.json` + `src/bin/cli.js` —— **mytiny 全局 CLI 封装**（`bin.mytiny` + `setup` script + Windows cmd 三件套）
- `src/openhands-client/index.ts` —— ApprovalPolicy 门面导出移除（适配层不持判定组件）
- `src/openhands-client/transport-openhands.ts` —— errorSource 生成侧补标注（status=error/failed → "tool"）

**修改**：

- `src/openhands-client/commands.ts` —— **会话管理策略改 call 级**：
  - `run` 总是 `sessionNew`（删除"复用既有 session_id"的 session-reuse 路径）
  - `resume` / `resetTaskState` 的"角色级固定会话"语义删除（不再跨 run 复用）
  - `session_id` 快照字段降级为"当前 run 的会话引用"（一次 run 内有效）
  - 同步更新 `openhands-client.test.ts` 中 session-reuse 相关断言（run 复用会话 / resetTaskState 保留 session_id）
- `src/openhands-client/commands.ts` —— **事件透传化**（判定上移消费方）：
  - `trackNoProgress`（no_progress→STUCK 判定）→ 移除，改事件透传（`tool_call_terminal` 原样 emit，含 no_progress 字段）
  - `handleRequestPermission`（审批决策）→ 移除判定，改透传（`request_permission` 原样 emit，消费方决策）
  - `handleAgentMessageChunk`（escalate 语义解析）→ 移除解析，改透传（`agent_message_chunk` 原样 emit，消费方解析）
  - 保留：`facts.append` 工具调用记录（审计）+ 状态机推进 + engine.* 事件投影

**新增（消费方判定层骨架）**：

- `src/openhands-client/` 下新增消费方判定模块（或独立目录，待定）：
  - `ToolStateTracker`（订阅事件流：no_progress 计数 / errHits 提取 / 审批决策 / escalate 解析）
  - 工具状态文件写入（`{root}/.mypi/tools/<tool>/state.json + pitfalls.md + audits/`，Agent 级分区）
  - **client 生命周期（design §Scope 归属表）**：App 工厂（无状态）+ call 级实例——每次工具调用新建 client，状态机靠 engine.state 文件恢复，用完即弃；无模块级 `let`、无 `Map<goalId, client>`
- 对应测试：ToolStateTracker 判定逻辑 + 工具状态文件读写

**文档**：

- `specs/modules/openhands-client.md`（核心决策已更新）+ `designs/openhands-client.md`（定位修正版已落）+ `plans/03-openhands-locator-fix.md`（本 plan）

**不做（本次范围外）**：

- serve / CLI / cu_* / e2e_* 移植（02 Out of Scope 保持）——但消费方判定层的接口设计为它们预留
- `session_id` 的持久化移除（快照仍存，只是语义降级）

## 验收标准（可验证）

- [x] 会话管理：`run` 不再复用 session_id（测试断言：两次 run 产生不同会话；`sessionNew` 每次调用）
- [x] 判定上移：`commands.ts` 无 `no_progress`/`request_permission`/`escalate` 的**判定逻辑**（grep 可验证：`trackNoProgress`/`handleRequestPermission` 判定分支删除；事件原样 emit）
- [x] 错误源标注：`tool_call_terminal` 含 `errorSource` 字段（types.ts）；调用层失败（transport）与返回内容错误（tool）判定分流测试通过
- [x] 消费方判定层：`ToolStateTracker` 实现 no_progress 计数 / errHits / 审批决策 / escalate 解析 + 测试
- [x] 工具状态文件：`{root}/.mypi/tools/<tool>/` 写入 state.json + pitfalls.md（Agent 级分区，跨 session 存活测试）
- [x] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全绿
- [x] 文档三件套时序合规（spec ≤ design ≤ plan）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（03 决策表 11 条 + 存储定位/全局 CLI 伴随变更登记）
- [x] 文档三件套一致（design 定位修正版终态，无过程残留）
- [x] 模块 README 同步（src/openhands-client/README 定位修正 + 审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步（openhands-client 已移植）
- [x] 坑记录分流（pit57 认领教训 + 03 postmortem + 审查报告）

## 前置条件

- [x] 定位确认（用户拍板：适配层薄 / 小脑 call 级 / 工具状态文件化）
- [x] spec 核心决策已登记 / design 定位修正已落盘

## 分步执行

### 步骤 1：会话管理改 call 级 + transport 注入（commands.ts + index.ts）

- `run`：删"复用既有 session_id"分支（`existingSession` 逻辑），总是 `sessionNew`
- `resume` / `resetTaskState`：删"角色级固定会话"语义（`session_id` 不再作为跨 run 身份）
- 快照 `session_id` 语义注释更新（"当前 run 的会话引用"）
- **transport App 级复用（design §设计决策）**：`index.ts` 的 `createOpenHandsClient` 允许注入复用 transport（`transport` 参数已是 ITransport 注入点）；消费方工厂持有 transport 单例（App），client 每次构造只付状态读取代价
- 验证：`npm run typecheck` + `openhands-client.test.ts` 中 session-reuse 断言更新后全绿
- 回滚：`git checkout -- src/openhands-client/`

### 步骤 2：事件透传化（判定上移）+ 错误源标注

- `handleTransportEvent`：`tool_call_terminal` 原样 emit（含 no_progress 字段）；`request_permission` 原样 emit；`agent_message_chunk` 原样 emit
- **错误源标注（design §工具状态文件化）**：`types.ts` 的 `tool_call_terminal` 加 `errorSource?: "transport" | "tool"` + `errorMessage?`；transport 层失败（如 OpenHandsTransport 内部异常转 terminal）标 `errorSource: "transport"`；工具返回内容含错标 `errorSource: "tool"`
- 删 `trackNoProgress` / `handleRequestPermission` 判定分支 / `handleAgentMessageChunk` 解析逻辑
- 保留：`facts.append` 工具调用记录 + 状态机推进 + engine.* 事件投影
- 验证：grep `trackNoProgress`/`handleRequestPermission` 判定分支零命中；事件流测试更新后全绿
- 回滚：`git checkout -- src/openhands-client/`

### 步骤 3：消费方判定层（ToolStateTracker + 工具状态文件）

- 新增 `ToolStateTracker`：订阅事件流，实现 no_progress 计数（→STUCK 信号）/ errHits 提取 / 审批决策 / escalate 解析
- 新增工具状态文件写入：`{root}/.mypi/tools/<tool>/state.json + pitfalls.md + audits/`（Agent 级分区，模式 = goal_memory）
- 测试：判定逻辑 + 文件读写 + 跨 session 存活
- 验证：`npm run test` 全绿
- 回滚：`git checkout -- src/openhands-client/`（新增文件删除）

### 步骤 4：闭环自测 + Review + Verify

- `npm run verify` 全绿
- 加载 `code-review` skill 审查（5 支柱 + spec 对照），🔴 修复后继续
- 验收标准逐条打勾

## 风险与缓解

| 风险 | 缓解 |
|------|------|
| session-reuse 语义删除影响现有测试/消费方 | 当前消费方未移植（serve/CLI/cu_*/e2e_* 均 Out of Scope），只有测试受影响；测试断言同步更新 |
| 判定上移后事件流消费方缺失（透传无人接） | 消费方判定层（ToolStateTracker）本 plan 一并落地，事件有消费者；serve/CLI 移植时注入即可 |
| 工具状态文件位置（`{root}/.mypi/tools/`）与既有 `.mypi/agents` 并存 | `.mypi/` 已 gitignore；tools 分区与 agents 分区平级（目录即信息），不冲突 |

## 参考源标注

参考源路径 = `$MYPI_REF/openhand_service/`（用户环境 MYPI_REF 定位；文档按"参考源 = MYPI_REF"标注，不硬编码路径）。定位修正依据 = OpenHands SDK 架构（`research/2026-08-03-0154` + `research/2026-08-08-0310`）+ kimi `service-design.md`（Scope 原语）。
