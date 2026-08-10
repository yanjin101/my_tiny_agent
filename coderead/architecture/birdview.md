# 🏗️ my-tiny-agent 架构全景分析

> 分析日期：2026-08-10
> 分析方法：自顶向下宏观骨架、依赖拓扑与核心数据流向
> 源码版本：0.1.0（package.json）

---

## 🦅 鸟瞰全局 (Bird's Eye View)

### 核心业务场景

**my_tiny_agent** 是规范驱动的 tiny agent：承载**规范（AGENTS.md）+ 方法论（skills）+ 文档资产（project_develop_docs）+ 可移植检查引擎（built-in-cli/check）**，并提供从旧 mypi 移植、按 **Scope 原语解耦** 的 agent 核心（src/）与 **OpenHands 消费层**（壳内大脑/小脑被管会话控制）。

### 痛点

- 旧 mypi 单一巨型代码库：外设（OCR / screen / OpenHands 消费层）与 agent 核心耦合，模块边界靠自觉
- 缺少程序化的规范强制：项目规范写在文档里，agent 不遵守无人拦截
- 多消费方（CLI / serve / MCP 工具面）直接操作 agent-runtime 接口，状态与判定散落

### 设计推演：设想 vs 实际

| 核心组件 | 来源 | 职责 |
|----------|------|------|
| `Agent`（React Loop） | 🧠 设想 | LLM 对话主循环（agent.ts） |
| `ToolRegistry`（12 内置工具） | 🧠 设想 | 工具注册/执行（tools/） |
| `OpenHandsClient`（适配层） | 📦 实际 | 复用 OpenHands SDK 状态机，8 态 + 16 命令 + 事件透传（openhands-client/） |
| `TraceRecorder`（记录端） | 📦 实际（未预见） | 订阅 engine.*/signal.* → span 落盘 .mypi/traces/（可观测性） |
| `built-in-cli/check`（@mypi/check 引擎） | 📦 实际（未预见） | 24 项规范检查器 + 可移植默认配置，零外部依赖 |
| `built-in-cli/service`（进程管理） | 📦 实际（未预见） | App 级进程管理（start/stop/status + taskkill 进程树） |
| `screen-mcp`（自研引擎） | 📦 实际（未预见） | GDI 截图 + Win32 FFI + 14 screen_* 工具（vision 复用 ocr/） |
| `window-facts`（Win32 事实源） | 📦 实际（未预见） | ctypes 只读窗口事实（list/active/self-test） |

### 对外 API 契约

| API / 接口 | 输入 | 输出 | 前置条件 |
|-----------|------|------|---------|
| `createOpenHandsClient({dir, workflowRef?, transport?})` | dir（状态目录）/ transport | `OpenHandsClient` | dir 可写；transport 可插拔（InMemory/OpenHands） |
| `client.run/resume/pause/...`（16 命令） | 命令参数 | `StateSnapshot` | 状态机合法转换（validateTransition 强制） |
| `client.onEngine/onSignal(handler)` | 事件处理函数 | 退订函数 | 事件原样透传，零判定 |
| `TraceRecorder({client, dir})` | client + traces 目录 | recorder 实例 | 订阅生命周期 dispose 回收 |
| `createOpenHandsClient` 门面 | 同上 | 同上 | 门面只 re-export 核心（无 cli/serve 反向引用） |
| CLI（mytiny-trace / mytiny-service / openhands-cli） | 子命令 + --json | JSON（CLI Harness 契约） | `help --json` 满足 CLIHelpResponse |

### 内部骨架

