# openhands-client WS 事件流可靠性（连接常驻 + 自动重连 + 状态权威源）

> 创建日期: 2026-08-14 23:30
> 场景: plan 53 第九轮端到端复测卡死（pit89）——brain-link 订阅小脑事件流的 WS 异常断开后无自动重连，本地镜像 engine.state 停在 running（滞后），dispatchSingleAction 误判"动作在途"吞掉大脑下发动作（cu_act completed 但小脑没收到）。用户拍板方向："断了是没错 但就不应该关 就好像打电话 你帮一个人解决问题 要说一句话挂一次电话吗"——事件流连接应常驻（一通到底），异常断开自动重拨。

## 业务场景

openhands-client transport 的 WS 事件流订阅（`/sockets/events/{id}`）是大小脑闭环的状态同步 + 完成信号唯一通道。当前实现把连接管理放在"每次操作时检查"（ensureEventsWs 随 sessionNew/sessionPrompt 调用），且 `ws.onclose` 只清引用不重连——WS 异常断开后事件流永久沉默，本地镜像（由 WS state_update 驱动）滞后，消费方状态判断失真。目标：**WS 连接常驻（会话建立时拨通，一通到底）+ 断线自动重拨（指数退避）**，状态判断以壳实时为权威，本地镜像降级为纯镜像。

## 功能范围

### 什么要做

1. **WS 连接常驻**：会话事件流订阅 = 会话建立时拨通一次，之后所有步骤（run/注入/动作）共享该连接，不随每次操作反复检查/重建；transport 生命周期 = 连接生命周期（App 级复用语义不变，但连接建立后常驻直至换会话/进程结束）
2. **断线自动重连**：`ws.onclose` 触发延迟重连（1s 起步，指数退避，上限 30s；按引用判断防旧 WS close 误触发；重连成功重发 auth 帧）——事件流断连自愈，状态同步/完成信号不永久丢失
3. **状态权威源 = 壳实时**：消费方状态判断（dispatchSingleAction 的小脑状态分支）改查壳实时 execution_status（`GET /api/conversations/{id}`，新增 sessionGet 封装），不再依赖可能滞后的本地镜像 engine.state
4. **本地镜像降级**：engine.state 仅作镜像（run 后状态同步仍靠 WS state_update 写入），不参与消费方分支决策

### 什么不做（Out of Scope）

- 不改造壳（agent-server）：sockets.py 已证明壳只在客户端断开时结束订阅、run 结束不主动关 WS——可靠性问题在消费侧，壳无需改
- 不做多会话聚合订阅：保持 per-session 订阅（每会话一个 WS，App 级 transport 复用时换会话关旧建新语义保留——防事件串线）
- 不改变事件加工/注入/hook 判定逻辑（brain-link 的 detectCompleteSignal/injectBrain/节流熔断原样）
- 不引入新外部依赖（Node 全局 WebSocket 已满足）
- 不做 WS 消息丢失补偿（断连期间的丢失事件由查询兜底：cu_trace/e2e_events 拉壳历史）

## 约束

