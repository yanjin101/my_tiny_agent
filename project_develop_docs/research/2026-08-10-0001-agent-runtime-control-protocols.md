# 替代 ACP 的 agent 互操作协议调研（A2A / AGNTCY / 微软 / LangGraph / OpenAI）

> 创建日期: 2026-08-10 00:01
> 场景: 业务对 agent_runtime 入侵性较高（动作级检查点、流式提醒注入、状态可观测、外部审批），ACP 协议对 kimi 大脑存在局限（ext_notification 未实现、session/prompt 重 turn 打断、critic 只对 sdk 原生 Agent 有效）——用户想探索"不使用 ACP，改用 A2A 或其他协议"，看哪个协议支持高侵入性控制。本文调研 7 个协议/框架，评估各自的动作级控制 / 流式干预 / 可观测性能力。

## 摘要

**结论先行：A2A 方向反了——它是所有候选中侵入性最低的（"Secure & Opaque" 是设计目标），换 A2A 会让动作级检查点/外部审批/状态可观测全部退化到任务级。Anthropic ACP 协议本身就是动作级控制最强的（host-executes-tools 模型 + request_permission 审批），痛点不在协议而在 kimi 黑盒实现缺失轻量通道。"轻量流式提醒注入（执行中不打断的 client→agent 通知）"在所有调研的协议里都没有原语——这是行业空白。若真要换，方向应是 LangGraph/LangSmith Agent Server 形态（threads+runs+interrupts+全状态流）或其协议层标准化（AGNTCY ACP），但前提是放弃 kimi 黑盒、改用可编程 runtime——这是架构级取舍，不是协议替换。**

## 决策语境（为什么调研）

本项目端到端闭环约束大脑（kimi code 子进程）需要 5 项"深度控制"能力，ACP 方案部分缺失：

| 需求 | ACP 现状（已源码确认） |
|------|----------------------|
| 动作级检查点（每工具调用可见/介入） | ✅ 协议原生（工具调用发宿主，host-executes-tools） |
| 外部审批（allow/deny） | ✅ request_permission（kimi 已实现） |
| 状态可观测性（事件流导出） | ✅ 完整消息流可见 |
| **流式提醒注入（不打断）** | ❌ ext_notification kimi 两版未实现；session/prompt 是重 turn 打断 |
| 动作级流式评估（critic） | ❌ 只对 sdk 原生 Agent 有效，ACP 黑盒不消费 |

用户疑问：是不是换一个协议（如 A2A）能提供更强的侵入性控制？

## 关键澄清：两个同名"ACP"协议

本次调研发现**两个同名不同物的 ACP**，后续必须区分：

| | **Anthropic ACP**（本项目现用） | **AGNTCY ACP**（Cisco，新发现） |
|---|---|---|
| 全称 | Agent Client Protocol | Agent Connect Protocol |
| 仓库 | agentclientprotocol/agent-client-protocol（3.9k★，v1 stable） | agntcy/acp-spec（167★，OpenAPI 规范） |
| 设计模型 | **agent 是 server，宿主(editor)是 client，工具由宿主执行** | 类 LangGraph 的 thread/run/interrupt/resume API |
| 归谁 | Linux Foundation（Zed 发起 → Anthropic 采用） | AGNTCY（LF 项目，Cisco 主导） |

## 协议对比总表

