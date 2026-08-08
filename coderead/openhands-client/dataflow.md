# 🔄 OpenHands 消费层（openhands-client）Dynamic Data Flow & State Trace Report

> 分析日期：2026-08-09
> 分析范围：`src/openhands-client/commands.ts` / `state.ts` / `state-machine.ts` / `events.ts` / `transport-openhands.ts`
> 追踪场景：一次 `OpenHandsClient.run()` 从命令到壳响应的完整调用链 + 状态机跃迁

---

## 1. 📦 数据载体定义 (Data Payload Specification)

```typescript
// src/openhands-client/types.ts
interface StateSnapshot {          // 状态机快照（每次命令返回）
  execution_status: ExecutionStatus;  // 8 态：IDLE/RUNNING/PAUSED/WAITING/STUCK/ERROR/FINISHED/...
  session_id: string | null;
  workflow_ref: string | null;
  stage: string | null;
  checkpoint: string | null;
  escalation: string | null;
  updated_at: number;
}

interface RunOptions {             // run 命令入参
  workflowRef?: string;
  instruction?: string;
  workDir?: string;
  model?: string;
  mcpServers?: unknown[];
  sessionMode?: string;
}
```

### 字段说明

| 字段名 | 类型 | 可变性 | 含义 |
|--------|------|--------|------|
| `StateSnapshot.execution_status` | enum | 🔒 不可变 | 状态机当前态（validateTransition 强制） |
| `StateSnapshot.session_id` | string \| null | 🔒 不可变 | 当前 run 的会话引用（call 级，非持久身份） |
| `RunOptions` | object | 🔒 不可变 | 命令入参（run 时不变） |

---

## 2. 🗺️ 数据流转全景拓扑 (Data Pipeline Topology)

### 处理节点清单

| 序号 | 节点名称 | 类型 | 所在文件 | 职责 |
|------|---------|------|---------|------|
| 1 | `OpenHandsClient.run(options)` | Source | `commands.ts:84` | run 命令入口 |
| 2 | `assertStatus()` | Filter | `commands.ts:86` | 状态校验（仅 IDLE 可 run） |
| 3 | `validateTransition()` | Filter | `commands.ts:87` | 状态机转换合法性（IDLE→RUNNING） |
| 4 | `transport.sessionNew()` | Handler | `commands.ts:95` | 建壳会话（call 级，每次新建） |
| 5 | `transport.sessionPrompt()` | Handler | `commands.ts:103` | 注入 prompt（workflow:ref / instruction） |
| 6 | `transport.sessionCancel()` | Handler | `commands.ts:107` | 孤儿清理（sessionNew 成功后 prompt 失败） |
| 7 | `commitTransition()` | Handler | `commands.ts:115` | 提交状态转换 |
| 8 | `state.update()` | Sink | `commands.ts:116` | 更新本地快照（engine.state 落盘） |
| 9 | `events.emitEngine()` | Sink | `commands.ts:124` | 广播 engine.state 事件 |

### 流转全景图

```mermaid
sequenceDiagram
    participant C as OpenHandsClient.run()<br/>commands.ts:84
    participant S as assertStatus/validateTransition<br/>commands.ts:86-87
    participant T as transport.sessionNew()<br/>commands.ts:95
    participant P as transport.sessionPrompt()<br/>commands.ts:103
    participant ST as state.update()<br/>commands.ts:116
    participant E as events.emitEngine()<br/>commands.ts:124

    C->>S: options（状态校验）
    S-->>C: 通过（IDLE）或抛 PhaseError
    C->>T: sessionNew({cwd, mcpServers, agent})
    T-->>C: {sessionId} 或抛错
    C->>P: sessionPrompt({sessionId, content})
    P-->>C: ok 或抛错（→ sessionCancel 清理）
    C->>ST: update({execution_status: RUNNING, session_id})
    ST-->>C: StateSnapshot
    C->>E: emitEngine(engine.state)
```

---

## 3. 🚦 状态机跃迁矩阵 (State Transition Matrix)

### 状态空间（8 态）