```mermaid
graph TD
    subgraph "Agent 核心（src/）"
        A[Agent: React Loop]
        B[ToolRegistry: 12 内置工具]
        C[SessionManager: wire.jsonl 会话]
        D[AgentStore/EngramStore: 记忆]
        E[Hooks: observe-only 事件订阅]
        F[TUI: 纯展示层]
    end

    subgraph "OpenHands 消费层（壳内被管会话控制）"
        G[OpenHandsClient: 8 态状态机 + 命令 + 事件透传]
        H[openhands-cli: 控制面 CLI 注册表]
        I[openhands-serve: HTTP 常驻端点]
        J[openhands-tools: cu_*/e2e_* MCP 工具面]
        K[TraceRecorder: span 落盘]
    end

    subgraph "外设感知链（computer-use）"
        L[ocr: OCR 感知引擎]
        M[screen-mcp: 截图 + Win32 FFI 引擎]
        N[screen-tools: screen 工具服务消费层]
    end

    subgraph "可移植 CLI（built-in-cli/）"
        O[check: 规范检查引擎]
        P[trace: trace 消费 CLI]
        Q[service: App 级进程管理]
        R[window-facts: Win32 窗口事实源]
    end

    A --> B
    A --> C
    A --> D
    E -.订阅.-> A
    G --> H
    G --> I
    G --> J
    K -.订阅.-> G
    N --> M
    M --> L
    P -.读.-> K
    Q -.管理.-> M
    Q -.管理.-> I
```

---

## 📂 领域划分 (Domain Partitioning)

### 整体概览

单仓库（非 monorepo workspace），三块代码（src/ agent 核心 + 消费层 / built-in-cli/ 可移植工具 / 文档资产 project_develop_docs/）+ 按需加载的 skills。`src/` 内部模块边界由 `module-boundaries` check 红线强制（hooks 只被装配层 import、TUI 零业务依赖、OCR 零业务依赖）。

| 模块/目录 | 领域分类 | 职责说明 |
|-----------|----------|----------|
| `src/agent.ts` | 🔴 Core | Agent React Loop（LLM 对话主循环） |
| `src/llm.ts` / `src/parser.ts` | 🔴 Core | LLM 客户端（流式 SSE）+ 输出解析 |
| `src/tools/` | 🔴 Core | ToolRegistry + 12 内置工具（state/memory 工具工厂注入句柄） |
| `src/session.ts` / `src/memory/` | 🔴 Core | 会话持久化（wire.jsonl）+ AgentStore/EngramStore |
| `src/compaction/` | 🔴 Core | 上下文压缩（Full-Replace） |
| `src/subagent-runtime/` | 🔴 Core | executeSubagent（临时 Agent 实例） |
| `src/openhands-client/` | 🔴 Core | OpenHands 消费层核心骨架（状态机 + 命令 + Transport + TraceRecorder + guardrail/approval/acp-hook） |
| `src/openhands-cli/` | 🔴 Core | OpenHands 控制面 CLI（注册表分发，CLI Harness 标准） |
| `src/openhands-serve/` | 🔴 Core | 大脑介入通道 HTTP 常驻端点 |
| `src/openhands-tools/` | 🔴 Core | cu_*/e2e_* MCP 工具面（不注册） |
| `src/ocr/` | 🔴 Core | OCR 感知引擎（TS PaddleOCR + Python winrt 双通道） |
| `src/screen-mcp/` | 🔴 Core | screen-mcp 引擎（GDI 截图 + Win32 FFI + 14 工具） |
| `src/screen-tools/` | 🔴 Core | screen 工具服务消费层（ScreenMcpBridge + MCP server） |
| `src/hooks/` | 🟡 Supporting | observe-only 事件订阅（仅装配层 import，module-boundaries 强制） |
| `src/agent-profiles/` + `src/profiles/` | 🟡 Supporting | 角色加载（researcher/spec-writer/... yaml） |
| `src/cli-harness/` | 🟡 Supporting | CLI 扩展标准类型/扫描 |
| `src/tui/` | 🟢 Infrastructure | AppTUI 纯展示层（零业务依赖，module-boundaries 强制） |
| `built-in-cli/check/` | 🟢 Infrastructure | @mypi/check 规范检查引擎（可移植，零外部依赖） |
| `built-in-cli/trace/` | 🟢 Infrastructure | mytiny-trace 消费 CLI（ls/show/--json/html） |
| `built-in-cli/service/` | 🟢 Infrastructure | mytiny-service 进程管理（start/stop/status + taskkill 进程树） |
| `built-in-cli/window-facts/` | 🟢 Infrastructure | Win32 窗口事实源 CLI（ctypes 只读） |
| `project_develop_docs/` | 🟡 Supporting | 文档资产（specs/designs/plans/research/audits/...） |

