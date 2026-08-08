# 调研：行业 agent 架构分层抽象规范——mypi computer-use 命名对齐验证

> 创建日期: 2026-08-06 04:45
> 场景: 验证 mypi computer-use 命名（壳 = 统一 agent 抽象层 / openhands-client = agent 交互层）是否对齐行业 agent 分层抽象规范，必要时修正术语表

> 调研日期: 2026-08-06
> 来源: 官方文档（anthropic.com / openai.github.io / learn.microsoft.com / google.github.io / a2a-protocol.org / modelcontextprotocol.io / agentclientprotocol.com / docs.openhands.dev / arxiv.org）+ 本地源码（`D:/learn/agent/openhands-sdk`、`D:/learn/agent/kimi-code`）+ 已有调研（research/2026-07-28-0000-openhands-agent-canvas.md、2026-08-03-0154-openhands-agent-sdk.md、2026-08-04-0645-openhands-acp-client.md）+ 术语表（built-in-cli/check/terminology.md）
> 依据类型标注: 【官方文档】= 厂商/标准组织一手规范；【源码/本地取证】= 本地仓库代码；【博客/二手】= 非官方来源或未能一手核验；【推断】= 本文分析

---

## 1. 核心结论（一句话）

**mypi 的命名与行业主流不冲突且对齐良好**："壳（统一 agent 抽象层）"精确对应行业对"统一 agent 后端 + 统一状态机/事件流"这一层的标准称呼——**agent server / agent runtime**（OpenHands 官方就叫 `agent-server`，微软 Foundry 叫 `Agent Runtime`，Google 叫 `Agent Runtime`）；"openhands-client（agent 交互层）"对应 ACP 协议中的 **Client** 角色与 OpenHands SDK 侧的 **RemoteConversation / SDK client**。行业**没有**比"agent server / agent runtime"更贴切的单一名词来描述我们壳的角色，**无需改名**，术语表只需补"行业对齐映射"注记即可（可选）。

> 与 mypi 的相关性: 本报告结论不要求改任何代码或术语表词条；仅在术语表"壳"条目语义列补充一句行业对齐映射（壳 ≈ agent server / agent runtime）即为完整闭环。未照搬的：微软/Google 的云托管形态（我们自托管），编排层语义（我们不把壳叫 orchestration）。

---

## 2. 行业分层全景（协议层 / runtime 层 / 服务层 / 编排层 / 应用层）

综合 Anthropic / OpenAI / 微软 / Google / OpenHands 的架构叙述，行业对 agent 平台的共识分层如下（自底向上）：

```mermaid
flowchart TD
    subgraph L1["① 模型与工具层"]
        LLM[LLM 模型<br/>Foundry 模型目录 / Vertex / Responses API]
        MCP[MCP = 工具/能力协议<br/>agent ↔ 工具/数据源标准化]
        A2A[A2A = agent ↔ agent 通信协议<br/>跨平台任务委托（Linux Foundation）]
    end
    subgraph L2["② 被管 agent 执行层（单 agent 运行时）"]
        RUNTIME[agent runtime（单 agent 实例）<br/>推理-动作循环 + 工具面 + 上下文 + 权限<br/>kimi per-agent runtime / OpenAI Agents SDK Runner]
    end
    subgraph L3["③ 统一 agent 服务层（本调研核心）"]
        SERVER[agent server / agent runtime（服务形态）<br/>统一会话管理 + 状态机 + 事件流 + 审批<br/>OpenHands agent-server / 微软 Foundry Agent Runtime / 谷歌 Agent Runtime / Anthropic CAS]
    end
    subgraph L4["④ 编排与交互层"]
        ORCH[orchestration 编排<br/>多 agent 协调：handoff / manager / workflow 图<br/>OpenAI / AutoGen / MAF]
        CLIENT[agent client 交互端<br/>ACP Client（IDE）/ OpenHands SDK client（RemoteConversation）<br/>mypi openhands-client 交互层]
    end
    subgraph L5["⑤ 边缘层"]
        GW[gateway<br/>路由 / 缓存 / 限流 / 可观测（AI gateway）]
    end

    L1 --> L2
    L2 --> L3
    L3 --> L4
    L4 --> L5
```

