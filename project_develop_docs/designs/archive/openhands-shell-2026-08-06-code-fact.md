# Design: computer-use 壳（OpenHands 壳 + openhands-client 消费层 + 大脑介入）——代码事实版

> 创建日期: 2026-08-06 03:31
> 场景: 旧版（2026-08-04 设计稿）已归档 `designs/archive/openhands-shell-2026-08-04.md`——重构后实现已完成，旧稿大量内容与代码脱节（engine 路径已归档、workflow 已迁 goal_doc、pause 已实现、serve 已落地、win-ocr 新增）。**本版以 `src/openhands-client/` 当前代码为事实**（每节锚定代码文件 + 行为），保留已拍板设计语义，去掉已过时的设计稿注记。WHAT/WHY 见 `specs/computer-use/architecture.md`（不复制）。

## 1. 架构角色（代码 header 确认）

| 角色 | 组件 | 代码事实 |
|------|------|---------|
| 壳 = OpenHands | openhands-acp-agent-server（Python，`:8000`） | REST + WS + 静态宿主；管理被管会话（8 态/事件流/审批） |
| 小脑 = kimi agent runtime | `kimi acp`（ACP server 形态，被管 agent） | 语义判断 + 执行上下文记忆；壳内 ACPAgent spawn（`acp_command`） |
| openhands-client = mypi 消费层 | `src/openhands-client/` | 消费壳 REST/WS（`transport-openhands.ts`）；控制面命令（`commands.ts`）；状态机（`state-machine.ts`）；serve 大脑通道（`serve.ts`） |
| 工具服务 | `src/openhands-client/tools/`（MCP stdio server） | screen_* 工具实现（dispatch 编排 + screen-mcp 感知（Paddle/Win32/win OCR）+ layout/digest 确定性信号） |

**关键语义（代码注释原文）**：
- `index.ts`："mypi 侧消费 OpenHands 接口的消费层（壳 = OpenHands，小脑 = kimi acp）"
- `types.ts`："8 状态字符串值对齐 OpenHands ConversationExecutionStatus（state.py），零映射"

### 架构总览

```mermaid
flowchart LR
    subgraph 大脑
        MA["主 agent + 用户<br/>控制面命令 + 决策"]
    end
    subgraph "openhands-client（src/openhands-client/）"
        API["commands.ts 11 命令<br/>state-machine.ts 8 态"]
        TR["OpenHandsTransport<br/>REST/WS client"]
        SR["serve.ts<br/>/api/status · /api/events · /api/command"]
    end
    subgraph "壳（agent-server :8000）"
        OH["会话管理 8 态<br/>事件流 + 审批 + 静态宿主"]
        ACP["ACPAgent<br/>ACP client"]
    end
    subgraph 小脑
        KA["kimi acp<br/>ACP server"]
    end
    subgraph "工具服务（tools/）"
        TOOL["screen_* 工具<br/>dispatch + screen-mcp（Paddle/Win32/win OCR）"]
    end

    MA -->|进程内命令| API
    MA -->|serve 通道| SR
    API --> TR
    TR -->|REST/WS| OH
    OH --> ACP
    ACP -->|ACP JSON-RPC| KA
    KA -->|mcpServers stdio| TOOL
```

## 2. 模块结构（`src/openhands-client/` 代码事实）