### 分类汇总

- **🔴 Core (核心域)**：14 个模块（agent 核心 7 + OpenHands 消费层 4 + 外设感知链 3）
- **🟡 Supporting (支撑域)**：5 个模块（hooks / agent-profiles+profiles / cli-harness / project_develop_docs）
- **🟢 Infrastructure (基础设施层)**：5 个模块（tui / check / trace / service / window-facts）

---

## 🔗 依赖拓扑 (Dependency Topology)

### 基石节点

| 模块 | 说明 |
|------|------|
| `src/openhands-client/` | 消费层基石——只依赖 node built-ins + 自身；被 cli/serve/tools/recorder 四方依赖（module-boundaries 红线：`*` → hooks、tui → `*`、ocr → `*`） |
| `src/ocr/` | 感知基石——零业务 import（红线强制），被 screen-mcp 复用 |
| `src/tui/` | 展示基石——零业务 import（红线强制），被 index 装配 |
| `src/hooks/` | 事件基石——只被装配层 import（红线强制），observe-only 不反向 |
| `src/memory/` + `src/types.ts` | 数据/类型基石——零依赖或仅 node built-ins |
| `built-in-cli/check/` | 工具基石——零外部依赖（@mypi/check 可移植） |

### 关键节点（按被依赖数排序）

| 排名 | 模块 | 被依赖次数 | 依赖方 |
|------|------|-----------|--------|
| 1 | `src/openhands-client/index.ts` | 4 | openhands-cli / openhands-serve / openhands-tools(brain-link, e2e-mcp) / (trace-recorder 同模块) |
| 2 | `src/tools/registry.ts` | 2 | agent.ts / subagent-runtime |
| 3 | `src/llm.ts` | 2 | agent.ts / compaction |
| 4 | `src/agent-profiles/types.ts` | 1 | subagent-runtime |
| 5 | `src/ocr/paddle.ts` | 1 | screen-mcp（resolveModelsDir 复用） |

### 依赖关系图

```mermaid
graph TD
    subgraph "Agent 核心"
        IDX[index.ts 装配]
        AGT[agent.ts]
        SUB[subagent-runtime]
        REG[ToolRegistry]
        LLM[llm.ts]
        CMP[compaction]
        MEM[memory]
        TUI[tui]
        HK[hooks]
    end

    subgraph "OpenHands 消费层"
        CL[openhands-client]
        CLI[openhands-cli]
        SVC[openhands-serve]
        TOOLS[openhands-tools]
        TR[TraceRecorder]
    end

    subgraph "外设感知链"
        OCR[ocr]
        SMCP[screen-mcp]
        STOOLS[screen-tools]
    end

    subgraph "可移植 CLI"
        CHK[check]
        TRC[trace]
        SVC2[service]
    end

    IDX --> AGT
    IDX --> REG
    IDX --> MEM
    IDX --> TUI
    IDX --> HK
    AGT --> REG
    AGT --> LLM
    AGT --> CMP
    SUB --> AGT
    SUB --> REG
    CLI --> CL
    SVC --> CL
    TOOLS --> CL
    TR --> CL
    STOOLS --> SMCP
    SMCP --> OCR
    TRC -.读.-> TR
    SVC2 -.管理.-> SMCP
    SVC2 -.管理.-> SVC
```

### 潜在风险

- **openhands-client 是单点耦合**：cli/serve/tools 三方 + recorder 都依赖它——门面 re-export 已是解耦手段，但新消费方增长需警惕接口膨胀
- **service 管理对象跨两域**（screen-mcp 引擎 + serve 端点）——进程管理职责边界需随移植节奏收敛 `[?]`
- **built-in-cli 与 src 的边界**：trace 消费端零依赖（已验证），但 recorder（src/）与 CLI（built-in-cli/）共享 span 格式——靠"消费端是格式事实源"约定，无程序强制 `[?]`
- **module-boundaries 只有 3 条红线**（hooks/tui/ocr）——screen-tools、openhands-tools 等消费层之间的依赖约束靠自觉 `[?]`