**分层要点**：

| 层 | 管什么 | 代表术语 | 权威来源 |
|----|--------|---------|---------|
| ① 模型与工具层 | 模型推理 + agent 获取工具/数据的能力 | Responses API / MCP / A2A | [Foundry Agent Service](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview)、[MCP](https://modelcontextprotocol.io/introduction)、[A2A](https://a2a-protocol.org/latest/) |
| ② 被管 agent 执行层 | **单个** agent 实例的推理-动作循环 | agent runtime / per-agent runtime | [kimi-code 源码](https://github.com/MoonshotAI/kimi-code)（本地 `packages/agent-core-v2`）、[OpenAI Agents SDK](https://openai.github.io/openai-agents-python/) |
| ③ 统一 agent 服务层 | **多个/任意** agent 归一为统一会话：生命周期、状态机、事件流、审批 | **agent server / agent runtime（服务形态）** | [OpenHands docs](https://docs.openhands.dev/sdk/arch/overview)、[Foundry Agent Service](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview) |
| ④ 编排与交互层 | 多 agent 协调（编排）；用户/宿主 ↔ agent 的交互端（客户端） | orchestration / client | [OpenAI orchestration](https://openai.github.io/openai-agents-python/agent-orchestration/)、[ACP v1 overview](https://agentclientprotocol.com/protocol/v1/overview.md) |
| ⑤ 边缘层 | 对外 API 流量的路由/缓存/限流/可观测 | gateway | [Cloudflare AI Gateway](https://developers.cloudflare.com/ai-gateway/) |

> 核心观察：**"统一 agent 后端 + 统一状态机/事件流"这一层的行业叫法收敛为两个词——`agent server`（进程/服务形态，OpenHands、Anthropic）与 `agent runtime`（托管服务形态，微软、谷歌）**。两者语义重叠：都是"托管 agent、管理会话生命周期与执行"的服务层；差别在形态（自托管进程 vs 云托管平台组件）。【推断：基于下表各家官方用词归纳】

---

## 3. 各来源分层定义

### 3.1 Anthropic

- **workflow vs agent 的划分**（行业最常引用的定义）【官方文档】：[Building Effective Agents](https://www.anthropic.com/engineering/building-effective-agents)
  - *Workflows are systems where LLMs and tools are orchestrated through predefined code paths.*（工作流 = LLM 与工具沿**预定义代码路径**被编排）
  - *Agents are systems where LLMs dynamically direct their own processes and tool usage, maintaining control over how they accomplish tasks.*（agent = LLM **动态**主导自己的流程与工具使用）
  - 二者都归入 `agentic systems`；agent 典型实现是 *"LLMs using tools based on environmental feedback in a loop"*（用工具 + 环境反馈的循环）。
- **分层观点**：Anthropic 不推销多层平台，主张"从 LLM API 直连开始，需要再加复杂度"；其工具层标准是 MCP（见 3.5）。【官方文档】
- **"agent server" 数据点**：Anthropic 的 Claude Agent SDK 文档体系中有 **Claude Agent Server（CAS）**——把 Claude Code 托管为 HTTP 服务供远程控制的 server 形态。【二手，未一手核验：docs.claude.com 在本调研环境不可达（网络错误），仅凭 [claude-agent-sdk README](https://github.com/anthropics/claude-agent-sdk) 与公开信息转述，引用时请以官方文档为准】

### 3.2 OpenAI

- **Agent 平台分层最薄**：OpenAI 不提供"托管多 agent 的统一后端"云服务；其分层是 **Responses API（模型+工具入口）→ Agents SDK（进程内运行时）→ 你的应用**。【官方文档】[OpenAI Agents SDK](https://openai.github.io/openai-agents-python/)："Use the Responses API directly when you want to own the loop, tool dispatch, and state handling yourself... Use the Agents SDK when you want the **runtime** to manage turns, tool execution, guardrails, handoffs, or sessions"——即"管理 turn/工具执行/会话"的是 SDK 的 **runtime**（进程内，非服务层）。
- **编排术语**：【官方文档】[Agent orchestration](https://openai.github.io/openai-agents-python/agent-orchestration/)：*Orchestration refers to the flow of agents in your app. Which agents run, in what order, and how do they decide what happens next?* 两种模式：LLM 决策（handoffs/manager-style）与代码编排（chain/parallel/while-loop）。

### 3.3 微软（Foundry Agent Service / AutoGen / Agent Framework）

- **Foundry Agent Service**（Azure AI Foundry 更名后的官方名）【官方文档】：[Microsoft Foundry Agent Service](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview) 的关键组件表：
  - **Agent Service** = *managed platform for building, deploying, and scaling AI agents*（托管平台总称）
  - **Agent Runtime** = *Hosts and scales prompt agents and Hosted agents. **Manages conversations, tool calls, and agent lifecycle.*** —— ⭐ 这正是"统一 agent 后端 + 统一状态机/事件流"这一层的官方命名
  - **Hosted agents** = 你的 agent 代码（Agent Framework / LangGraph / OpenAI Agents SDK / Anthropic Agent SDK / 自研）打包成容器由 Foundry 运行 = 平台背后的"agent 后端"
  - **Responses API** = 统一模型与工具入口
- **AutoGen**（维护模式）与 **Microsoft Agent Framework（MAF）**【官方仓库 README】：[autogen](https://github.com/microsoft/autogen) / [agent-framework](https://github.com/microsoft/agent-framework)
  - AutoGen 定位：*framework for creating multi-agent AI applications*；Core API 提供 *message passing, event-driven agents, and local and distributed runtime*（注意此处 runtime = 进程内执行运行时）。
  - MAF 定位：*consistent foundation for building, **orchestrating**, and operating agent systems*；编排用 **graph-based workflows**（sequential / concurrent / handoff / group collaboration），跨运行时互操作走 **A2A 与 MCP**。

### 3.4 Google（ADK / A2A）

- **ADK（Agent Development Kit）**【官方文档】：[google.github.io/adk-docs](https://google.github.io/adk-docs/)——开源 agent 开发框架（Python/TS/Go/Java/Kotlin）。部署目标明确叫 **Agent Runtime**：*"When deploying to Google Cloud via **Agent Runtime** (Agent Platform), Cloud Run, or GKE, your agents instantly inherit managed infrastructure..."*——谷歌把"托管运行 agent 的服务层"叫 **Agent Runtime（Agent Platform）**。
- **A2A（Agent2Agent Protocol）**【官方文档】：[a2a-protocol.org](https://a2a-protocol.org/latest/)——Google 发起、捐给 Linux Foundation 的 **agent 间通信协议**（跨框架互操作：LangGraph/CrewAI/Semantic Kernel/自研）。明确自我边界：*Not a sub-agent or tool-call protocol*（不管 agent 与自身子 agent/工具通信）、*Not a replacement for MCP*（MCP 管 agent↔工具，A2A 管 agent↔agent）。

### 3.5 MCP（Model Context Protocol）

【官方文档】[modelcontextprotocol.io/introduction](https://modelcontextprotocol.io/introduction)：*MCP is an open-source standard for connecting AI applications to external systems*（数据源/工具/工作流），"像 AI 应用的 USB-C 口"。**统一的对象 = agent 获取外部能力的方式（工具/数据/资源）**——工具层协议，`client ↔ server` 结构（AI 应用是 client，外部系统是 server）。

### 3.6 ACP（Agent Client Protocol）

【官方文档】[agentclientprotocol.com](https://agentclientprotocol.com/) + [v1 overview](https://agentclientprotocol.com/protocol/v1/overview.md) + [architecture](https://agentclientprotocol.com/get-started/architecture.md)：

- 定位：*standardizes communication between code editors/IDEs and coding agents*（类似 LSP 之于语言服务器）。**统一的对象 = 宿主（client）如何控制 agent**——会话生命周期（new/load/resume）、prompt 回合、事件流（`session/update`）、审批（`session/request_permission`）、cancel。
- 角色定义（v1 overview 原文）：
  - **Agent** = *programs that use generative AI to autonomously modify code. They typically run as subprocesses of the Client.*（= 被管 agent 后端，对应我们的"小脑"）
  - **Client** = *provide the interface between users and agents... manage the environment, handle user interactions, and control access to resources.*（= 交互端/宿主，对应我们的"openhands-client 交互层"的协议角色，以及壳的 ACP client 面）
- 传输：本地 stdio JSON-RPC / 远程 HTTP/WebSocket；复用 MCP 类型（有 RFD "MCP-over-ACP: MCP Transport via ACP Channels" 说明两协议如何组合）。

### 3.7 OpenHands 生态（重点：上游怎么自称）

- **官方文档（docs.openhands.dev/sdk/arch/overview）**【官方文档】：[Overview](https://docs.openhands.dev/sdk/arch/overview)
  - 四包架构，其一是 **Agent Server Package（openhands.agent_server）**：*"FastAPI-based HTTP/WebSocket server for remote agent execution"*，提供 REST/WS 端点（conversations/bash/files/events/desktop/VSCode）、**isolated per-user sessions**、OpenAI 兼容 `/v1/chat/completions`。
  - 部署模式：本地单进程（LocalWorkspace）vs 生产/沙箱（**RemoteWorkspace auto-spawns agent-server in containers**）。
- **SDK README（本地 `D:/learn/agent/openhands-sdk/README.md` + [GitHub](https://github.com/OpenHands/software-agent-sdk)）**【官方文档/源码取证】：*"agents can either use the local machine as their workspace, or run inside ephemeral workspaces (e.g. in Docker or Kubernetes) **using the Agent Server**."*
- **技术报告（arXiv:2511.03690，MLSys 2026）**【官方论文】：[abstract](https://arxiv.org/abs/2511.03690)——宣称相比 OpenAI/Claude/Google 的 SDK，OpenHands 独特整合了 *"native sandboxed execution, **lifecycle control**, model-agnostic multi-LLM routing, and built-in security analysis"* 以及 *"integrated REST/WebSocket services"*。**lifecycle control + REST/WS 服务 = 我们壳（统一 agent 抽象层）的上游官方自述**。
- **RemoteConversation（本地源码取证）**【源码取证】：`openhands-sdk/openhands/sdk/conversation/impl/remote_conversation.py:694,737`——`class RemoteConversation(BaseConversation)`，docstring 原文 *"Remote conversation proxy that talks to an agent server."*。即 OpenHands 官方把"消费 agent-server 的那一侧"命名为 SDK client / RemoteConversation。
- **既有本地调研**：research/2026-07-28-0000-openhands-agent-canvas.md（Agent Canvas = *"self-hosted developer control center for coding agents"*，管理多 agent 的运维平台）+ research/2026-08-03-0154-openhands-agent-sdk.md（两层协议栈：前端/控制面只消费 agent-server REST/WS，agent 后端对前端不可见）+ research/2026-08-04-0645-openhands-acp-client.md（ACPAgent 是 ACP client，kimi 是 ACP server）。

---

## 4. MCP vs ACP：统一的对象不同

| 维度 | MCP（Model Context Protocol） | ACP（Agent Client Protocol） | A2A（Agent2Agent） |
|------|------------------------------|------------------------------|--------------------|
| 统一什么 | **能力**：agent 如何连接工具/数据/资源 | **控制**：宿主如何管理/驱动 agent（会话/事件流/审批） | **通信**：agent 间如何委托任务/交换结果 |
| 一句话 | agent ↔ 工具 | 宿主 ↔ agent | agent ↔ agent |
| 属于哪层 | ① 工具层 | ③④ 服务/交互层之间的协议（宿主侧控制被管 agent） | ①④ 跨平台编排层 |
| 角色 | AI 应用 = client；外部系统 = server | 编辑器/宿主 = client；被管 agent = server | 双方都是 agent |
| 与 mypi 的关系 | 小脑工具通道（screen_* 经 MCP 传给 kimi） | 壳↔小脑交互协议（ACP v1，当前实际跑） | 未使用（未来多 agent 演进可参考） |
| 来源 | [modelcontextprotocol.io](https://modelcontextprotocol.io/introduction) | [agentclientprotocol.com](https://agentclientprotocol.com/) | [a2a-protocol.org](https://a2a-protocol.org/latest/) |

> A2A 官方明确："MCP is for **agent-to-tool** communication... A2A is for **agent-to-agent** communication"（[A2A docs](https://a2a-protocol.org/latest/)）；ACP 官方定位是"编辑器↔编码 agent"的控制协议（[ACP](https://agentclientprotocol.com/)）。三者互补不竞争——这与术语表"ACP = 管控协议，不是观测协议/工具协议"的既有结论一致。

---

## 5. 术语辨析表（agent runtime / server / gateway / control plane / orchestration / backend）

| 术语 | 行业定义（权威来源） | 形态 | 与 mypi 各层的关系 |
|------|---------------------|------|-------------------|
| **agent runtime** | 两层含义：<br>(a) **单 agent 执行运行时**——OpenAI：*"the runtime [manages] turns, tool execution, guardrails, handoffs, or sessions"*（[OpenAI Agents SDK](https://openai.github.io/openai-agents-python/)）；kimi-code：per-agent runtime（[kimi-code 源码](https://github.com/MoonshotAI/kimi-code)，本地 `packages/agent-core-v2`）<br>(b) **托管服务层**——微软 Foundry：*"Agent Runtime hosts and scales... manages conversations, tool calls, and agent lifecycle"*（[Foundry](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview)）；谷歌：部署到 *"Agent Runtime (Agent Platform)"*（[ADK](https://google.github.io/adk-docs/)） | (a) 进程内组件 / (b) 服务层 | 壳（统一 agent 抽象层）≈ (b) 含义；小脑 = kimi agent runtime = (a) 含义。**同一个词两层意思，术语表已区分**（壳 ≠ kimi agent runtime） |
| **agent server** | 提供远程 agent 执行的 HTTP/WS 服务端：OpenHands agent-server = *"FastAPI-based HTTP/WebSocket server for remote agent execution"*（[docs.openhands.dev](https://docs.openhands.dev/sdk/arch/overview)）；Anthropic CAS（Claude Agent Server，托管形态）【二手见 §3.1】 | 常驻服务进程 | **壳 = 完全同名同层**（壳本体就是 openhands-acp-agent-server） |
| **agent service** | 托管 agent 的云平台/服务：微软 *"Agent Service is a managed platform for building, deploying, and scaling AI agents"*（[Foundry](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview)）；AWS Bedrock AgentCore 同类【未能一手抓取 AWS 页面，仅按公开信息】 | 云托管平台 | 壳是它的自托管形态（self-hosted 版） |
| **orchestration** | *"the flow of agents in your app. Which agents run, in what order..."*（[OpenAI](https://openai.github.io/openai-agents-python/agent-orchestration/)）；Anthropic orchestrator-workers 工作流（[Anthropic](https://www.anthropic.com/engineering/building-effective-agents)）；AutoGen/MAF 图式编排（[MAF](https://github.com/microsoft/agent-framework)） | 模式/框架能力 | **不在壳**。壳管的是**单个**被管会话的托管；编排 = 多 agent/多任务协调，mypi 侧在 openhands-client 的 workflow 注入（业务逻辑），未来多小脑时才会真正用到"编排"层 |
| **control plane** | 云原生借词：K8s *"Control Plane Components — Manage the overall state of the cluster"*（[Kubernetes docs](https://kubernetes.io/docs/concepts/overview/components/)）；**agent 语境无统一官方定义**，社区借喻"管理 agent 生命周期/状态/审批的管控面"【推断】 | 概念（借喻） | 壳的"状态机 + 审批 + 控制面命令"职责**属性上**接近 control plane，但该词非 agent 行业标准术语，不建议作为主命名 |
| **gateway** | 边缘层：*"observe and control your AI applications... caching, rate limiting, request retries, model fallback"*（[Cloudflare AI Gateway](https://developers.cloudflare.com/ai-gateway/)）；LLM/API gateway（LiteLLM 类，本地调研 research/2026-08-04-1320-ts-llm-gateway-litellm-win-wheel.md） | 边缘代理 | 与壳/交互层均**不是**：gateway 不做会话管理/状态翻译/业务逻辑，只做流量层路由与治理。mypi 无此层（未来对外暴露 agent API 时才考虑） |
| **agent backend** | 通用词，无单一权威定义：指平台背后被托管的具体 agent 实现——微软 *"Hosted agents — your agent code, run by Foundry"*（[Foundry](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview)）；ACP 语境 *"Agents... run as subprocesses of the Client"*（[ACP](https://agentclientprotocol.com/protocol/v1/overview.md)） | 通用概念 | 小脑（kimi acp）= 被管 agent 后端；壳把任意 agent 后端（acp/sdk 类型）归一为被管会话 |

> 一句话归类：**壳 = agent server / agent runtime（托管形态）；openhands-client = agent client / SDK client；小脑 = agent backend / agent runtime（单实例）；ACP = 控制协议；MCP = 工具协议；orchestration / control plane / gateway 都不是我们这一层的准确命名。**

---

## 6. 与 mypi 命名对照 + 修正建议

### 6.1 对照表

| mypi 命名（2026-08-06 定稿） | 行业对齐术语 | 依据 |
|------------------------------|-------------|------|
| 壳 = **agent-server（统一 agent 抽象层）** | **agent server / agent runtime（服务形态）** | OpenHands 官方同名词 `agent-server`（[docs](https://docs.openhands.dev/sdk/arch/overview)）；微软 Foundry 同角色官方名 **Agent Runtime**（[Foundry](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview)）；谷歌同名词 Agent Runtime（[ADK](https://google.github.io/adk-docs/)）；Anthropic CAS【二手】 |
| openhands-client = **agent 交互层** | **agent client / SDK client（RemoteConversation）** | ACP v1 官方角色 **Client**（"provide the interface between users and agents"）（[ACP](https://agentclientprotocol.com/protocol/v1/overview.md)）；OpenHands SDK 侧 **RemoteConversation** = "remote conversation proxy that talks to an agent server"（本地源码 `remote_conversation.py:737`） |
| 小脑 = kimi agent runtime | **agent runtime（单实例）/ agent backend** | kimi-code per-agent runtime（[kimi-code](https://github.com/MoonshotAI/kimi-code)）；ACP **Agent** 角色 = "run as subprocesses of the Client"（[ACP](https://agentclientprotocol.com/protocol/v1/overview.md)） |
| ACP = 壳↔小脑交互协议 | **ACP**（原词） | [agentclientprotocol.com](https://agentclientprotocol.com/) |

### 6.2 修正建议（结论：无需改名，仅两处可选注记）

1. **"壳 = 统一 agent 抽象层"不冲突，保留**。行业对"统一 agent 后端 + 统一状态机/事件流"的收敛命名就是 **agent server / agent runtime**；"统一 agent 抽象层"是它的准确中文描述（语义与微软 Agent Runtime 的官方定义逐条对应：conversations ↔ 被管会话、tool calls ↔ 事件流中的工具调用、agent lifecycle ↔ 8 态状态机）。**不建议**改用：
   - `agent orchestration layer` —— 编排是**多 agent 协调**（OpenAI 定义），壳是**单被管会话托管 + 统一抽象**，语义错位；
   - `agent gateway` —— gateway 是边缘流量层（路由/缓存/限流），不含状态机/事件流/审批；
   - `control plane` —— 云原生借词，agent 语境无统一官方定义，可作职责属性描述但不是标准名。
2. **"openhands-client = agent 交互层"不冲突，保留**。行业对该侧没有比"client"更细的统一命名（ACP 叫 Client，OpenHands 叫 SDK client/RemoteConversation）；"交互层"比"对接层"更能体现状态翻译 + 业务逻辑（2026-08-06 定稿理由成立）。术语表语义中已写明对应关系，无需改词。
3. **可选注记（建议做）**：在术语表"壳"条目语义列补一句——"行业对齐：agent server / agent runtime（微软 Foundry Agent Runtime 同角色官方命名；OpenHands 官方同名组件 agent-server）"，让"统一 agent 抽象层"的行业映射显式化。不新增禁用词，仅扩语义列（不违反 term-consistency 表结构）。

---

## 7. 对我们的启示

1. **命名已验证，对外叙事有了官方背书**：我们壳的角色在微软/谷歌/OpenHands 官方文档里都有同名词（agent server / agent runtime），未来写文档/对外交流可直接说"壳 = 自托管形态的 agent server（对齐微软 Foundry Agent Runtime 的职责）"，不再需要自造解释。
2. **ACP 官方文档是架构叙事的外部依据**：ACP v1 的 Agent/Client 角色划分与我们的"壳（ACP client 面）/ 小脑（被管 agent）/ 交互层（宿主侧 client 角色）"三角完全同构——引用 agentclientprotocol.com 即可向读者解释我们为什么这么分层。
3. **"agent runtime"一词两层含义，术语表已正确区分，后续写作保持警惕**：单实例执行运行时（kimi per-agent runtime / OpenAI SDK runtime）≠ 托管服务层（Foundry/谷歌 Agent Runtime）。我们的壳落在后者，小脑落前者。
4. **编排层是未来演进参照，不是当前命名**：若 mypi 未来同时管多个小脑/对接外部 agent，行业标准路径是 A2A（agent 间协议）+ ACP（控制协议）+ MCP（工具协议）组合（微软 MAF 已实践"orchestration via A2A and MCP"）；届时"编排"层才会进入架构图。
5. **OpenHands 上游自述验证了我们的判断**：其技术报告强调 lifecycle control + REST/WS 服务（arXiv:2511.03690），docs 把该层命名为 agent-server——我们术语表 2026-08-06 补的"统一 agent 抽象层"定位与上游官方叙事一致，不是我们的发明。

---

## 8. 来源清单

**官方文档/标准**
- Anthropic — [Building Effective Agents](https://www.anthropic.com/engineering/building-effective-agents)（workflow vs agent 定义）
- MCP — [What is MCP](https://modelcontextprotocol.io/introduction)
- ACP — [官网](https://agentclientprotocol.com/) / [v1 Overview](https://agentclientprotocol.com/protocol/v1/overview.md) / [Architecture](https://agentclientprotocol.com/get-started/architecture.md)（Agent/Client 角色、会话控制、MCP 组合）
- 微软 — [Foundry Agent Service](https://learn.microsoft.com/en-us/azure/ai-services/agents/overview)（Agent Service / Agent Runtime / Hosted agents）
- 微软 — [AutoGen README](https://github.com/microsoft/autogen) / [Agent Framework README](https://github.com/microsoft/agent-framework)（编排、A2A+MCP）
- Google — [ADK docs](https://google.github.io/adk-docs/)（Agent Runtime/Agent Platform 部署层）
- Google/Linux Foundation — [A2A Protocol](https://a2a-protocol.org/latest/)（agent 间协议、与 MCP 分工）
- OpenAI — [Agents SDK](https://openai.github.io/openai-agents-python/) / [Agent orchestration](https://openai.github.io/openai-agents-python/agent-orchestration/)
- OpenHands — [SDK Architecture Overview](https://docs.openhands.dev/sdk/arch/overview)（agent-server 定义）/ [SDK 技术报告 arXiv:2511.03690](https://arxiv.org/abs/2511.03690)
- Kubernetes — [Cluster Components](https://kubernetes.io/docs/concepts/overview/components/)（control plane 定义）
- Cloudflare — [AI Gateway docs](https://developers.cloudflare.com/ai-gateway/)（gateway 层定义）

**本地源码/已有调研**
- `D:/learn/agent/openhands-sdk`（SDK README、`openhands-agent-server/`、`remote_conversation.py:694,737`）
- `D:/learn/agent/kimi-code`（`packages/agent-core-v2` per-agent runtime、`packages/acp-adapter`）
- `D:/learn/mypi/project_develop_docs/research/`（2026-07-28-0000-openhands-agent-canvas.md、2026-08-03-0154-openhands-agent-sdk.md、2026-08-04-0645-openhands-acp-client.md、2026-08-04-1320-ts-llm-gateway-litellm-win-wheel.md）
- `D:/learn/mypi/built-in-cli/check/terminology.md`（computer-use 架构角色术语）