| 维度 | **A2A** | **AGNTCY（SLIM+ACP）** | **微软 Agent Framework** | **LangGraph/LangSmith Agent Server** | **OpenAI（Agents SDK）** | **MCP**（排除确认） | **Anthropic ACP**（基线） |
|---|---|---|---|---|---|---|---|
| **协议本质** | agent↔agent 任务级互操作（JSON-RPC 2.0 + SSE + push，v1.0 稳定） | SLIM=传输层（pub/sub+MLS 加密）；ACP=类 LangGraph 的 agent 调用 API（REST/OpenAPI） | 框架（Python/.NET），非 wire 协议；自带 A2A/MCP/Responses hosting 适配层 | 框架 + 托管平台（assistants/threads/runs） | SDK 框架（进程内）；Responses=云模型 API | agent↔工具面协议 | agent(server)↔宿主(client) 会话协议 |
| **托管形态** | 不定义（A2A server=agent 自曝 HTTP 端点；无"外部进程托管子进程"语义） | 无托管语义（workflow-srv 用 ACP 暴露任意框架 agent，是实现选择） | 明确托管：helper-first hosting + Foundry 云 | **定义托管**：Agent Server 运行 graph，外部经 HTTP API 驱动 threads/runs | 无跨进程托管协议；RunState 可序列化跨进程续跑 | 无 | **定义"宿主驱动 agent 子进程"**（stdio/SSE） |
| **动作级控制** | **无原语**。Part 只有 text/raw/url/data（无 function-call）；内部工具/计划刻意不可见（Opaque Execution）；唯一干预点 INPUT_REQUIRED/AUTH_REQUIRED 由 agent **主动发起** | `RunOutput` 可为结果或 `RunInterrupt`，resume 恢复——但 interrupt 由 agent 实现决定（**合作式**） | 框架内 HITL（workflow interrupt/approval），须在框架内构建 agent | **框架内最强**：`interrupt()` 可放**工具内部**（"pause before executing tool calls to review and edit"）+ approve/reject + inspect/modify state + `interrupt_before/after` 静态断点 | `@tool(needs_approval=True)` → run 暂停 → interruptions（含 tool_name/arguments）→ approve/reject → 续跑 | 无 | **协议原生最强**：工具调用以消息发宿主、宿主执行并可审批 |
| **流式干预（不打断注入）** | **无**。client→agent 只有完整 Message/turn，且不保证 agent 响应 | 无（resume 注入=恢复 run，turn 级） | 无原语 | 无原语（stream.messages 是 server→client 方向） | 无原语 | 无 | **协议有此概念（ext_notification）但 kimi 不消费** |
| **可观测性** | Task 状态机（8 态）+ GetTask/ListTasks/SubscribeToTask/push webhook；任务/消息级，无内部状态导出（opaque 是设计目标） | Observability 组件=遥测收集（OTel），非运行时状态导出原语 | OpenTelemetry 集成（框架内 trace） | **最强**：checkpoint 持久化、全状态快照流、time-travel 回放 | Tracing 内置 + RunState 可序列化 | 无 | 宿主可见完整消息流（含中间步骤） |
| **生态成熟度** | v1.0（2025-04），25.3k★，LF 治理，TSC=AWS/Cisco/Google/IBM/MS/Salesforce/SAP/ServiceNow，7 语言官方 SDK | 早期（slim 195★/oasf 328★/acp-spec 167★）；SLIM 为 IETF draft | 12.7k★，活跃，MS Learn + Foundry | 39.3k★（LangGraph）；平台已并入 LangSmith Deployment | agents-python 28.5k★ | 事实标准，生态最大 | 3.9k★，v1 stable，本项目已有集成 |

## 各协议机制摘要（证据级）

### A2A（a2aproject/A2A，Linux Foundation）—— 侵入性最低，方向相反

- **本质**：JSON-RPC 2.0 over HTTP(S)，SSE 流式 + webhook push；v1.0 以 `a2a.proto` 为唯一规范源。官方明确声明"**Not a sub-agent or tool-call protocol**"——不管 agent 内部怎么调工具。
- **动作级控制：没有**。Part 类型只有 text/raw/url/data（proto 实证，无 function-call part）；"**Opaque Execution**：agents collaborate based on declared capabilities and exchanged information, without needing to share their internal thoughts, plans, or tool implementations"。干预点 = TASK_STATE_INPUT_REQUIRED/AUTH_REQUIRED（中断态）——**由 server agent 主动转入**，客户端只能响应，无法强制拦截每次工具调用。
- **流式干预：无 client→agent 轻量通道**。中间消息靠 agent 自愿附在 `TaskStatusUpdateEvent.status.message` 上，且"Messages MUST NOT be considered a reliable delivery mechanism"。客户端注入内容只能发完整 Message（新 turn，是否采纳由 agent 决定）。
- **可观测性**：任务级状态机（SUBMITTED/WORKING/COMPLETED/FAILED/CANCELED/INPUT_REQUIRED/REJECTED/AUTH_REQUIRED）+ GetTask/ListTasks/SubscribeToTask + artifact 分块流式。
- **结论**：A2A 哲学 = 对等、不透明、任务级协作。**与"高侵入性控制"需求背道而驰。**

