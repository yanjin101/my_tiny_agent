# pi ACP server 设计

> 创建日期: 2026-08-10 02:33
> 场景: 大脑 runtime 从 kimi code 黑盒换成 pi agent（earendil-works/pi），壳通过 ACP 协议托管 pi（`--mode acp`），获得动作级审批介入、流式提醒（steer）、全事件可观测、jsonl 持久化。spec 见 `specs/pi-acp-server.md`（决策 6 = pi 仓库内新增 mode，用户确认）。
> 关联 spec: project_develop_docs/specs/pi-acp-server.md

## 目标终态

pi agent 仓库（earendil-works/pi）新增 `--mode acp` 运行模式：一个**不改内核**的 ACP server 入口（新增 `modes/acp/` 目录，复用 rpc-mode 的 stdio 骨架 + `AgentSession` + `SessionManager`），把 pi 的 AgentEvent / steer() / 工具钩子桥接成 ACP 协议（JSON-RPC 2.0 over stdio ndjson）。壳（openhands agent-server ACP client + 本项目消费层）spawn `pi --mode acp` 子进程，作为大脑 runtime：

- **动作级审批**：pi 工具调用（proxy execute 第一步）→ `session/request_permission` → 壳 approval 策略（guardrail LLM 判定）→ selected 放行执行 / cancelled 返回 error result
- **流式提醒**：壳 `ext_notification` → pi `steer()` 队列 → 下一 run() 上下文带提醒文本（不打断当前执行）
- **可观测**：`session/update` 事件流（message/thinking/tool_execution 全序列）
- **持久化**：jsonl 树形会话（fork/resume/回放）
- **LLM**：pi 自连 kimi API（`kimi-coding` provider，`KIMI_API_KEY` env 零注入）

pi 内核（agent-loop / Agent / AgentSession）一行不改。

## 架构

### 模块布局（pi 仓库内）

```
packages/coding-agent/src/modes/acp/
├── acp-server.ts       # 进程入口（--mode acp）：stdio ndjson + JSON-RPC 2.0，复用 rpc-mode 骨架
├── session-adapter.ts  # ACP 会话 ↔ AgentSession 映射（new/prompt/cancel/load/resume/list/set_model）
├── event-mapper.ts     # AgentEvent → ACP session/update 各变体（工具 id 前缀化）
├── approval-bridge.ts  # 审批门：需审批工具注册表替换为 proxy（execute 内 request_permission → 壳裁决）
├── steering-bridge.ts  # ext_notification → session.steer()（提醒注入）
└── types.ts            # 类型先行（见下节）
```

### 架构图

```mermaid
graph TD
    subgraph "pi 进程 (--mode acp)"
        ACP[acp-server.ts<br/>stdio ndjson JSON-RPC 2.0]
        SA[session-adapter<br/>ACP 会话↔AgentSession]
        EM[event-mapper<br/>AgentEvent→session/update]
        AB[approval-bridge<br/>proxy tools 审批门]
        SB[steering-bridge<br/>ext_notification→steer]
        AS[AgentSession + SessionManager<br/>pi 内核（不改）]

        ACP --> SA
        SA --> AS
        AS -. AgentEvent .-> EM
        EM -. session/update 事件 .-> ACP
        AB --> AS
        AB -. request_permission .-> ACP
        SB --> AS
    end

    subgraph "壳（openhands agent-server + 本项目）"
        AC[ACP client<br/>spawn pi 子进程]
        AP[approval 策略 + guardrail LLM<br/>决策端]
        OB[观测端点<br/>事件流持久化]
        RM[提醒发起<br/>ext_notification]
    end

    ACP <-- JSON-RPC over stdio --> AC
    AC --> AP
    AP -. 裁决 selected/cancelled .-> AC
    AC --> OB
    RM --> AC
```

### 数据流方向

壳 → pi：`session/new`/`prompt`/`cancel`/`load`/`resume`/`list`/`set_model` + `ext_notification`（提醒）
pi → 壳：`session/update` 事件流 + `session/request_permission`（审批请求）
LLM 数据面：pi → kimi API（不走壳）

## 类型定义（先于实现）

`modes/acp/types.ts`——先写类型再写实现。

