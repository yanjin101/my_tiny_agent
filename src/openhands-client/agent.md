# agent.md: openhands-client（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:00
> 场景: 本模块是 OpenHands 消费层核心骨架（适配层）——复用 OpenHands SDK 状态机，为消费方（serve/CLI/cu_*/e2e_*）提供统一命令面。给开发本模块的 AI：先读本文件，再读 spec 决策表。**本文件可被 coder subagent 加载用于开发委托**（见 README「AI-native 开发机制」）。
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`（决策表/Scope 原语——本文件引用不复制）
> 关联 README: `src/openhands-client/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| OpenHandsClient（commands.ts） | Session | engine.state + facts.jsonl（状态机快照 + 持久 session_id）；任务状态每轮重置、会话身份跨 run 复用 |
| Transport（InMemory/OpenHands） | App（无状态复用） | 无状态连接句柄；openhands-client 实例 call 级（每次命令新建，从 state 恢复） |
| 工具状态文件（.mypi/tools/） | Agent（keyed by 工具名） | no_progress/errHits/踩坑——跨 session 存活（消费方写，本模块不判定） |
| 事件总线（EventBus，events.ts） | 实例级 | engine.*/signal.* 透传（零判定）；订阅者异常隔离 |

> 明细见 spec §约束 + §Scope 归属表；改 Scope 必须同步本表 + spec。

## 底座接线状态（审查——开发前必查）

> 底座最重模块：历史教训=实现+测试全绿但未接线，后续遗忘造重复。开发前查下表，接线 ⚠️ 底座先与主 agent 确认（写进 plan）。

| 底座 | 状态 |
|------|------|
| PhaseGuard/FactLog/StateStore/EventBus/state-machine | ✅ 已接线（commands.ts 内部构造，随 OpenHandsClient 消费） |
| trace-recorder | ✅ 已接线（goal-session → traces → judge 证据源） |
| approval.ts / guardrail.ts | ⚠️ 已归档（plan 36 死代码处置——零生产消费方，guardrail LLM 无注入；代码移 `project_develop_docs/archive/2026-08-12-dead-code/`，复用从 archive 取回） |
| approval-gate.ts（approvalGatePatchCode） | ✅ 已接线（plan 35 约束 3 Bash 门控——wrapper + patch 注入；**manual config 下 kimi 产 ask → 壳回调被调 → approval-gate reject Bash**，集成验证铁证 `Tool "Bash" was not run because the approval request was cancelled.`；`_tool_name`/`_layout_reject` 支持 ACP ToolCallUpdate title/raw_input 提取——修复；APPROVAL_GATE_ENABLED=false 可关；曾用名 acp-hook，已改名） |
| tool-state-tracker.ts | ⚠️ 未接线（无实例化；goal 监督候选） |

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**控制命令** → `commands.ts` 类方法 + 状态机合法转换（`validateTransition` 强制；`state-machine.ts` 8 态转换表）
- 新增**transport 端点映射** → `transport-openhands.ts` 方法（壳 REST/WS 取证：`/api/conversations/*` + `/sockets/events/{id}`）
- 新增**事件类型** → `types.ts` TransportEvent / EngineEvent 联合（parseWsEvent 投影 + commands.ts 透传 emit）
- 新增**subagent 骨架** → `run-subagent.ts`（runSubagent 通用调用：会话/任务书/轮询/结论——judge 验证与 serve 监督端点复用，判定语义留消费方）
- 新增**工具** → 消费方（openhands-tools/）MCP 面，**不注册本模块**（computer-use 未注册拍板）
- 审批/判定（no_progress/STUCK/escalate）**上移消费方**——本模块零业务判定（纯适配层）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 状态转换必须走 `validateTransition`（非法转换抛 StateMachineError，禁止手写 if 改状态）
2. FINISHED→run 前先 resetTaskState（IDLE，保留 session_id 复用）；WAITING/STUCK 态 resetTaskState 会清 session_id（防复用死锁）——勿改此语义
3. 会话复用：state 有 session_id → sessionPrompt 复用；无/失败 → sessionNew（fallback 孤儿清理同旧逻辑）
4. transport 错误必须带 `.code`（`ERR_OPENHANDS_CLIENT_TRANSPORT`）——serve 兜底按 .code 透传不吞码
5. connectEventsWs 覆盖旧 WS 前必须 close（App 级 transport 复用防泄漏 + 双事件流污染镜像）；**WS 事件流连接常驻 + 异常断自动重连**（Step 14：会话建立拨通一通到底，onclose 非主动断 → scheduleReconnect 1s 指数退避 ≤30s + onopen 重发 auth——事件流是状态同步/完成信号唯一通道，断连必须自愈；主动关（换会话）置 closingWs 不触发重连）
6. 事件透传原样 emit（engine.*/signal.*），零判定——判定权在消费方 ToolStateTracker
7. 不写用户主目录/盘符硬编码（no-user-path）；路径 env 注入 + 平台回退
8. 错误码 `ERR_OPENHANDS_CLIENT_*` 前缀（COMMAND/TRANSPORT/...）
9. 新增持久化字段 → 双轨写（engine.state 快照 + facts.jsonl 续接），恢复读快照不重放
10. 新增事件类型必须追完整消费链（types.ts 联合 → parseWsEvent 投影 → handleTransportEvent 透传 → 测试）；壳/跨项目事件事实先源码取证（event_service/acp_agent/sockets.py），不凭直觉（坑 68）
11. **ACP 门控测试必须 manual 模式**（kimi mode 决定审批流：manual 产 ask 壳回调被调 / yolo/auto 直接 approve 回调零调用——yolo 实验 ≠ manual 教训）；壳回调收到 ACP `ToolCallUpdate`（title/raw_input，无 name/tool），patch 提取勿用 name/tool（详见 README「ACP 工具门控机制」）

## 文档地图

- spec/design: `specs/modules/openhands-client.md` + `designs/openhands-client.md`（决策表/Scope/终态）
- README: `src/openhands-client/README.md`（外部认知，含底座状态 ⚠️ 标注）
- 审查专家: `.agents/agents/openhandsclient-reviewer.md`；测试: `openhands-client.test.ts` + `transport-openhands.test.ts` + `trace-recorder.test.ts`