### AGNTCY（Cisco 主导，LF 项目）—— LangGraph 模型的协议化尝试，生态早期

- **SLIM** = 传输层，自称是 A2A 和 MCP 的传输载体（data plane 纯路由 + session layer MLS 端到端加密），IETF draft。不是 agent 控制协议。
- **AGNTCY ACP** = OpenAPI REST 规范，操作清单：`create_thread`/`create_thread_run`/`get_thread_history`/`stream_thread_run_output`/`resume_thread_run`/`cancel_thread_run`/`wait_for_thread_run_output`/`search_agents`/`get_acp_descriptor_by_id`…。schema 含 `RunOutput`（"Can be the final result or an interrupt"）、`RunInterrupt`、`ThreadCheckpoint`、`InterruptPayloadSchema`——**模型与 LangGraph Platform 同构**（thread + run + interrupt + resume）。
- **动作级控制**：interrupt 是 agent 实现里主动抛出的（合作式），descriptor 声明契约；**没有"外部拦截每次工具调用"的原语**。
- **结论**：对 LangGraph 模式的"标准化协议化"尝试，但生态极早期，且协议名与 Anthropic ACP 冲突（引用必须区分）。

### 微软 Agent Framework（AutoGen/Semantic Kernel 演进）—— 框架内 HITL，需重写 agent

- 框架（Python/.NET）：图工作流、checkpointing、streaming、human-in-the-loop、time-travel、OpenTelemetry、middleware。
- **无独立外部托管控制协议**——"Agent API" 概念是框架内 API（ADR-0011），不是外部控制协议。
- **托管形态**：helper-first hosting（`agent-framework-hosting-a2a`/`-mcp`/`-responses`/`-telegram` 转换包 + Foundry 云）——即"用 MAF 构建 agent，再暴露成 A2A/MCP/Responses 服务"。
- **结论**：框架内 HITL 与 LangGraph 同级，但要求 agent 构建在框架上，对黑盒 kimi 无效。

### LangGraph / LangSmith Deployment（原 LangGraph Platform）—— 框架内动作级介入最强

- 定位：low-level orchestration runtime（durable execution, streaming, human-in-the-loop, persistence），39.3k★。Agent Server：assistants（配置）/threads（状态）/runs（工作量），外部经 HTTP API 驱动。
- **动作级控制（框架内最强）**：`interrupt()` 可放**任意位置含工具内部**——官方文档明确 "Pause before executing tool calls to review and edit the tool call before execution"、"Review and edit state"；恢复用 `Command(resume=...)`（resume 值成为 interrupt 返回值）；静态断点 `interrupt_before/after`；checkpoint 持久化 → 可跨进程/跨时点恢复。
- **可观测性**：`stream.messages`（token 级）、`stream.values`（每步完整状态快照）、`stream.interrupts`、time-travel 回放。
- **局限**：不是中立 wire 协议——agent 必须用 LangGraph 构建；介入点由 graph 代码里埋的 interrupt 决定（合作式，但状态全可见，比 A2A 强一个量级）。

### OpenAI Agents SDK / AgentKit —— SDK 内动作级审批真实存在，但全在进程内

- **Agents SDK**（28.5k★）：`@tool(needs_approval=True)` → model 发工具调用时 runner 求值审批规则 → run 暂停 → `RunResult.interruptions` 含 `ToolApprovalItem`（agent.name/tool_name/arguments，含 handoff/嵌套 Agent.as_tool 场景）→ `state.approve/reject` → `Runner.run(state)` 续跑；**`RunState` 可序列化（to_string/from_string）支持跨进程持久化暂停态**；Guardrails=输入/输出校验门（可编程，进程内）。
- **Responses API**：云模型 API（client-server），无外部 runtime 控制。
- **AgentKit**（DevDay 2025）：产品平台（Agent Builder/Connector Registry/ChatKit/Evals/Guardrails），非协议；且官方公告 Agent Builder/Evals 正在收缩。
- **结论**：机制与 LangGraph 同级但全部在进程内；无跨 runtime 的托管控制协议。

