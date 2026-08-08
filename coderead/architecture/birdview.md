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

## 🔄 数据流（按模块分开，见各模块 dataflow.md）

| 模块 | 文档 | 内容 |
|------|------|------|
| agent 核心 | `coderead/agent-core/dataflow.md` | React Loop 函数级调用链（run → compact → callLLM → parse → tools.execute） |
| openhands-client | `coderead/openhands-client/dataflow.md` | run() 调用链（校验 → sessionNew/prompt → 状态提交 → 事件广播）+ 8 态状态机 |
| check 引擎 | `coderead/check/dataflow.md` | 配置加载 → 24 checker → 输出格式化流水线 |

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
