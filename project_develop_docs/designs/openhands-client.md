# Design: openhands-client（读写模型落地 + 模块结构）

> 创建日期: 2026-08-04 07:35
> 场景: `specs/modules/openhands-client.md` 的 HOW——模块结构、读写模型落地、Transport 可插拔后端。壳集成总览（状态机/事件流/大脑介入/审批）见 `designs/computer-use/openhands-shell.md`，本文只写本模块专属设计，不复制壳 design 正文。

## 模块结构

| 文件 | 职责 |
|------|------|
| `types.ts` | 8 状态枚举（对齐 OpenHands 字符串值）、Fact、Command 参数、engine.* 事件、审批决策、ITransport |
| `fact-log.ts` | Fact 日志（JSONL 追加 + seq）——design §5.4.2 轨 2 |
| `state.ts` | 状态快照（autosave）——design §5.4.2 轨 1 |
| `phase.ts` | 相位机（resuming → live）——design §5.4.3 |
| `state-machine.ts` | 8 态转换表 + 校验——spec §3.2 |
| `events.ts` | engine.* 事件发射 + Signal（订阅者异常隔离） |
| `approval.ts` | 审批决策器（白名单/拒绝/升级）——design §9.1 |
| `transport.ts` | ITransport + InMemoryTransport（可插拔骨架） |
| `commands.ts` | OpenHandsClient：8 命令 + 事件消费投影 |
| `index.ts` | 门面 createOpenHandsClient |

## 读写模型落地（design §5.4 关键点）

- **五原语**（kimi rw-model 术语）：Fact（已发生可回放）/ Command（验证→产 Fact）/ View（Fact 折叠，唯一状态载体）/ Signal（易失不落盘）/ Effect（订阅→发 Command）
- **持久化双轨**：快照 `engine.state`（autosave，恢复读它不重放）+ Fact 日志 `engine.facts.jsonl`（JSONL 追加 + seq，审计/对账/可回放）——对齐 OpenHands base_state + EventLog
- **相位机**：resuming（只读快照 + 挂 Fact 日志）→ live；恢复期禁 commit/effect/signal，违规抛错（响声不是静默）
- **Command 纪律**：不持有可折叠状态（状态在 StateStore）；Transport 连接是运行时资源（私有字段）

## Transport（可插拔后端）

`ITransport` 抽象全部外部调用（sessionNew/prompt/cancel/resume/list + approvePermission + onEvent）。**真实后端待接**（design §11 开放问题）：

- openhands-acp-agent-server（REST/WS）——壳调用形态未确认
- kimi ACP（`@agentclientprotocol/sdk`）——configOptions/permission 策略未验证

接入新 Transport 只需实现 `ITransport`，命令层零改动（telemetry 可插拔模式）。

## 设计决策

| # | 决策 | 内容 |
|---|------|------|
| D-读写-1 | 持久化双轨 | 快照 + Fact 日志，恢复读快照不重放（比 kimi 启动折叠更轻） |
| D-读写-2 | 工具调用划分 | 流式 = Signal；终态去重 = Fact |
| D-读写-3 | 信号计算职责 | 确定性信号由工具服务计算，openhands-client 消费判定结果做 STUCK 检测（Effect） |
| D-读写-4 | 相位机 | resuming → live，恢复期禁 Effect/Command/Signal |

## 边界与后续

- 状态/Fact 路径由调用方注入（不硬编码路径）
- MVP 骨架边界：`confirm` 审批放行的 toolCallId 在文本声明升级场景回落 reason（无真实工具调用）；孤儿会话（sessionNew 成功 + prompt 失败）与 fire-and-forget 审批错误在真实 Transport 接入时处理（见 audits）