| 文件 | 职责 |
|------|------|
| `index.ts` | 门面：`createOpenHandsClient()` 组装（ApprovalPolicy + Transport + OpenHandsClient）；导出全部公开类型/CLI/serve/工具服务管控 |
| `types.ts` | 核心类型：8 状态枚举（`Status`/`EXECUTION_STATUSES`）、`Fact`/`SignalEvent`/`EngineEvent`、`TransportEvent`、`StateSnapshot`、`RunOptions`/`ResumeOptions`、`ApprovalDecision`、`ITransport` 接口 |
| `commands.ts` | 控制面命令（11 个：run/resume/pause/interrupt/confirm/abort/finish/fork/navigate/cleanup/status）——`OpenHandsClient` 类 |
| `state-machine.ts` | 8 态状态机：`TRANSITIONS` 转换表（代码强制，LLM 不参与）+ `validateTransition`/`canTransition`/`StateMachineError` |
| `state.ts` | `StateStore`：状态快照读写（`.run/engine.state`，autosave） |
| `fact-log.ts` | `FactLog`：Fact 日志（`.run/engine.facts.jsonl`，追加 + seq） |
| `phase.ts` | `PhaseGuard`：相位机（resuming → live，恢复期禁 Effect/Signal/Commit） |
| `events.ts` | `EventBus`：引擎事件/信号事件分发（onEngine/onSignal） |
| `approval.ts` | `ApprovalPolicy`：工具面审批决策器（白名单 approve_always / 非白名单 reject / escalate） |
| `transport.ts` | `InMemoryTransport`：测试/骨架 ITransport 实现 |
| `transport-openhands.ts` | `OpenHandsTransport`：真实壳的 REST/WS client（端点映射见 §4） |
| `mcp-config.ts` | MCP server 配置解析（mcpServers → 壳 agent_settings.mcp_config） |
| `tool-service.ts` | screen 工具服务进程管控（spawn/stop/pid/alive） |
| `trace-recorder.ts` | trace 记录（span.duration/status/感知质量，策略迭代闭环输入） |
| `review.ts` | （复盘相关） |
| `serve.ts` | 大脑介入 HTTP 通道：GET /api/status、GET /api/events（长轮询）、POST /api/command |
| `cli.ts` / `cli-main.ts` | CLI 壳（openhands-client 控制面命令行） |
| `tools/` | screen 工具服务（§9） |

## 3. 状态机（`state-machine.ts` 代码事实）

**8 态枚举**（`types.ts`）：`idle/running/paused/waiting_for_confirmation/finished/error/stuck/deleting`（`Status` 大写别名：IDLE/RUNNING/PAUSED/WAITING/FINISHED/ERROR/STUCK/DELETING）。

**转换表**（`TRANSITIONS`，代码逐边）：

| from | to |
|------|-----|
| idle | running, deleting |
| running | finished, waiting, stuck, error, paused, deleting |
| paused | running, deleting |
| waiting_for_confirmation | running, idle, finished, deleting |
| finished | running, idle, deleting |
| error | running, deleting |
| stuck | running, idle, finished, deleting |
| deleting | （终态） |

**语义要点**（代码注释原文）：
- 转换由代码强制，LLM 不参与
- 扩展边：`STUCK→FINISHED`（大脑中止收尾，spec §3.5 拍板）、`WAITING→FINISHED`（升级点中止收尾，卡点 2.2；WAITING 场景 finish 拒绝挂起确认）
- `FINISHED→RUNNING`（Stop hook 拒绝停止）；`FINISHED/STUCK→IDLE`（新消息重置接新任务）；`任意→DELETING`（cleanup 删除窗口）

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> running: run
    running --> finished: 阶段 E 完成
    running --> waiting_for_confirmation: escalate（升级）
    running --> stuck: no_progress 检测
    running --> error: 超时/崩溃
    running --> paused: pause / interrupt
    paused --> running: resume
    waiting_for_confirmation --> running: confirm / resume
    waiting_for_confirmation --> finished: finish（拒绝挂起确认）
    waiting_for_confirmation --> idle: abort
    stuck --> running: resume
    stuck --> finished: finish（自研边）
    stuck --> idle: abort
    finished --> running: 新消息（Stop 拒绝停止）
    finished --> idle: 重置接新任务
    error --> running: resume
    idle --> deleting: cleanup
    running --> deleting: cleanup
    deleting --> [*]