- 连接生命周期语义：App 级 transport 复用（agent.md 已登记），WS 连接常驻但**换会话必须关旧建新**（防旧会话事件污染新会话镜像——现有纪律 5 保留）
- 重连期间事件丢失可接受（消费方查询兜底），但**不得静默吞下发动作**（cu_act completed 必须真实到达小脑）
- 状态判断以壳实时为准：新增 sessionGet（`GET /api/conversations/{id}`）为确定性检查，不引入 LLM/轮询
- 错误码延续 `ERR_OPENHANDS_CLIENT_TRANSPORT` 前缀

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 连接常驻 | **WS 事件流订阅 = 会话建立时拨通一次，一通到底**（跨步骤共享，不随操作检查/重建） | "就好像打电话 你帮一个人解决问题 要说一句话挂一次电话吗"——2026-08-14 用户拍板：连接不该随交互反复关/建；当前 ensureEventsWs 每次操作检查 = 脆弱模式 | §功能范围 1 |
| 断线自动重连 | **ws.onclose → 延迟重连（1s+指数退避≤30s，重发 auth）** | "断了是没错 但就不应该关"——异常断开可接受，但必须自动重拨；当前 onclose 只清引用 = 电话断了不拨回去（pit89 坑 A） | §功能范围 2 |
| 状态权威源 | **消费方状态判断 = 壳实时（sessionGet `GET /api/conversations/{id}`）**，本地镜像不参与分支决策 | pit89 坑 B：dispatchSingleAction 读本地镜像（WS 断 → 镜像滞后 → running 误判 → 吞下发动作）；交接笔记既有经验"本地镜像可能滞后——用 curl 查壳实时" | §功能范围 3 + 4 |
| 壳不改 | **壳（agent-server）零改动**——sockets.py 实证壳不主动关 WS（订阅循环只在 WebSocketDisconnect 退出），问题全在消费侧 | "断了是没错"——壳行为正确，修消费侧可靠性 | §Out of Scope |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **transport 重连单测**（transport-openhands.test.ts）：模拟 WS onclose → 断言延迟重连触发（1s 起步）+ 重连 onopen 重发 auth + 事件恢复；旧 WS close 不误触发（按引用判断）
- **sessionGet 单测**（transport-openhands.test.ts）：`GET /api/conversations/{id}` 请求/响应映射断言
- **dispatchSingleAction 状态源单测**（brain-link.test.ts）：mock sessionGet 返回壳实时（finished）→ 走 run 注入分支（不再因镜像 running 走 RUNNING 分支）
- **端到端复测**（最高接缝）：e2e_spawn computer use goal → 第 2 步真正下发小脑执行 → 闭环推进到结论 JSON errHits 非空

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 连接生命周期 | 每次操作检查（现状 ensureEventsWs）/ 会话建立时拨通常驻 | 拨通常驻 | 现状 = 每次 sessionNew/sessionPrompt 检查连接，脆弱；用户："说一句话挂一次电话吗"——一通到底才是正确语义 |
| 2 | 断线处理 | 只清引用（现状）/ 延迟自动重连 | 自动重连 | 事件流是状态同步/完成信号唯一通道，断了必须自愈；用户："断了是没错 但就不应该关" |
| 3 | 状态权威源 | 本地镜像 engine.state（现状）/ 壳实时 sessionGet | 壳实时 | pit89 坑 B 实证：镜像滞后 → 误判 → 吞动作；壳是唯一权威（交接笔记既有经验） |
| 4 | 修壳还是修消费侧 | 改 agent-server WS 生命周期 / 消费侧自愈 + 壳实时查询 | 消费侧自愈 | 壳行为正确（不主动关）；改壳 = 外部项目侵入 + 升级负担；消费侧重连 + 壳实时查询 = 自包含 |

## 接口定义

### transport 新增（openhands-client）

```
SessionOps.sessionGet(sessionId) → { execution_status: string, ... }   # GET /api/conversations/{id}
transport.onclose → 延迟重连（retryMs 1s→2s→4s→…≤30s，onopen 重发 auth）
```

### brain-link 消费方

```
dispatchSingleAction 状态判断：c.status()（本地镜像）→ sessionOps.sessionGet(壳实时)
  壳实时 = finished/idle → run 注入分支；running → 返回快照（动作在途，等完成信号）
```

## 成功标准

- [ ] WS 连接会话建立时拨通，跨步骤常驻（单测断言：同会话多操作不重建连接）
- [ ] WS 异常断开 → 自动重连（1s+指数退避≤30s）→ 事件流恢复 + auth 重发（单测断言）
- [ ] dispatchSingleAction 状态判断改查壳实时（sessionGet）——镜像滞后不再吞下发动作（单测 + 端到端）
- [ ] 本地镜像 engine.state 保留（镜像语义），不参与分支决策
- [ ] 端到端复测：e2e_spawn computer use goal → 大脑逐动作驱动小脑（第 2 步真正下发）→ 结论 JSON errHits 非空
- [ ] npm run check --strict / npm test / npm run verify 全绿

## 待办/开放问题

- WS 断连的物理原因未定位（第九轮 22:58:10-13 之间异常断）——重连自愈后不再阻塞，物理原因可后续抓壳日志补查
- 重连期间的事件补偿：明确走查询兜底（cu_trace/e2e_events），不做 WS 内补偿（登记为已知限制）