```typescript
/** ACP server 进程选项（--mode acp 参数） */
export interface AcpServerOptions {
  cwd?: string;            // 工作目录（session dir 编码依据）
  sessionFile?: string;    // 指定恢复的 jsonl 会话文件
  steeringMode?: QueueMode; // 复用 pi 的 steer 队列模式（one-at-a-time / all）
  approveAll?: boolean;    // 调试用：跳过审批直接放行（默认 false，全工具走审批门）
}

/** 审批门：proxy tool 在 execute 前询问壳 */
export interface PermissionGate {
  /** 工具调用是否需要审批（默认 true——全工具走壳决策，粒度由壳 ApprovalPolicy 收窄） */
  shouldRequestPermission(toolName: string, args: unknown): boolean;
  /** 发起 request_permission 并等待裁决；返回 true=放行 / false=拒绝 */
  requestPermission(toolCall: AcpToolCall): Promise<boolean>;
}

/** ACP 事件映射后的会话更新事件（壳可观测序列） */
export type AcpSessionUpdateEvent =
  | { type: "agent_message_chunk"; text: string }
  | { type: "agent_thought_chunk"; text: string }
  | { type: "user_message_chunk"; text: string }
  | { type: "tool_call"; toolCallId: string; toolName: string; args: unknown }
  | { type: "tool_call_update"; toolCallId: string; status: "in_progress" | "completed" | "failed"; content?: string };

/** 工具 id 前缀化：防跨 round 复用冲突（仿 kimi acpToolCallId） */
export function prefixToolCallId(sessionId: string, roundSeq: number, rawId: string): string;
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| pi 侧：ACP 协议面（initialize/方法/事件/审批/提醒）+ AgentSession 映射 | 不改 pi 内核（agent-loop/Agent/AgentSession） |
| pi 侧：proxy tools 审批门（execute 内 await 壳裁决） | 不做 host-executes-tools（工具由 pi 本地执行） |
| pi 侧：steer 消费（ext_notification → session.steer()） | 不实现 plan/permission mode 映射（session/set_mode 忽略或映射 thinking/model） |
| 壳侧：ACP client + approval 决策（guardrail LLM） | 壳不执行工具、不持有 LLM 凭证 |
| 壳侧：观测端点（session/update 持久化） | 中断 run() 恢复容错（后续改进，不在此设计） |

依赖：`@agentclientprotocol/sdk`（AgentSideConnection，pi 仓库 devDependency）+ pi 现有 `AgentSession`/`SessionManager`/`AgentEvent`/`steer()` 能力。

## 关键流程

### 流程 1：工具审批流（动作级介入）

```mermaid
sequenceDiagram
    participant Brain as pi AgentSession
    participant Proxy as approval-bridge<br/>proxy tool.execute
    participant AcpS as acp-server.ts
    participant Shell as 壳 ACP client
    participant Guard as 壳 approval + guardrail LLM

    Brain->>Proxy: execute(toolCallId, params)
    Proxy->>Proxy: shouldRequestPermission? (默认 true)
    Proxy->>AcpS: 发起 request_permission
    AcpS->>Shell: session/request_permission (toolName+args)
    Shell->>Guard: guardrail 判定（布局/危险模式）
    Guard-->>Shell: allow / deny（附提醒文本，记日志）
    Shell-->>AcpS: selected(optionId) / cancelled
    AcpS-->>Proxy: 裁决
    alt 放行
        Proxy->>Brain: 执行真实工具 → tool_result
    else 拒绝
        Proxy-->>Brain: error toolResult（可带 terminate）
    end
```

### 流程 2：流式提醒（ext_notification → steer）

```mermaid
sequenceDiagram
    participant Shell as 壳
    participant AcpS as acp-server.ts
    participant SB as steering-bridge
    participant Brain as pi AgentSession

    Shell->>AcpS: ext_notification {文本: 提醒}
    AcpS->>SB: 转 steer 消息
    SB->>Brain: session.steer(提醒)（队列，不打断当前 run()）
    Brain-->>Brain: 当前 run() 继续执行
    Note over Brain: 当前 run() 结束
    Brain-->>Shell: session/update 事件流继续
    Brain->>Brain: 下一 run() 上下文含提醒文本
```

### 流程 3：会话生命周期

```mermaid
sequenceDiagram
    participant Shell as 壳
    participant AcpS as acp-server.ts
    participant SA as session-adapter
    participant SM as SessionManager

    Shell->>AcpS: initialize
    AcpS-->>Shell: 版本协商 + capabilities
    Shell->>AcpS: session/new {cwd}
    AcpS->>SA: 创建会话
    SA->>SM: newSession（cwd 编码 session dir）
    SM-->>SA: jsonl 文件
    Shell->>AcpS: session/prompt {消息}
    AcpS->>SA: AgentSession.prompt（空闲起 run）
    SA-->>AcpS: 事件流回传
    AcpS-->>Shell: session/update 流
    Shell->>AcpS: session/cancel
    AcpS->>SA: Agent.abort()（幂等）
    Shell->>AcpS: session/load {file}
    AcpS->>SA: setSessionFile + reload（恢复可回放）
```

## 设计原则

- **不改内核**：所有能力（审批/提醒/映射）落在新增适配层文件；proxy tools 注册表替换经 `agent.state.tools` setter（运行时合法替换），agent-loop 无改动
- **审批决策在壳**：pi 只发起 `request_permission` 并消费裁决；拒绝/放行的业务判定（guardrail LLM）全在壳，语义 = 拦截按策略、提醒按需（提醒文本给大脑自主决策，决策权在大脑的执行策略由壳控制）
- **事件直订阅不双跳**：ACP server 进程内嵌 AgentSession，`session.subscribe` 直取事件（复用 rpc-mode 同款接线），不在壳里做 ACP↔RPC 中转
- **工具 id 前缀化**：pi 原始 toolCallId 可能跨 round 复用，适配层加前缀（仿 kimi `acpToolCallId`）防冲突
- **并行安全**：`executeToolCallsParallel` 的 Promise.all 并发 proxy 时，壳侧多 in-flight 审批按 toolCallId 关联（approval-bridge 维护 pending map）
- **零注入**：壳只透传 `KIMI_API_KEY` env；LLM 数据面不走壳
