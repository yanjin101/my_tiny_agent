# Plan: computer-use openhands-client 核心（数据层 + 状态机 + 控制面命令）

> 创建日期: 2026-08-04 07:45
> 场景: computer-use 新架构（壳 = OpenHands + openhands-client 消费层 + 小脑 = kimi acp）spec/design 定稿后，实现 openhands-client 模块**核心骨架**——不依赖未决架构点（OpenHands 集成形态/ACP 细节）的数据层与控制面，真实 OpenHands/ACP 集成经 Transport 接口后续接入。
> 状态：已完成（2026-08-04；单测 23 个全过 + tsc + check 18 项 0 错误。真实 Transport 由 `computer-use-openhands-transport.md` 接续，已实现 mock 单测锁定契约）
> 关联 spec: `project_develop_docs/specs/computer-use/architecture.md`
> 关联 design: `project_develop_docs/designs/computer-use/openhands-shell.md`（§5.4 读写模型 + §4 控制面命令 + §7 事件流 + §9.1 审批）

## 变更范围

**新增**（`openhand_service/`）：

| 文件 | 内容 |
|------|------|
| `types.ts` | 8 状态枚举（对齐 OpenHands 字符串值）、Fact 类型、Command 参数、engine.* 事件类型、审批决策类型、ITransport 接口 |
| `fact-log.ts` | Fact 日志（JSONL 追加 + seq + 读）——design §5.4.2 轨 2 |
| `state.ts` | StateStore 快照（autosave）——design §5.4.2 轨 1 |
| `phase.ts` | 相位机（resuming/live，恢复期禁 commit/effect/signal）——design §5.4.3 |
| `state-machine.ts` | 8 态转换表 + 转换校验——spec §3.2 |
| `events.ts` | engine.* 事件发射 + 订阅（Fact commit → 事件投影）——design §7 |
| `approval.ts` | 审批决策器（白名单 approve_always / reject / 升级）——design §9.1 |
| `transport.ts` | ITransport 接口 + InMemoryTransport（测试/骨架用，真实后端待接） |
| `commands.ts` | OpenHandsClient：8 命令（run/resume/pause/interrupt/confirm/abort/finish/cleanup/status）——design §4 |
| `index.ts` | 门面（createOpenHandsClient） |
| `README.md` | 模块说明（结构/读写模型/Transport 待接） |
| `openhands-client.test.ts` | 单元测试 |

**修改**：`test/run-all.ts`（注册 openhands-client 测试）

**不改动**（受开放问题阻塞，后续阶段）：
- 真实 openhands-acp-agent-server 集成（REST/WS 消费，开放问题：壳调用形态未确认）
- 真实 kimi ACP 连接（`@agentclientprotocol/sdk` 依赖引入，开放问题：configOptions/permission 策略未验证）
- screen 工具服务提取（design §10，开放问题 10：落点未定）
- CLI 壳（bin/computer-use.js 改造，依赖上述集成）

## 前置条件

- [x] spec 已确认（`specs/computer-use/architecture.md`，D1-D5 + §3 状态机）
- [x] design 已确认（`designs/computer-use/openhands-shell.md`，含 §5.4 读写模型——用户拍板四项决策 D-读写-1~4）

## 分步执行

### Step 1: types.ts（先类型后实现，硬规则）
- 文件：`openhand_service/types.ts`
- 改动：`ExecutionStatus` 8 枚举（字符串值对齐 OpenHands：`idle/running/paused/waiting_for_confirmation/finished/error/stuck/deleting`）；`Fact` 判别联合（`state.transition`/`escalate`/`stage_report`/`tool_call`/`output`/`resume.instructed`）；`Command` 参数类型；`EngineEvent` 判别联合（engine.state/upgrade/tool_call/stage_report/output）；`ApprovalDecision`（approve_always/approve_once/reject/escalate）；`ITransport` 接口（sessionNew/prompt/cancel/resume/list/close + 事件回调）
- 验证：类型可编译（tsc --noEmit）

### Step 2: fact-log.ts（Fact 日志，design §5.4.2 轨 2）
- 文件：`openhand_service/fact-log.ts`
- 改动：`FactLog` 类——append（JSONL 追加，seq 进程内单调递增）、readAll（从磁盘读）、readFrom(seq)；目录由构造参数注入（不硬编码路径）；大载荷 offload 字段支持
- 验证：单测（append 后 readAll 一致、seq 递增、追加到已有文件）

### Step 3: state.ts（快照，design §5.4.2 轨 1）
- 文件：`openhand_service/state.ts`
- 改动：`StateSnapshot` 接口（version/execution_status/session_id/workflow_ref/stage/checkpoint/escalation/updated_at）；`StateStore` 类——load（读文件，无则返回初始）、save（autosave，变更即写）、批量写一次；目录由构造注入
- 验证：单测（save 后 load 一致、初始状态、autosave）

### Step 4: phase.ts（相位机，design §5.4.3）
- 文件：`openhand_service/phase.ts`
- 改动：`Phase`（resuming/live）；`PhaseGuard`——assertCanCommit（resuming 抛错）、assertCanEmitSignal、assertCanRunEffect（resuming 不运行）；`enterLive()` 一次（resuming→live）
- 验证：单测（resuming 期 commit/signal/effect 抛错，live 期放行）