---

## 🔄 核心时序追踪 (Execution Trace)

### 场景：小脑一次 run（会话复用 + 工具事件透传 + trace 落盘）

**场景描述**：消费方（大脑/主 agent）驱动小脑执行一次 run——复用既有 kimi 会话（省 prefix cache），工具调用事件经适配层透传，trace-recorder 订阅落盘。这是 computer-use 闭环的核心路径。

#### 调用栈概览

```mermaid
sequenceDiagram
    participant C as 消费方（大脑/主 agent）
    participant A as openhands-client（适配层）
    participant T as Transport（OpenHands RPC/WS）
    participant S as agent-server（壳）
    participant R as TraceRecorder（记录端）

    C->>A: run()（session_id 复用 → sessionPrompt）
    A->>T: sessionPrompt { sessionId, content }
    T->>S: POST /events (run=true)
    S-->>T: WS 事件流（tool_call/observation/...）
    T-->>A: TransportEvent（parseWsEvent 投影）
    A-->>C: engine.* / signal.*（原样 emit，零判定）
    A-->>R: 同一事件流（recorder 订阅）
    R->>R: 配对 subagent/tool span → .mypi/traces/*.jsonl
    S-->>T: state_update { status: finished }
    T-->>A: state_update → 镜像 RUNNING→FINISHED
    A-->>R: scheduleCloseSubagent（结论卡片 + errHits）
```

#### 调用步骤明细

| 步骤 | 动作 | 所在模块 | 领域 | 职责 |
|------|------|---------|------|------|
| 1 | `run { workflowRef }` | 消费方（大脑） | 🔴 Core | 发起小脑任务 |
| 2 | `sessionPrompt { sessionId }`（复用） | OpenHandsClient | 🔴 Core | 有 session_id 复用既有会话；无/失败 → sessionNew |
| 3 | `POST /conversations/{id}/events (run=true)` | OpenHandsTransport | 🔴 Core | 发送指令 + 触发 agent loop |
| 4 | `WS /sockets/events/{id}` 事件流 | OpenHandsTransport | 🔴 Core | parseWsEvent 投影为 TransportEvent |
| 5 | `engine.* / signal.*` emit | OpenHandsClient | 🔴 Core | 事件原样透传，零判定（判定权在消费方） |
| 6 | `onEngine/onSignal` 订阅 | TraceRecorder | 🔴 Core | 配对 subagent/tool span，落盘 .mypi/traces/ |
| 7 | `state_update(finished)` 镜像 | OpenHandsClient | 🔴 Core | 壳完成 → 本地状态机 RUNNING→FINISHED |
| 8 | `scheduleCloseSubagent`（微任务） | TraceRecorder | 🔴 Core | 收 engine.output → conclusion/errHits → 关根落盘 |

---

## 📊 总结与建议

### 架构亮点

1. **Scope 原语贯穿**：状态归属按 App 工厂 / Session 实例 / Agent 分区显式注入（工具零自探测、client call 级实例 + transport App 级复用、工具状态 Agent 级文件化）——state.ts resetTaskState 保留 session_id（会话身份跨 run）正是 Scope 语义落地
2. **适配层薄 + 判定权消费方**：openhands-client 只做状态机复用 + 命令封装 + 事件透传，no_progress/审批/escalate 全部上移消费方（ToolStateTracker）——多消费方可按需定制策略
3. **确定性工程分层**：check 引擎（24 项程序强制）+ CLI Harness（help --json 契约）+ module-boundaries 红线 + plan-ticket-closure（完成 checklist 全勾程序化）——规范不靠 AI 自觉，可机检
4. **可移植工具面**：built-in-cli/ 四个独立 CLI（check/trace/service/window-facts）零外部依赖或极简依赖，可整体搬到其他项目

### 可关注的点