### MCP（排除确认）

- 官方定位：agent→tool 通信（tools/resources/prompts 请求-响应），**无 agent 生命周期、状态、执行控制语义**。与 A2A 互补（A2A 官方文档原话 "not a replacement for MCP"）。确认排除。

### Anthropic ACP（基线，本项目现用）—— 协议原生动作级控制最强

- 设计模型是**唯一以"宿主为核心参与者"**的：agent 作为 server，宿主(editor)作为 client，**agent 的工具调用以消息形式发给宿主、由宿主执行**——协议天然让宿主看到/介入每次动作；`request_permission` 扩展提供审批。
- 已确认的 kimi 局限（ext_notification 不消费、session/prompt 重 turn、critic 只对 sdk 原生 Agent 有效）是**"协议支持但 kimi 实现缺失"**，不是协议本身不支持该方向。

## 高侵入性控制能力谱系

```mermaid
graph TD
    subgraph L1["任务级·黑盒对等（侵入性最低）"]
        A2A["A2A<br/>agent↔agent 任务级<br/>Opaque Execution 刻意不透明"]
        MCP["MCP<br/>工具面<br/>无执行控制语义"]
    end

    subgraph L2["协议级·宿主托管 agent（侵入性最高）"]
        ACP["Anthropic ACP<br/>host-executes-tools + request_permission<br/>宿主可见完整消息流"]
    end

    subgraph L3["框架内·动作级介入（需重写 runtime）"]
        LANG["LangGraph<br/>工具内 interrupt + checkpoint + 全状态流"]
        OA["OpenAI Agents SDK<br/>needs_approval + RunState"]
        AGACP["AGNTCY ACP<br/>thread/run/interrupt（合作式，早期）"]
        MAF["微软 Agent Framework<br/>框架内 HITL"]
    end

    MCP -. 工具面补充 .-> ACP
    AGACP -. 协议化 .-> LANG
    MAF -. 转换包 .-> A2A

    style A2A fill:#ffd6d6
    style MCP fill:#ffd6d6
    style ACP fill:#d6f5d6
    style LANG fill:#e6f0ff
    style OA fill:#e6f0ff
```

## 决策视角：换协议 vs 不换

```mermaid
graph LR
    A["业务需求<br/>高侵入性控制"] --> B["ACP 方案<br/>检查点+审批+可观测 ✅<br/>流式提醒 ❌（kimi 缺失）"]
    B --> C{"核心痛点在哪？"}
    C -->|"轻量流式提醒"| D["所有协议均无此原语<br/>（行业空白）"]
    C -->|"动作级控制"| E["ACP 协议级已具备<br/>换协议反而退化"]
    D --> F["壳层自建 side-channel<br/>（serve 端点 + 事件注入）"]
    E --> F
    F --> G["不换 ACP<br/>自建提醒通道"]
```

## 结论 / 与本项目的相关性

1. **A2A 完全不适合本项目**——"Secure & Opaque" 是它的设计卖点，换 A2A 会让动作级检查点/外部审批/状态可观测全部退化到任务级，比现在更差。AGNTCY ACP / MCP 同样不合适（合作式或工具面）。
2. **Anthropic ACP 协议本身就是动作级控制最强的**——host-executes-tools + request_permission 让宿主天然看到/介入每次动作。本项目的痛点（轻量流式提醒）是 **kimi 黑盒实现缺失**，不是协议不支持该方向。
3. **"轻量流式提醒注入（执行中不打断的 client→agent 通知）"是全行业空白**——A2A 的流式/push 是 server→client 方向；client→agent 只有完整 turn。这条通道本质上是"宿主对 runtime 的带外通知"，只能靠 runtime 实现方提供，或壳层自建 side-channel（本项目的 serve 端点 + 事件注入，即方案 A 的形态）。
4. **若真要换方向**：LangGraph/LangSmith Agent Server 形态（threads+runs+interrupts+全状态流）是框架级动作介入最强的，或 AGNTCY ACP（其协议化尝试）——但前提是**放弃 kimi 黑盒、改用可编程 runtime**，这是架构级取舍不是协议替换。
5. **本项目决策**：**不换 ACP**。继续走"ACP 会话（动作级检查点+审批已具备）+ 壳自建提醒 side-channel（方案 A 事件流）"路线；critic 机制的"对 ACP 无效"结论意味着动作级流式评估这条路对 kimi 走不通，需用工具面约束（小脑 cu_*）补动作级底线。

