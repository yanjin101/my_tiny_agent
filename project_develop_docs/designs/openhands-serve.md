# openhands-serve 设计（大脑介入通道 HTTP 常驻端点）

> 创建日期: 2026-08-08 17:50
> 场景: openhands-client 核心骨架 + CLI 消费方落地后，第二个消费方——主 agent（大脑）经 HTTP 常驻端点介入被管会话（长轮询读事件 + POST 命令操控）。参考源 = MYPI_REF（`openhand_service/serve.ts`），按"复制实现 + 适配层解耦"移植，裁剪 trace-recorder/mcp-config（延续 CLI"裁剪不背债"拍板）。
> 关联 spec: `project_develop_docs/specs/modules/openhands-serve.md`

## 目标终态

`src/openhands-serve/` 是一个自包含的 HTTP 常驻端点模块：主 agent 经 `GET /api/status` 读快照、`GET /api/events` 长轮询读事件增量（看门狗混合触发防静默故障）、`POST /api/command` 发决策矩阵命令（注册表分发）；**观测页收编（2026-08-10 D2 推翻）**——`GET /static/*` 托管观测页（brain-dashboard.html 归本项目）+ `GET /api/sessions` / `GET /api/sessions/{id}/events` 消费层端点（投影壳 conversations API，供观测面板同源消费）。事件缓冲（环形 200 + waiters）在 serve 进程内；client 为 App 级无状态句柄（状态在 engine.state 文件，任务状态每轮恢复、会话身份跨 run 复用）；观测页 WS 直连壳（浏览器 WebSocket 不受 CORS 限制 + 壳无 Origin 校验）；零新依赖（node:http）；测试友好（port 0 + clientFactory 注入）。

## 架构

```
┌─────────────┐   HTTP   ┌──────────────────────────────────────────────┐
│ 主 agent/大脑 │ ───────► │ src/openhands-serve/                          │
└─────────────┘          │  startServe(options) → ServeServer            │
                         │    │                                           │
                         │    ├── GET /api/status（快照，无副作用）         │
                         │    ├── GET /api/events（长轮询：环形缓冲 +      │
                         │    │   waiters 通知 + 看门狗混合触发）           │
                         │    ├── POST /api/command（注册表分发 9 命令）    │
                         │    ├── GET /static/*（观测页托管 + SHELL_BASE_URL│
                         │    │   注入；路径穿越防护）                      │
                         │    ├── GET /api/sessions（会话列表，client.list）│
                         │    ├── GET /api/sessions/{id}/events（历史事件，│
                         │    │   client.sessionEvents）                   │
                         │    ├── POST /api/judge/check（监督端点，plan 22：│
                         │    │   监督者会话 + runSubagent 骨架 + 提醒）     │
                         │    │                                           │
                         │    ├── eventBuffer（环形 200，App 级）           │
                         │    └── client（App 级无状态句柄）                │
                         │         │  onEngine/onSignal 订阅               │
                         │         ▼                                       │
                         │  createOpenHandsClient（门面）                  │
                         │         │                                       │
                         └─────────┼───────────────► src/openhands-client/ │
                                   │                    │                  │
                                   ▼                    ▼                  │
                           OPENHANDS_BASE_URL?   openhands-acp-agent-server│
                           OpenHandsTransport : InMemoryTransport         │
└─────────────────────────────────────────────────────────────────────────┘
```

```mermaid
graph TD
    M[主 agent/大脑] -->|GET /api/status| S[startServe]
    M -->|GET /api/events 长轮询| S
    M -->|POST /api/command| S
    M -->|GET /static/* 观测页| S
    M -->|GET /api/sessions| S
    M -->|GET /api/sessions/{id}/events| S
    S --> R[注册表 COMMANDS]
    R --> H[handler]
    H --> C[client App级句柄]
    C -->|OPENHANDS_BASE_URL| T1[OpenHandsTransport]
    C -->|默认| T2[InMemoryTransport]
    C --> F[createOpenHandsClient 门面]
    F --> CL[openhands-client 状态机/读写]
    C -->|onEngine/onSignal| B[eventBuffer 环形200]
    B -->|notify + seq| W[waiters 长轮询]
    S -->|list/sessionEvents| C
    S -->|观测页注入 SHELL_BASE_URL| D[brain-dashboard.html 直连壳 WS]
    W -->|watchdog 30s 兜底| E[events 响应]
```

## 类型定义（先于实现）