| 状态 | 含义 |
|------|------|
| `IDLE` | 空闲（可 run） |
| `RUNNING` | 执行中 |
| `PAUSED` | 暂停（可 resume） |
| `WAITING` | 等待审批（escalate） |
| `STUCK` | 停滞（no_progress） |
| `ERROR` | 错误 |
| `FINISHED` | 完成 |

### 跃迁矩阵（run 场景）

| 处理节点 | 触发事件 | 原始状态 | 目标状态 | 副作用 |
|---------|---------|---------|---------|--------|
| `run()` | 命令调用 | IDLE | RUNNING | sessionNew + sessionPrompt + state 落盘 + emitEngine |
| `resume()` | 命令调用 | PAUSED/WAITING/STUCK/ERROR | RUNNING | sessionResume + prompt |
| `pause()` | 命令调用 | RUNNING | PAUSED | 等工具调用收尾 |
| `escalate()` | 消费方判定 | RUNNING | WAITING | 审批请求 |
| `confirm()` | 消费方审批 | WAITING | RUNNING | approve_once + resume |
| `finish()` | 命令调用 | STUCK/WAITING | FINISHED | 收尾 |
| `abort()` | 命令调用 | 任意 | IDLE | 终止 + 清理 |
| `cleanup()` | 命令调用 | 任意 | IDLE | 删会话 |

### 状态图

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> RUNNING: run（sessionNew）
    RUNNING --> PAUSED: pause/interrupt
    RUNNING --> WAITING: escalate
    RUNNING --> FINISHED: finish
    RUNNING --> IDLE: abort
    PAUSED --> RUNNING: resume
    WAITING --> RUNNING: confirm
    WAITING --> FINISHED: finish（拒绝挂起）
    PAUSED --> IDLE: cleanup
    WAITING --> IDLE: abort
```

---

## 4. ⚡ 变异热点与突变分析 (Mutation & Lifecycle Hotspots)

### 变异点标注

| 序号 | 位置 | 操作类型 | 修改字段 | 严重等级 | 说明 |
|------|------|---------|---------|---------|------|
| 1 | `commands.ts:116-123` | ✏️ Write | StateSnapshot 全字段 | 🟢 Cold | 每次命令一次（低频） |
| 2 | `state.ts` autosave | ✏️ Write | engine.state 文件 | 🟢 Cold | 命令级落盘（非高频） |
| 3 | `events.ts` EventBus | ✏️ Write | 订阅者集合 | 🟢 Cold | 订阅/退订低频 |

### 隐式拷贝分析

| 位置 | 拷贝原因 | 触发频率 | 影响评估 |
|------|---------|---------|---------|
| `sessionPrompt(content)` | workflow 全文注入（string） | 每次 run | 大 workflow 时 payload 大，网络传输成本 |

### 生命周期终点

| 数据载体 | 释放位置 | 释放方式 | 风险 |
|---------|---------|---------|------|
| OpenHandsClient 实例 | 消费方 close/GC | GC | ✅ 安全（状态在文件，实例无累积） |
| transport 连接 | close() | 显式关闭 | ✅（WS keep-alive 需 close 防挂起） |

### 并发隐患

| 位置 | 风险描述 | 严重等级 | 建议 |
|------|---------|---------|------|
| 多消费方共享 transport | 单例连接并发命令 | 🟡 Warm | 消费方工厂持有单例，命令串行（EventBus 订阅者隔离异常） |

---

## 📊 总结与建议

### 数据流健康度评估

命令链清晰（校验 → 壳调用 → 状态提交 → 事件广播），状态机 validateTransition 强制合法跃迁，孤儿清理（sessionCancel）兜底。

### 优化建议

1. `assertStatus` + `validateTransition` 双重校验可合并（当前清晰优先，不合并）
2. transport 连接复用（App 级）vs call 级 client——已按 Multi-Scope 拆分，消费方工厂持有

### 关注点

- 每次 run sessionNew（call 级）→ 壳会话堆积风险（壳侧管理）
- 事件透传（engine/signal）零判定，消费方（ToolStateTracker）负责解析