## 引用来源

**A2A**
- [A2A 官方站（总览/治理/What A2A Is Not）](https://a2a-protocol.org/latest/)
- [A2A 规范 v1.0（operations/task lifecycle/streaming/push/opaque 表述）](https://a2a-protocol.org/latest/specification/)（源码 [docs/specification.md](https://github.com/a2aproject/A2A/blob/main/docs/specification.md)）
- [A2A a2a.proto（TaskState 枚举 + Part oneof 无 function-call，实证）](https://github.com/a2aproject/A2A/blob/main/specification/a2a.proto)
- [Life of a Task（input-required 语义）](https://github.com/a2aproject/A2A/blob/main/docs/topics/life-of-a-task.md)
- [Streaming and Async（SSE + push notification 细节）](https://github.com/a2aproject/A2A/blob/main/docs/topics/streaming-and-async.md)
- [Key Concepts（opaque black-box 表述）](https://github.com/a2aproject/A2A/blob/main/docs/topics/key-concepts.md)
- [A2A × MCP 对比](https://github.com/a2aproject/A2A/blob/main/docs/topics/a2a-and-mcp.md)

**AGNTCY**
- [AGNTCY 官网（LF 项目）](https://agntcy.org/)
- [AGNTCY 文档（SLIM/OASF/Directory/Identity/Observability/CSIT）](https://docs.agntcy.org/)
- [SLIM 仓库（"transport layer for A2A and MCP"）](https://github.com/agntcy/slim)
- [AGNTCY ACP 规范（OpenAPI：thread/run/interrupt/resume 操作清单）](https://github.com/agntcy/acp-spec)
- [workflow-srv（AgWS：用 ACP 暴露任意框架 agent）](https://github.com/agntcy/workflow-srv)

**Microsoft**
- [Microsoft Agent Framework 仓库](https://github.com/microsoft/agent-framework)
- [MAF Python hosting spec（helper-first 托管模型）](https://github.com/microsoft/agent-framework/blob/main/docs/specs/002-python-hosting-channels.md)
- [MAF ADR-0032（.NET 托管 protocol helpers）](https://github.com/microsoft/agent-framework/blob/main/docs/decisions/0032-dotnet-hosting-protocol-helpers.md)

**LangGraph**
- [LangGraph 概述（runtime：durable execution/streaming/HITL）](https://docs.langchain.com/oss/python/langgraph/)
- [LangGraph Interrupts（工具内 interrupt、approve/reject、checkpoint、resume、breakpoint）](https://docs.langchain.com/oss/python/langgraph/human-in-the-loop/)
- [LangSmith Deployment（Agent Server：assistants/threads/runs）](https://docs.langchain.com/langsmith-deployment/)

**OpenAI**
- [OpenAI Agents SDK 仓库](https://github.com/openai/openai-agents-python)
- [Agents SDK HITL 文档（needs_approval → interruptions → approve/reject → durable RunState）](https://openai.github.io/openai-agents-python/human_in_the_loop/)
- [OpenAI AgentKit 官方发布（DevDay 2025）](https://openai.com/index/introducing-agentkit/)

**MCP / Anthropic ACP**
- [MCP 官网（agent↔tool 定位）](https://modelcontextprotocol.io/)
- [Anthropic Agent Client Protocol 仓库（agent-as-server / host-executes-tools 模型）](https://github.com/agentclientprotocol/agent-client-protocol)

**诚实标注**：LangGraph 平台文档已迁移至 LangSmith Deployment 名下，Agent Server API reference 页面返回 404（迁移中），平台侧证据以官方概述页 + OSS interrupt 文档为准；AGNTCY 各组件均处于早期（SLIM 为 IETF draft）；星级数据为 2026-08-10 GitHub API 实测值。