1. **会话复用的残余盲区**：cli 场景状态同步不生效（run 命令后 client 退出，无常驻订阅）——design 已注明需 transport 加 getSessionStatus（GET /api/conversations/{id}），未落地
2. **goalStart 仍每次 sessionNew**：goal loop 与 run 的复用语义差异只在 spec 注记，未统一（若复用动机是 prefix cache，goal 同样付首轮重建成本）
3. **trace 消费端格式耦合**：recorder（src/）与 mytiny-trace（built-in-cli/）共享 span 格式靠"消费端是格式事实源"约定，建议后续加格式 schema 校验
4. **judge agent 的 JSON 结论未达成**：手动 judge session 只输出了 ls 结果，验证消息模板需强化（待办）
5. **module-boundaries 覆盖不全**：当前仅 3 条红线（hooks/tui/ocr），screen-tools / openhands-tools 等消费层之间的依赖约束靠自觉——可按需补充
## 📝 补充分析 2026-08-10 20:10 — openhands 消费层 + subagent 体系关系（serve / subagent CLI / subagent MCP）

> 触发：主 agent 对 serve / subagent CLI / subagent MCP / agent-server / openhands-client 的关系产生混淆，重新画聚焦关系图。

### 一句话

serve（主 agent 侧 HTTP 网关）+ subagent CLI（监督桥 bash 走 serve 端点）+ subagent MCP（大脑直连壳）——**三者底层都复用 openhands-client（sessionOps + runSubagent）**，差异在调用形态（HTTP / CLI bash / MCP 工具）与生命周期归属（主 agent / 主 agent / 壳-serve）。

### 关系图

```mermaid
graph TD
    subgraph 主agent侧
        MA[主agent]
        OCLI[openhands-cli 控制面命令]
        BRIDGE[监督桥 bash supervisor-bridge.sh]
        BB[后台 bash 等 notification]
    end
    subgraph 大脑侧
        BRAIN[大脑 壳内被管会话]
        SMCP[subagent MCP subagent_start]
    end
    subgraph serve网关
        SERVE[serve 17892]
        STEER[steer 监督端点]
        SUBAPI[subagent 异步端点]
        EVENTS[events 实时事件流]
        CMD[command 介入命令]
    end
    subgraph 消费层
        OH[openhands-client 门面]
        RUNSUB[runSubagent 骨架]
        SOPS[sessionOps 会话直通]
    end
    subgraph 壳
        AS[agent-server 8000]
        JUDGE[judge 实例]
        SESS[被管会话]
    end
    MA --> OCLI
    MA --> BRIDGE
    MA --> BB
    BRIDGE --> SERVE
    BB --> SERVE
    SERVE --> STEER
    SERVE --> SUBAPI
    SERVE --> EVENTS
    SERVE --> CMD
    OCLI --> OH
    SERVE --> OH
    SMCP --> OH
    OH --> RUNSUB
    OH --> SOPS
    OH --> AS
    AS --> JUDGE
    AS --> SESS
    BRAIN --> SMCP
```

### 关系要点

| 形态 | 调用方 | 入口 | 连接 | 生命周期归属 | task_id |
|------|--------|------|------|-------------|--------|
| openhands-cli | 主 agent | 临时命令 | 直连壳 | 主 agent（即用即走） | 无 |
| serve | 主 agent | HTTP 常驻 | 直连壳 | serve 进程（按需起/杀） | 无（观测+介入） |
| subagent CLI（监督桥） | 主 agent | bash → curl serve | 经 serve 端点 | 主 agent（短命 task，按需重启） | 无（bash 本地） |
| subagent MCP | 大脑 | MCP 工具 | 直连壳（不经 serve） | 壳/serve | task_id = session_id |

### 关键区分

- **serve = 主 agent 的观测 + 介入 + 监督 + subagent 的 HTTP 网关**（CLI 版 subagent 走它；serve 挂了 CLI 版不可用）
- **subagent MCP = 大脑的工具面，直连壳不经 serve**（serve 挂了不影响大脑委派）
- **judge 实例 = 壳 spawn 的独立 kimi 会话**（serve 和 MCP 都指它——壳统一管控生命周期/审批/事件流）
- **openhands-client = 唯一消费层基石**：cli / serve / subagent-mcp 三方各自进程内复用（sessionOps + runSubagent），无跨进程耦合
