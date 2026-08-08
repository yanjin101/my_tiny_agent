# 🏗️ my_tiny_agent 架构全景 + 数据流分析

> 分析日期：2026-08-09
> 分析方法：自顶向下宏观骨架 + 函数级数据流追踪
> 源码版本：my-tiny-agent 0.1.0（HEAD ddb6369）

---

## 🦅 架构全景（鸟瞰）

### 核心业务场景

**mypi（tiny agent）**：从零重写的 agent 核心 + OpenHands 消费层移植——主 agent 经 React Loop 调用 LLM/工具，经 openhands-client 适配层操控被管会话（小脑），规范由 check 引擎程序化强制。

### 内部骨架

```mermaid
graph TD
    subgraph "宿主层"
        K[kimi 主 agent（大脑/当前会话）]
    end

    subgraph "agent 核心 src/"
        AG[agent.ts React Loop]
        LLM[llm.ts 流式 SSE]
        P[parser.ts 输出解析]
        T[tools/ ToolRegistry + 内置工具]
        M[memory/ AgentStore+Engram]
        H[hooks/ observe-only 订阅]
        TUI[tui/ 纯展示层]
        S[subagent-runtime/ 临时 Agent]
        C[compaction/ 上下文压缩]
    end

    subgraph "OpenHands 消费层 src/openhands-*"
        OC[openhands-client 门面<br/>状态机+命令+事件透传]
        CLI[openhands-cli 命令面]
        SRV[openhands-serve HTTP 通道]
        TL[openhands-tools cu_*/e2e_* 工具面]
    end

    subgraph "规范引擎 built-in-cli/"
        CK[check 22 项检查引擎]
    end

    subgraph "外部"
        SHELL[openhands-acp-agent-server 壳]
    end

    K --> AG
    AG --> LLM
    AG --> T
    AG --> M
    AG --> H
    AG --> S
    AG --> C
    T --> OC
    CLI --> OC
    SRV --> OC
    TL --> OC
    OC --> SHELL
    K --> CK
    AG --> TUI
```

### openhands 消费链依赖拓扑

```mermaid
graph TD
    subgraph "消费方（业务层厚，判定权在此）"
        C1[openhands-cli 04<br/>15 命令注册表]
        C2[openhands-serve 05<br/>status/events/command]
        C3[openhands-tools 06<br/>cu_* 11 + e2e_* 4]
    end

    subgraph "适配层薄 openhands-client 02/03"
        F[门面 createOpenHandsClient]
        SM[状态机 8 态]
        EV[事件透传 engine/signal]
        TR[Transport InMemory/OpenHands]
    end

    subgraph "基础"
        TY[types.ts 单一事实源]
    end

    C1 --> F
    C2 --> F
    C3 --> F
    F --> SM
    F --> EV
    F --> TR
    SM --> TY
    EV --> TY
    TR --> SHELL[壳 agent-server]
```

---

## 🔄 数据流 1：agent 核心 React Loop（一次 run）

```mermaid
sequenceDiagram
    participant U as 用户输入
    participant R as Agent.run()<br/>agent.ts:61
    participant C as shouldCompact/compactHistory<br/>agent.ts:89-92
    participant L as callLLM()<br/>llm.ts:25
    participant P as parseLLMResponse()<br/>agent.ts:133
    participant T as ToolRegistry.execute()<br/>registry.ts:41
    participant E as emit() 事件广播<br/>agent.ts:47

    U->>R: userInput (string)
    R->>R: buildSystemPrompt() :217
    R->>C: messages[] 压缩检查
    C-->>R: 压缩后 messages[]
    R->>L: {messages, tools, onToken}
    L-->>R: 流式 token
    R->>P: LLM response
    P-->>R: {toolCalls[], content}
    alt 有 toolCalls
        R->>T: execute(name, argsObj) :178
        T-->>R: ToolResult{data, isError}
        R->>R: buildToolResultMessage() :181
        R->>E: tool_execution_start/end
    else 无 toolCalls
        R->>E: turn_end + agent_end
    end
```

**数据载体**：`Message[]`（this.messages，循环中 ✏️ 增长）→ `LLMResponse`（🔒 只读）→ `ParsedResponse{toolCalls[], content}` → `ToolResult{data, isError}`（进 messages 前字符串化）。

**状态/事件流**：`agent_start → turn_start → message_stream* → tool_execution_start/end* → turn_end → agent_end`（observe-only，hooks 订阅）。

---

## 🔄 数据流 2：openhands 消费链（cu_run → 壳）

```mermaid
sequenceDiagram
    participant K as kimi 主 agent
    participant B as BrainControlServer.call()<br/>brain-control.ts
    participant C as OpenHandsClient.run()<br/>commands.ts:84
    participant T as OpenHandsTransport
    participant S as 壳 agent-server

    K->>B: cu_run {workflow: 文件路径}
    B->>B: 必填校验 + rmSync engine.facts
    B->>B: readFileSync(workflow) + header 注入
    B->>C: client.run({instruction})
    C->>C: 状态机校验（IDLE→RUNNING）
    C->>T: sessionNew + prompt
    T->>S: POST /api/conversations + /events
    S-->>T: StateSnapshot(RUNNING)
    T-->>C: snapshot
    C-->>B: snapshot
    B-->>K: MCP result（text JSON）
```

**数据载体**：`args{workflow路径}` → `instruction`（readFileSync + header 拼装，✏️）→ `RunOptions{instruction}` → `StateSnapshot{execution_status, session_id, ...}`。

**状态机**（openhands-client 8 态，本次 run 关键跃迁）：

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> RUNNING: run()（sessionNew）
    RUNNING --> PAUSED: pause/interrupt
    RUNNING --> WAITING: escalate（审批）
    PAUSED --> RUNNING: resume
    WAITING --> RUNNING: confirm（放行）
    RUNNING --> FINISHED: finish
    RUNNING --> IDLE: abort/cleanup
    FINISHED --> [*]
```

---

## 📊 总结

### 架构亮点

1. **适配层薄 / 消费方厚**：openhands-client 只做状态机+命令+事件透传（零业务判定），判定权在消费方（cli/serve/tools）——03 定位修正落地
2. **三种消费方形态互补**：命令面（CLI 临时）/ HTTP 通道（serve 常驻+长轮询）/ MCP 工具面（tools agent 内调用），共享同一门面
3. **React Loop 单一事实源**：agent.ts 的 run() 是唯一循环，压缩/LLM/解析/工具/事件全在一条链，事件 observe-only 不侵入

### 可关注的点

1. `this.messages` 数组每轮 `push` 增长——上下文压缩（Full-Replace）是唯一收敛手段，compaction 触发阈值需关注
2. openhands 三消费方各自持有 client 实例（per-session keyed）——Map 清理靠 abort/finish，长期运行需观察
3. check 引擎 22 项与 AGENTS.md 硬规则表双轨——规则变更需同步两处（文档腐化风险）