```typescript
// src/openhands-serve/types.ts — 模块类型单一事实源
import type { OpenHandsClient } from "../openhands-client/index.ts";

export interface ServeOptions {
  /** 状态/Fact 落盘目录（与 CLI 壳共享：engine.state / engine.facts.jsonl） */
  stateDir: string;
  /** 项目根（OpenHandsTransport workspace.path） */
  projectRoot?: string;
  /** 监听端口（默认 17892——区别于旧引擎 HTTP MCP 17891） */
  port?: number;
  /** 监听主机（默认 127.0.0.1） */
  host?: string;
  /** 默认 workflow 引用 */
  workflowRef?: string;
  /** 测试注入：client 工厂（默认 createOpenHandsClient；签名对齐 CLI，无 allowPrefixes——审批在消费方） */
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient;
  /** 长轮询超时（默认 10s） */
  eventTimeoutMs?: number;
  /** 看门狗静默兜底（默认 30s——静默到阈值强制唤醒一次，防事件通道静默故障） */
  watchdogMs?: number;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface ServeServer {
  baseUrl: string;
  /** 持有 client（测试/调试） */
  getClient(): OpenHandsClient;
  close(): Promise<void>;
}

/** 命令分发（注册表，开闭原则：新增命令 = 加一项） */
export type CommandHandler = (c: OpenHandsClient, args: Record<string, unknown>) => Promise<unknown>;

/** 缓冲事件（环形，seq 单调递增） */
export interface BufferedEvent {
  seq: number;
  type: string;
  at: string;
  data: unknown;
}
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| HTTP 端点（status/events/command）+ 长轮询 + 看门狗 | 命令执行逻辑（openhands-client 状态机/读写模型） |
| 事件缓冲（进程内环形 200 + waiters）+ seq 管理 | 审批判定（ToolStateTracker，消费方判定层） |
| 命令注册表分发（9 命令，开闭原则） | trace 落盘（trace-recorder，computer-use 链路未移植） |
| Transport 选择（OPENHANDS_BASE_URL → OpenHandsTransport） | screen 工具服务进程管控 / MCP 转发（tool-service/mcp-config，未移植外设） |
| client App 级无状态句柄持有 | 跨进程事件持久化（CLI 壳事件流各自） |

## 关键流程

### 命令分发（注册表，开闭原则）

```mermaid
sequenceDiagram
    participant M as 主 agent
    participant S as startServe
    participant R as 注册表 COMMANDS
    participant C as client(App级句柄)
    participant CL as openhands-client

    M->>S: POST /api/command {name:"run", args:{workflow:"wf.md"}}
    S->>R: COMMANDS["run"]
    R-->>S: handler
    S->>C: client.run({workflowRef:"wf.md"})
    C->>CL: sessionNew + 状态机转换
    CL-->>C: StateSnapshot(RUNNING)
    C-->>S: snapshot
    S-->>M: {ok:true, data:{execution_status:"RUNNING", ...}}
```

### 事件长轮询（缓冲 + waiters + 看门狗混合触发）

```mermaid
sequenceDiagram
    participant M as 主 agent
    participant S as startServe
    participant C as client
    participant B as eventBuffer(环形200)
    participant W as waiters

    C-->>B: onEngine/onSignal（recordEvent：push + notify）
    M->>S: GET /api/events?after=42&timeout=30000
    S->>B: drain(seq>42) 有新事件?
    B-->>S: 有 → 立即返回
    S->>W: 无 → 挂 waiters（等待 notify / min(timeout, watchdog)）
    B-->>W: notify（新事件到达，立即唤醒）
    W-->>S: drain(seq>42)
    S-->>M: {ok:true, events:[...], next_seq}
    Note over S,W: 静默到 watchdog 阈值 → 兜底返回（防事件通道静默故障失联）
```

## 设计原则

- **注册表分发（开闭原则）**：`COMMANDS` 为命令名 → `CommandHandler` 的 Record，分发函数只做查表；新增命令 = 注册表加一项，分发零改动（无 `if (name ===` 链）
- **App 级无状态句柄**：client 实例进程常驻（serve 需要持续 onEngine/onSignal 订阅），但**无跨 run 状态累积**（状态在 engine.state 文件，任务状态每轮恢复、会话身份跨 run 复用，小脑会话复用语义）——持有实例 ≠ 状态泄漏（无 Map 累积）
- **App 级事件缓冲**：eventBuffer + waiters + seq 属 serve 进程（App 级，进程 lifetime）——长轮询场景事件都在本进程，进程内缓冲即可；close 时唤醒所有 waiters 防悬挂
- **看门狗混合触发**：实际等待 = min(请求超时, watchdog 30s)——事件到达 notify 立即返回（主通道）；静默到看门狗阈值强制返回一次（防静默故障失联）；请求返回即自然终止，无跨请求计时器纠缠
- **零新依赖**：node:http 即可；测试友好：port 0 随机 + clientFactory 注入（mock client 记录命令 + 可触发引擎事件）
- **门面单向**：只 import `src/openhands-client/index.ts`（门面），门面不反向 import；无 ESM 环
- **裁剪不背债**：trace-recorder/mcp-config/allowPrefixes 本次不移植（spec 拍板），不留死注入点
- **错误码**：`ERR_OPENHANDS_SERVE_*` 前缀（UNKNOWN_CMD / NOT_FOUND / COMMAND 兜底）；命令 handler 异常 → 400 + code/message（命令侧错误码原样透传）
