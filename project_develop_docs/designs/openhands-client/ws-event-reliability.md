# openhands-client WS 事件流可靠性 — Design（目标终态）

> 创建日期: 2026-08-14 23:45
> 场景: 对应 spec `project_develop_docs/specs/openhands-client/ws-event-reliability.md`（plan 53 第九轮卡死根治：WS 常驻 + 自动重连 + 状态权威源）。本文件描述目标终态（连接生命周期 + 状态权威源改造），无过程标记。

## 目标终态

**WS 事件流订阅 = 会话建立时拨通一次，一通到底**（电话类比：不随交互关/建）；异常断开**自动重拨**（1s 指数退避 ≤30s，重发 auth）；消费方状态判断**以壳实时为权威**（sessionGet），本地镜像 engine.state 仅作镜像不参与分支决策。

## 类型先行（types.ts 单一事实源）

```ts
// SessionOps 新增（transport 直通）
sessionGet(sessionId: string): Promise<ShellSessionState>;
// ShellSessionState = { execution_status: ExecutionStatus; session_id: string | null; ... }
//   ← GET /api/conversations/{id} 响应投影（壳权威状态）
```

```ts
// transport 内部新增（连接生命周期管理）
private ws: WebSocket | null;          // 当前连接（保持）
private wsSessionId: string | null;    // 当前连接归属会话（保持）
private closingWs: boolean;            // 主动关闭标志（换会话 close 时置位，防误触发重连）
private reconnectAttempts: number;     // 指数退避计数（1s→2s→…≤30s）
private reconnectTimer: ReturnType<typeof setTimeout> | null;
private scheduleReconnect(sessionId: string): void;   // onclose 异常断 → 延迟重连
```

## 架构图（连接生命周期）

```mermaid
stateDiagram-v2
    [*] --> 已建立: 会话建立 sessionNew<br/>connectEventsWs 拨通
    已建立 --> 事件流推送: 壳发布事件<br/>（跨步骤常驻，不关）
    已建立 --> 异常断开: ws.onclose<br/>（非主动关闭）
    异常断开 --> 延迟重连: scheduleReconnect<br/>1s 指数退避 ≤30s
    延迟重连 --> 已建立: connectEventsWs<br/>onopen 重发 auth
    异常断开 --> 已建立: 重连成功
    已建立 --> [*]: 换会话/进程结束<br/>主动 close（closingWs=true 不重连）
```

## 时序图（异常断 → 自动重连 → 事件恢复）

```mermaid
sequenceDiagram
    participant T as transport<br/>transport-openhands.ts
    participant S as 壳 agent-server<br/>sockets.py
    participant C as 消费方<br/>brain-link

    T->>S: connectEventsWs（拨通，auth）
    S-->>T: 事件流推送（跨步骤常驻）
    S--xT: WS 异常断开（onclose）
    T->>T: closingWs=false → scheduleReconnect(1s)
    T->>S: 重连 connectEventsWs（指数退避，重发 auth）
    S-->>T: 事件流恢复
    T-->>C: 状态同步/完成信号续上
```

## 时序图（dispatchSingleAction 状态源改壳实时）

```mermaid
sequenceDiagram
    participant B as 大脑 cu_act
    participant D as dispatchSingleAction<br/>brain-link.ts
    participant L as 本地镜像 engine.state
    participant S as 壳 GET /api/conversations/{id}
    participant C as 小脑会话

    B->>D: cu_act {tool, args}
    D->>L: 读本地 session_id（仅取会话 id，不取状态）
    D->>S: sessionGet(session_id)（壳权威 execution_status）
    alt 壳 finished / idle
        D->>C: run 注入单动作（maxIterations:1）
    else 壳 running
        D-->>B: 返回快照（动作在途，等完成信号）
    else 壳 paused / waiting / stuck / error
        D->>C: resume 续跑注入
    end
```

## 边界与依赖

### 依赖（单向）

- transport → 壳 REST（`GET /api/conversations/{id}`，会话详情端点已存在——之前 e2e 复测 curl 实证可用）
- brain-link dispatchSingleAction → sessionOps.sessionGet（transport 直通）
- 本地镜像 engine.state：仍由 WS state_update 驱动写入（commands.ts:684-708 原样），但**不再被 dispatchSingleAction 读取判分支**

### 边界（明确不做）

- 不改壳（sockets.py 订阅循环只在 WebSocketDisconnect 退出——壳行为正确）
- 不做多会话聚合订阅（保持 per-session，换会话主动关旧建新：closingWs 防误重连）
- 不做断连消息补偿（丢失段由 cu_trace/e2e_events 查询兜底）
- 事件加工 / hook 检测 / 注入逻辑（detectCompleteSignal/injectBrain/节流熔断）原样不动
- 不引入新外部依赖（Node 全局 WebSocket）

### 消费方影响

- **唯一行为变化**：dispatchSingleAction 状态来源（镜像 → 壳实时）——分支语义不变，只是"状态看得准"
- 其他消费方（e2e-mcp/steer）不感知（sessionGet 是新增方法，非替换）
- WS 重连对事件加工透明（缓冲/seq 续接原样，丢失段查询兜底）

## 成功标准（与 spec 对齐）

- [ ] WS 会话建立拨通常驻，跨步骤不重建（单测：同会话多操作单连接）
- [ ] 异常断 → 自动重连（1s 指数退避 ≤30s，auth 重发，事件恢复）
- [ ] 主动关（换会话）不触发重连（closingWs 标志单测）
- [ ] dispatchSingleAction 状态判断 = sessionGet 壳实时（镜像滞后不再吞下发）
- [ ] sessionGet 失败降级明确（会话不存在 → IDLE 走 run；网络错 → 报错不静默）
- [ ] 端到端复测：e2e_spawn computer use goal → 第 2 步真正下发 → 结论 JSON errHits 非空