```

## 4. Transport 接入（`transport-openhands.ts` 代码事实）

**ITransport 方法 → 壳 REST/WS**（源码取证，mock 单测锁定）：

| ITransport | 壳调用 | 说明 |
|------------|--------|------|
| `sessionNew` | `POST /api/conversations` | workspace LocalWorkspace + agent_settings（agent_kind acp + acp_command kimi + mcp_config）+ confirmation NeverConfirm + stuck_detection |
| `sessionPrompt` | `POST /api/conversations/{id}/events` | `SendMessageRequest{role:user, content, run:true}`——一次完成发消息+触发 loop |
| `sessionCancel` | `POST /api/conversations/{id}/interrupt` | 立即打断 |
| `sessionResume` | `POST /api/conversations/{id}/run` | 空 body，对既有会话 run = resume |
| `sessionList` | `GET /api/conversations/search` | 分页 {items, next_page_id} |
| `approvePermission` | `POST /api/conversations/{id}/events/respond_to_confirmation` | {accept, reason} |
| `sessionFork` | `POST /api/conversations/{id}/fork` | ForkConversationRequest{from_event_id?}——null=整拷贝 |
| `sessionNavigate` | `POST /api/conversations/{id}/navigate` | NavigateConversationRequest{event_id}——就地 re-root |
| `onEvent` | WS `/sockets/events/{id}` | 首消息 auth，之后事件映射 |
| `close` | `DELETE /api/conversations/{id}` + 关 WS | cleanup 删除窗口 |

**WS 事件 → TransportEvent 映射**（`types.ts`）：

| 壳 WS 事件 | TransportEvent kind |
|-----------|--------------------|
| ConversationStateUpdateEvent | `state_update`（engine.state 镜像增量输入） |
| ACPToolCallEvent（start/progress/terminal） | `tool_call_start/progress/terminal`（terminal 含 no_progress 确定性信号） |
| AgentMessageChunkEvent | `agent_message_chunk` |
| UsageEvent | `usage` |
| 审批转出 | `request_permission` |
| （小脑完成汇报） | `observation`（tool_name + text） |

**RunOptions 事实**（`types.ts`）：`workflowRef` / `instruction` / `model`（快模型，默认 deepseek-v4-flash 级——卡点 2.5b：推理模型分钟级不适用小脑）/ `sessionMode`（yolo，工具自动批准+可提问）/ `workDir`（AGENTS.md 角色注入目录）/ `mcpServers`（screen 工具服务转发）。

## 5. 控制面命令（`commands.ts` 代码事实，11 个）

| 命令 | 状态转换 | 语义（实现要点） |
|------|---------|-----------------|
| `run` | IDLE→RUNNING | 清场 → sessionNew（agent = ACPAgent + kimi acp + mcpServers）→ sessionPrompt 注入 workflow → 记 session_id |
| `resume` | PAUSED/WAITING/STUCK/ERROR→RUNNING | sessionResume + sessionPrompt（--instruction 大脑指令） |
| `pause` | RUNNING→PAUSED | **已实现**（旧版"暂不实现"过时）——温和暂停（等当前工具调用收尾 ≤15s） |
| `interrupt` | RUNNING→PAUSED | 立即打断（含 mid-LLM） |
| `confirm` | WAITING→RUNNING | approvePermission（approve_once）+ sessionResume + 注入指令 |
| `abort` | STUCK/WAITING→IDLE | sessionCancel + 弃会话 + 重置状态 |
| `finish` | STUCK/WAITING→FINISHED | 自研决策边：记录中止原因；WAITING 场景拒绝挂起确认（对齐 reject_pending_actions） |
| `fork` | 无（平行会话） | sessionFork（fromEventId 可选）——STUCK 第三张牌 |
| `navigate` | 任意→回退 HEAD | sessionNavigate——就地 re-root，上下文 = active branch |
| `cleanup` | 任意→IDLE | cancel + 关 WS + kill 残留兜底（DELETING 归壳） |
| `status` | 无 | 读本地快照 + 会话信息 |

**事件订阅**：`onEngine(handler)` / `onSignal(handler)`（EventBus）——大脑/主 agent 实时感知通道。

## 6. 读写模型（`types.ts` + `fact-log.ts` + `phase.ts` + `state.ts` 代码事实）

**五原语映射**（kimi rw-model 术语，`types.ts` Fact/SignalEvent 注释）：

| 原语 | 代码实例 |
|------|---------|
| Fact（已发生可回放） | `Fact` union：state.transition / escalate / stage_report / tool_call / output / resume.instructed——落盘 `engine.facts.jsonl`（`fact-log.ts`，追加 + seq） |
| Command | `commands.ts` 11 命令——验证/决策→commit Fact→副作用 |
| View（Fact 折叠唯一状态） | `StateSnapshot`（`types.ts`）：execution_status/session_id/workflow_ref/stage/checkpoint/escalation/updated_at——落盘 `engine.state`（`state.ts` autosave） |
| Signal（易失不落盘） | `SignalEvent`：signal.tool_progress / signal.usage / signal.activity |
| Effect（live-only） | 超时/崩溃/no_progress STUCK 检测（消费工具服务判定）——`phase.ts` 相位机强制恢复期禁 Effect |

**持久化双轨**：轨 1 快照（`engine.state` JSON autosave）+ 轨 2 Fact 日志（`engine.facts.jsonl` JSONL 追加）；恢复读快照不重放（对齐 OpenHands base_state + EventLog）。

**相位机**（`phase.ts`）：`resuming`（读快照+挂 Fact 日志，禁 Effect/Signal/Commit）→ `live`（全开）；恢复期违规抛错（PhaseError）。

## 7. 事件流（`types.ts` EngineEvent + `events.ts` 代码事实）

| 事件 | 触发 | 载荷 |
|------|------|------|
| `engine.state` | 状态转换 | {from, to, at} |
| `engine.upgrade` | 进入 WAITING/STUCK | {level 1\|2\|3, state, reason, stage, context} |
| `engine.tool_call` | 工具调用 | {tool_call_id, tool_name, status, raw_input, raw_output} |
| `engine.stage_report` | 阶段上报 | {stage, result, detail, next} |
| `engine.output` | 最终结论 | {status done\|blocked, detail} |

> 事件名前缀 `engine.*` 为历史命名（继承自早期"引擎"设计）——由 openhands-client 发出，与已归档 `engine.ts` 无关（归档后更无混淆）。

## 8. 大脑介入通道（`serve.ts` 代码事实）

| 端点 | 用途 |
|------|------|
| `GET /api/status` | 状态快照（无副作用） |
| `GET /api/events?after=<seq>&timeout=<ms>` | 事件长轮询（Fact 增量信号）——escalate→WAITING 的 engine.upgrade 落盘可读 |
| `POST /api/command {name, args}` | 控制面命令（决策矩阵：resume --instruction / finish / abort / navigate...） |

**大脑介入决策矩阵**（主 agent 决策）：

| 状态 | 决策 | 命令 |
|------|------|------|
| WAITING | 给指令续跑 | resume --instruction |
| WAITING/STUCK | 中止收尾 | finish |
| WAITING/STUCK | 放弃重置 | abort |
| STUCK | 回退换分支 | navigate <event_id> |
| RUNNING | 暂停 | pause / interrupt |
| PAUSED | 恢复 | resume |

**介入时序（升级 → 决策 → 执行）**：

```mermaid
sequenceDiagram
    participant 小脑 as 小脑 kimi acp（ACP server）
    participant 壳 as 壳 agent-server（ACPAgent）
    participant MA as openhands-client
    participant 主 as 主 agent（决策）
    participant 用 as 用户

    小脑->>壳: escalate / 工具事件（ACP session/update 反向推送）
    壳->>MA: 状态转换 + 事件（WS /sockets/events/{id}）
    MA->>MA: RUNNING→WAITING / STUCK（写 engine.state）
    MA->>主: engine.upgrade {level, state, reason, stage}
    主->>主: 决策（看 escalation 上下文）
    主->>用: 需用户拍板时转达
    用-->>主: 指令
    主->>MA: resume --instruction / finish / abort / navigate（serve /api/command）
    MA->>壳: 对应 REST 端点（run / interrupt / respond_to_confirmation / fork / navigate）
    壳->>小脑: session/prompt 注入指令 / respond_to_confirmation 放行
    小脑->>壳: stage_report / done / blocked
    壳->>MA: 阶段事件 / 结论事件
    主->>用: 转达结论 + 证据