### Step 5: state-machine.ts（状态转换表，spec §3.2）
- 文件：`openhand_service/state-machine.ts`
- 改动：`TRANSITIONS` 表（`IDLE/PAUSED/ERROR/STUCK→RUNNING`、`RUNNING→FINISHED/WAITING/STUCK/ERROR/PAUSED`、`WAITING→RUNNING`、`FINISHED→RUNNING`（Stop 拒绝）/`FINISHED→IDLE`（重置）、`STUCK→IDLE`（重置）、`任意→DELETING`、扩展边 `STUCK→FINISHED`）；`validateTransition(from,to)`；`applyTransition(state,to,at)` → 新状态 + Fact
- 验证：单测（合法/非法转换矩阵 + 扩展边 + DELETING 任意态）

### Step 6: events.ts（事件发射，design §7）
- 文件：`openhand_service/events.ts`
- 改动：`EventBus`——subscribe(handler)/emit(event)；Fact commit 后由调用方投影 engine.* 事件（state→engine.state、escalate→engine.upgrade、tool_call→engine.tool_call 等）；Signal（易失，只发不落盘）
- 验证：单测（订阅收到事件、Signal 不落盘）

### Step 7: approval.ts（审批决策器，design §9.1）
- 文件：`openhand_service/approval.ts`
- 改动：`ApprovalPolicy`——白名单（approve_always，session 级 allow 规则）/ 非白名单 reject / 需大脑确认 escalate；`decide(toolName)` → ApprovalDecision；escalate 决策后 approve_once/reject
- 验证：单测（白名单/非白/升级三路）

### Step 8: transport.ts（可插拔后端，telemetry 模式）
- 文件：`openhand_service/transport.ts`
- 改动：`ITransport` 实现侧——`InMemoryTransport`（记录调用序列、预置响应，测试/骨架用）；真实 OpenHands/ACP Transport 待集成形态确认后实现（开放问题）
- 验证：单测（调用记录、预置响应）

### Step 9: commands.ts（控制面命令，design §4 + §5.4.4）
- 文件：`openhand_service/commands.ts`
- 改动：`OpenHandsClient` 类——8 命令（run/resume/pause/interrupt/confirm/abort/finish/cleanup/status）：验证（相位 + 当前状态合法转换）→ commit Fact（state.transition 等）→ 经 Transport 副作用（ACP 调用）→ 返回结果（含当前状态快照，写回声）；不持有可折叠状态（状态在 StateStore/View）；运行时资源（Transport 连接）私有字段
- 验证：单测（run 全链路：IDLE→RUNNING + Fact 落盘 + Transport 收到 sessionNew；非法状态命令报错）

### Step 10: index.ts（门面）
- 文件：`openhand_service/index.ts`
- 改动：`createOpenHandsClient(options)`（注入 dir/transport/approval 白名单）→ OpenHandsClient；导出类型
- 验证：编译 + 集成单测（create 后用 run/status）

### Step 11: README.md（模块说明）
- 文件：`openhand_service/README.md`
- 改动：模块定位（消费 OpenHands 接口的层）、结构、读写模型（五原语/双轨/相位机）、Transport 待接说明（开放问题）
- 验证：doc-completeness（check）

### Step 12: 测试注册 + 全量验证
- 文件：`openhand_service/openhands-client.test.ts` + `test/run-all.ts`
- 改动：按现有 test(name,fn)/run() 模式写单测（覆盖 Step 2-9）；run-all.ts 注册 `await import("../openhand_service/openhands-client.test.ts")`
- 验证：`npx tsx test/run-all.ts` 全过

### Step 13: 规范验证
- 验证：`npm run check` 全过（module-structure 强制 types.ts；tree-consistency 项目树；doc-completeness README）

## 验证（闭环：检查所有原始目标）

1. 状态机：8 态转换合法/非法校验正确（spec §3.2 全部边）
2. 相位机：resuming 期禁 commit/effect/signal，违规抛错（design §5.4.3）
3. 持久化双轨：Fact 日志追加可回放 + 快照 autosave 可恢复（design §5.4.2）
4. 命令流：8 命令验证→commit→Transport 副作用→写回声（design §4/§5.4.4）
5. 审批决策器：白名单/拒绝/升级三路（design §9.1）
6. 事件流：engine.* 事件投影 + Signal 不落盘（design §7）
7. `npm run check` 18 项 + `npx tsx test/run-all.ts` 全过

## 回滚方案

- 全部为新增文件 + 1 处 run-all.ts 追加——删除 `openhand_service/` 目录 + 还原 run-all.ts 注册行即可
- 不改动任何现有功能代码，无行为回归风险

## 风险与后续

- **Transport 为接口 + InMemory 实现**：真实 openhands-acp-agent-server / kimi ACP Transport 依赖开放问题解决（壳调用形态、`@agentclientprotocol/sdk` 版本、configOptions/permission 策略），后续阶段接入——接口已按 design §3 命令集定义，接入不改命令层
- 状态文件 `.run/engine.state` / Fact 日志 `.run/engine.facts.jsonl` 路径由调用方注入（模块不硬编码路径）