```

## 9. tools 层（`src/openhands-client/tools/` 代码事实）

| 文件 | 职责 |
|------|------|
| `entry.ts` | screen 工具服务 MCP stdio 入口（小脑经壳 mcpServers 转发调用） |
| `dispatch.ts` | screen_* 编排（经 `NuphusBridge.call`（ScreenMcpBridge 兼容类名）调自研 screen-mcp `screen_*`，不外露；digest 感知 + 节流 + 布局） |
| `nuphus.ts` | **ScreenMcpBridge 实现**（2026-08-05 S11 替换：类名/错误码保留兼容；spawn 自研 screen-mcp：Paddle v6 批量推理 + Win32 FFI + win OCR 双通道；desktop_* → screen_* 映射表 TOOL_MAP） |
| `win-ocr.ts` / `win-ocr.py` | **Windows 原生 OCR 通道**——英文/文件名以 Windows OCR 为准、中文以自研 Paddle v6（screen-mcp）为准，合并进 digestPerceive |
| `digest.ts` | 确定性信号 digest（no_progress/content_changed/errHits/指纹）——`screen_perceive` 一体化 |
| `layout.ts` | 布局/清遮挡（win32-place 原语 + window-facts 确认） |
| `mcp-client.ts` / `server.ts` | 手写 MCP 最小 stdio 子集（零依赖，显式抉择，设计决策见旧版 §10.1 归档） |
| `throttle.ts` / `timeout.ts` | 鼠标节流 / 超时预算 |
| `types.ts` | 工具类型（ToolCall/CmdResult/PerceiveResult 等） |

> **D7（nuphus → screen-mcp）已完成（2026-08-05 S11 + 2026-08-06 残留清理）**：`nuphus.ts` 已是 ScreenMcpBridge（保留类名/错误码兼容，spawn 自研 screen-mcp）；package.json 依赖 / config.toml / smoke 脚本残留已清（plan computer-use-nuphus-cleanup）。

## 10. 已实现 vs 待办（对照代码）

**已实现**（代码事实）：11 命令 + 状态机 + 双轨持久化 + serve 通道 + 真实壳 transport + 工具服务（含 win-ocr 双通道）+ trace-recorder + 大脑闭环（goal_doc 无状态大脑，坑 1-3）。

**待办/登记**：
- D4 mypi hook 可阻断化（阶段 2 终态，远期）
- brain-dashboard 观测面板（spec/design/plan 已写，未实现——见 `brain-dashboard.md`）
- 工具白名单前缀：`mcp__screen-tools__`（e2e 驱动 mcpConfig 实证），`CreateOpenHandsClientOptions.allowPrefixes` 配置化

## 11. 外部依赖（当前运行时）

| 依赖 | 谁提供 | 说明 |
|------|--------|------|
| 壳 agent-server :8000 | 主 agent（disable_timeout，坑 45） | REST/WS/静态宿主 |
| kimi acp | kimi CLI（用户级） | 壳内 ACPAgent spawn |
| screen-mcp（自研） | 工具服务子进程（`built-in-cli/screen-mcp/bin/screen-mcp.js`） | Paddle v6 + Win32 FFI + win OCR 双通道（nuphus 已弃用，2026-08-06 清理残留） |
| 主 agent CronManager | kimi 引擎 | 大脑心跳兜底（坑 47，subagent 无） |
