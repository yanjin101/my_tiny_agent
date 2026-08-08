# Design: computer-use 壳（OpenHands 壳 + openhands-client 对接层 + 大脑介入）

> 创建日期: 2026-08-04 06:20
> 场景: 架构 spec（`specs/computer-use/architecture.md`）定稿后的实现设计。架构角色（2026-08-04 定稿）：**壳 = OpenHands**（software-agent-sdk，管理被管会话）；**小脑 = kimi agent runtime**（kimi acp = 其 ACP server 形态，被管 agent）；**ACP = 壳 ↔ 小脑交互协议**；**openhands-client = mypi 侧对接层**（`src/openhands-client/`：OpenHands 接口代码 + ACP 事件解析层代码 + 业务逻辑）；engine（`built-in-cli/computer-use/src/engine.ts`，MVP 验证产物）**仅作业务代码参考（screen_* 工具封装 + 确定性信号），不做集成**。机制参考 `research/2026-08-04-0645-openhands-acp-client.md`。本文回答 HOW，WHAT/WHY 见架构 spec（不复制其正文）。

## 1. 架构语义与定位

### 1.1 分层角色链（核心心智模型）

```
┌─────────────────────────────────────────────────────────────────────────┐
│  大脑（L4）= 主 agent + 用户                                              │
│  └─ 只定验收标准/最终结果；升级才介入；零 screen_* 调用                     │
└─────────────────────────────────────────────────────────────────────────┘
                    │  ① 进程内函数调用（控制面 API：run/resume/pause/abort/status...）
                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  openhands-client（src/openhands-client/，TS 模块）                       │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  OpenHandsTransport ← 内部可插拔传输件（对外不可见）                  │  │
│  │   = agent-server 的 REST/WS client                                  │  │
│  │     · 发起 HTTP 请求（sessionNew → POST /conversations 等）         │  │
│  │     · 订阅 WS 事件流（收事件）                                       │  │
│  └───────────────────────────────────────────────────────────────────┘  │
│  + InMemoryTransport（测试骨架，可插拔替换）                              │
└─────────────────────────────────────────────────────────────────────────┘
                    │  ② REST/WS（openhands-client 发请求 → 壳收请求）
                    │  ③ WS 事件流（壳推送 → openhands-client 订阅）
                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  壳 = OpenHands agent-server（openhands-acp-agent-server，Python 服务）   │
│  · 对外：REST 控制面 + WS 事件流 + OpenAI 兼容网关（server 角色，监听端口）  │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  ACPAgent（壳内，ACP client）—— ④ spawn + ⑤ 连 kimi                 │  │
│  └───────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
                    │  ⑤ ACP（JSON-RPC，壳内协议——openhands-client 感知不到）
                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  小脑（L3）= kimi agent runtime（kimi acp）                               │
│  · = ACP server = 壳视角的 agent 后端（被壳托管）                         │
│  · 语义判断 + 执行上下文记忆（被管 agent）                                │
│  · ──⑥ mcpServers stdio 转发──▶ screen 工具服务（MCP）                   │
└─────────────────────────────────────────────────────────────────────────┘
```

**逐段语义**：

| 段 | 谁 → 谁 | 协议 | 角色 | 关键点 |
|----|---------|------|------|--------|
| ① | 大脑 → openhands-client | 进程内函数调用 | 调用方 | openhands-client 对外 = 控制面 API（run/resume/pause/abort/status） |
| ②③ | openhands-client → 壳 | REST/WS | **REST/WS client** | 主动发请求 + 订阅事件流；壳是 server（监听端口） |
| ④⑤ | 壳内 ACPAgent → 小脑 | ACP JSON-RPC | **ACP client** | 壳内协议，openhands-client 感知不到（只解析事件格式） |
| ⑤ | 小脑（kimi acp） | ACP | **ACP server = agent 后端** | 被壳 spawn、被壳托管 |
| ⑥ | 小脑 → screen 工具服务 | MCP stdio | server 传递 | openhands-client 起的工具服务，经 `session/new` mcpServers 传 |

### 1.2 三个"不是"（防混淆）

| 说法 | 正解 |
|------|------|
| "openhands-client 是壳"？ | **不是**——壳 = OpenHands agent-server（server）；openhands-client 是它的 client |
| "OpenHandsTransport 是 server"？ | **不是**——它是 openhands-client 内部 REST/WS client（发请求/订阅） |
| "ACP 是 openhands-client 的协议"？ | **不是**——ACP 是壳内 ACPAgent ↔ 小脑的协议；openhands-client 只消费 agent-server REST/WS |

### 1.3 接口边界（防实现时搞混协议层）

openhands-client 的对外接口面 = **agent-server 方法（REST/WS 会话控制 + 事件流）**；**ACP / ACPAgent 是壳内部实现，不外露**——openhands-client 感知不到 ACP 的存在（仅解析事件流中转发出来的 ACP 事件格式 tool_call / agent_message_chunk / usage / request_permission）。agent-server 的会话控制方法在 acp 会话下由壳内 ACPAgent 支撑，这是壳内部接线，不影响 openhands-client 接口面。

### 1.4 架构角色（2026-08-04 定稿，防理解错误）

- **壳 = OpenHands**（software-agent-sdk / openhands-acp-agent-server）：管理被管会话——生命周期/8 状态机/事件流/审批。**壳是 OpenHands，不是 mypi 自研模块，也不是 engine.ts**
- **小脑 = kimi agent runtime**（kimi acp = 其 ACP server 形态 = agent 后端）：被管 agent，语义判断 + 执行上下文记忆
- **ACP = 壳内 ACPAgent ↔ 小脑的交互协议**（会话/prompt/事件流/审批/cancel/resume）
- **openhands-client = mypi 侧对接层**（`src/openhands-client/`）：OpenHands 接口代码 + ACP 事件解析层代码 + 使用 OpenHands 接口的业务逻辑；内部含 OpenHandsTransport（ITransport 实现，agent-server 的 REST/WS client，可插拔）
- **工具服务（业务参考，提取自 engine）**：screen_* 工具封装（nuphus adapter + 确定性信号），作为小脑的工具（经 ACP `session/new` 的 mcpServers 转发）

### 1.5 范围内 / 范围外

**范围内**：openhands-client 对接层模块设计（OpenHands 接口 + ACP 事件解析层 + 业务逻辑）、控制面命令、状态机落地（壳侧）、事件流协议、状态持久化、大脑介入通道、harness 约束强度层（审批决策器 + Stop 补充）、screen 工具服务提取清单。

**范围外（远期，不在本 design）**：`condense`（kimi 侧上下文压缩自管）、mypi 作为 agent 后端接入 agent-canvas（`research/2026-08-03-0154-...§13` 另一条线）、mypi hook 可阻断化（D4，阶段 2 终态）。**`fork` / `navigate` 已提前到本 design**（2026-08-04 拍板，§3.5.3 传输映射 + §4 命令）：事件树分支是"会话层中断可恢复"的真正机制，STUCK 第三张牌（回退换分支）——壳原生支持，transport 加映射即可，成本低。

### 1.6 设计约束（兼容 kimi 生态的初心，spec D2 落点）——本设计的一切实现选择受此约束，实现者不得偏离：

1. **mypi 是 Agent 本身（自研 agent），终态自洽**：壳 = OpenHands（管理被管会话），openhands-client 对接层（`src/openhands-client/`）封装其接口——不是临时壳；阶段 2 mypi hook 可阻断化后 harness 完全内迁，不依赖 kimi 运行时
2. **工具生态双端复用**：screen_* 工具按 kimi 生态标准定义（agents/mcpServers/skills/hooks 四件套对齐）——**同一套定义**阶段 1 由 kimi（kimi agent runtime 小脑）直接消费、阶段 2 mypi 内迁复用，**不重写**
3. **阶段 1 借 kimi 生态验证是手段，不是目的**：壳（OpenHands）+ ACP 控制 kimi 小脑是为了快速验证 harness 语义，终态是 mypi 自洽
4. **对齐行业事实标准**：hook 事件集 16 种 / 工具命名对齐 kimi 生态（OpenHands 也完整实现），未来接其他生态零映射

## 2. 架构总览

```mermaid
graph LR
    subgraph "大脑（L4）"
        MA[主 agent + 用户<br/>控制面 API 调用方]
    end
    subgraph "openhands-client 对接层（src/openhands-client/）"
        AD[OpenHands 接口封装 + 业务逻辑]
        OT[OpenHandsTransport<br/>agent-server 的 REST/WS client]
        ACPC[ACP 事件解析层<br/>@agentclientprotocol/sdk]
    end
    subgraph "壳 = OpenHands agent-server（openhands-acp-agent-server）"
        OH[被管会话管理 + 8 状态机<br/>事件流 + 审批]
        ACPA[壳内 ACPAgent<br/>ACP client]
    end
    subgraph "小脑（L3，被管 agent）"
        KA[kimi agent runtime<br/>kimi acp = ACP server = agent 后端]
    end
    subgraph "工具服务（业务参考，提取自 engine）"
        TOOL[screen_* 工具服务<br/>nuphus adapter + 确定性信号]
        NU[nuphus MCP]
    end

    MA --"控制面 API（进程内）"--> AD
    AD --> OT
    OT --"REST/WS"--> OH
    OH --> ACPA
    ACPA --"ACP（壳内协议，openhands-client 感知不到）"--> KA
    KA --"session/new mcpServers 转发"--> TOOL
    TOOL --> NU
```

**职责分工（架构角色定稿，防理解错误）**：

| 角色 | 组件 | 职责 |
|---|---|---|
| 壳 | **OpenHands**（software-agent-sdk） | 被管会话生命周期 + 8 状态机 + 事件流 + 审批（原生提供，mypi 不重复实现） |
| openhands-client 对接层 | **`src/openhands-client/`** | OpenHands 接口封装 + ACP 事件解析层 + 使用 OpenHands 接口的业务逻辑（workflow 注入 / 事件消费 / 大脑通道 / 审批决策） |
| 小脑 | **kimi agent runtime**（kimi acp = ACP server 形态） | 语义判断 + 执行上下文记忆（被管 agent，session 落盘可恢复） |
| 工具服务 | engine 业务参考（提取） | screen_* 工具封装 + 确定性信号（no_progress/content_changed/errHits） |

> **engine 的定位**（用户拍板）：`built-in-cli/computer-use/src/engine.ts` 是 MVP 验证产物，其壳逻辑（run/resume 驱动、MCP server 生命周期）被 **OpenHands 壳 + openhands-client 对接层**全面替代；**仅提取其业务封装作参考**——screen_* 工具定义（MCP_TOOLS）、确定性信号（digestPerceive：no_progress/content_changed/errHits）、节流（throttledMouse）、窗口事实（window-facts）、布局原语（win32-place）。提取清单见 §10。

## 3. 壳内 ACP 交互（ACPAgent ↔ 小脑）

> **壳内接线声明（2026-08-04）**：本节描述的是 **agent-server 壳内部** ACPAgent（ACP client）与小脑（kimi acp，ACP server）之间的交互——**openhands-client 不参与这段对话**，仅经 §3.5 的 agent-server REST/WS 消费其结果（解析事件流中转发出来的 ACP 事件格式）。本表是"壳内部怎么工作"的参考（对应 OpenHands `ACPAgent` 行为），不是 openhands-client 的接口契约。

| 阶段 | ACP 调用（壳内） | 说明 |
|---|---|---|
| 创建 | `session/new {cwd, mcpServers:{engine:{transport:stdio,...}}}` | **screen 工具服务作为 mcpServers 传入**（kimi 转发 stdio，screen_* 工具照常可用）；返回 session_id |
| 任务注入 | `session/prompt {content:[text, resource]}` | workflow 经 resource 块嵌入（对齐现有"引擎注入 workflow"） |
| 流式事件 | `session/update`（reverse-RPC） | `tool_call*` / `agent_message_chunk` / `usage` → 事件流分派（§7） |
| 工具审批 | `session/request_permission`（reverse-RPC） | 工具面审批决策器裁决（§9.1） |
| 打断 | `session/cancel` | 中断当前一轮（interrupt/abort） |
| 恢复 | `session/resume`（跳过历史回放）/ `session/load`（含回放） | 续跑同一会话，现场不丢 |
| 枚举 | `session/list` | 查询磁盘会话 |

**通道纪律**：ACP 通道 stdout 保持干净（仅 JSON-RPC），runtime 日志走 stderr（对齐 kimi `kimi acp` 行为）；prompt 期间定期发活动信号（防 idle 误杀，对齐 OpenHands `_maybe_signal_activity`）。

### 3.5 Transport 接入设计（openhands-client ↔ openhands-acp-agent-server，决策 2026-08-04）

> 场景：ITransport 真实后端落地——openhands-client 从 InMemory 骨架切换到真实 OpenHands 壳。决策依据：`research/2026-08-04-0645-openhands-acp-client.md`（RemoteConversation / WebSocketCallbackClient 取证）+ OpenHands 官方例子 `examples/02_remote_agent_server/09_acp_agent_with_remote_runtime.py`（ACPAgent + 远程运行时）。

#### 3.5.1 进程拓扑（谁 spawn 谁）

```mermaid
graph LR
    subgraph "openhands-client（TS，mypi 进程）"
        OC[openhands-client<br/>REST/WS client + 业务逻辑]
        TOOL[screen 工具服务<br/>MCP stdio server]
    end
    subgraph "openhands-acp-agent-server（Python 子进程）"
        AS[openhands-acp-agent-server<br/>REST + WS]
        ACP[会话内 ACPAgent<br/>ACP client]
    end
    subgraph "小脑（被管 agent）"
        KA[kimi acp<br/>ACP server]
    end

    OC --"spawn + REST/WS"--> AS
    OC --"spawn"--> TOOL
    AS --"spawn（acp_command）"--> ACP
    ACP --"ACP JSON-RPC"--> KA
    KA --"mcpServers stdio 转发"--> TOOL
```

| 进程 | 谁 spawn | 生命周期 | openhands-client 管吗 |
|------|---------|---------|---------------------|
| openhands-acp-agent-server（Python） | openhands-client（子进程） | run 启动 → cleanup 关闭 | ✅ spawn/关闭/崩溃检测 |
| kimi acp（小脑） | OpenHands ACPAgent（`acp_command`） | OpenHands 会话内 | ❌（壳管被管会话） |
| screen 工具服务（MCP stdio） | openhands-client（子进程） | 随会话启停 | ✅ spawn/关闭 |

#### 3.5.2 决策记录（2026-08-04 用户拍板）

| # | 决策 | 内容 |
|---|------|------|
| D-T-1 | OpenHands 接入形态 | **openhands-acp-agent-server（REST + WS）**——openhands-client 起 openhands-acp-agent-server 子进程，经 REST 控制面 + WS 事件流消费（RemoteConversation 模式）。不用 Python SDK 子进程（协议自定成本高） |
| D-T-2 | kimi acp 归属 | **OpenHands ACPAgent spawn**（`acp_command: ["kimi", "acp"]`）——kimi 生命周期归壳管，openhands-client 不直接碰 kimi 进程。✅ 启动形态已实测（2026-08-04 冒烟）：`kimi acp` 无参数，stdio ACP server；session/new 的 `mcpServers` 必须显式传数组（实测报错 `expected array, received undefined` 后修正） |
| D-T-3 | screen 工具服务 | openhands-client 起 MCP stdio server，经 ACP `session/new` 的 `mcpServers` 传 kimi（research 已取证：kimi 转发 stdio）；随会话启停 |
| D-T-4 | 状态机同步 | **engine.state = openhands-acp-agent-server 会话状态的镜像**——对齐 OpenHands RemoteState：`refresh_from_server` 拉取 + WS 事件 `update_state_from_event` 增量更新；openhands-acp-agent-server 是事实源，engine.state 是本地镜像（加速读/持久化） |
| D-T-5 | ITransport 映射 | ITransport 方法 → openhands-acp-agent-server REST 端点 + WS 事件（见 3.5.3），**不直接对 kimi 发 ACP** |
| D-T-6 | 验证环境 | 集成测试前提：Python + openhands-acp-agent-server 安装 + kimi acp 可用——环境搭建脚本（对齐 `scripts/setup-mcp.sh` 模式），见 3.5.5 |

> 接口边界见 §1.3（单一事实源，不重复）。

#### 3.5.3 ITransport → openhands-acp-agent-server 映射（已源码取证 + mock 单测锁定）

> ✅ **2026-08-04 已取证**（`conversation_router.py` / `event_router.py` / `sockets.py` / `conversation/request.py` / `settings/model.py`），端点/请求体为**路径契约**（非语义占位），且被 mock 单测锁定（`transport-openhands.test.ts` 12 用例）。真实 agent-server 的集成验证见 §3.5.5（生产阶段）。

| ITransport 方法 | openhands-acp-agent-server 调用（已取证） | 请求体 / 说明 |
|---|---|---|
| `sessionNew` | `POST /api/conversations` | `workspace: {kind:"LocalWorkspace", working_dir}`；`agent_settings: {agent_kind:"acp", acp_server:"custom", acp_command:["kimi","acp"], mcp_config?}`（ACPServerKind 无 kimi → custom）；`confirmation_policy: {kind:"NeverConfirm"}`；`stuck_detection: true`。响应 201 `ConversationInfo.id` |
| `sessionPrompt` | `POST /api/conversations/{id}/events` | `SendMessageRequest{role:"user", content:[{type:"text",text}], run:true}`——run=true 一次完成发消息+触发 loop（对齐 Python SDK send_message+run） |
| `sessionCancel` | `POST /api/conversations/{id}/interrupt` | 立即打断（cancel in-flight） |
| `sessionResume` | `POST /api/conversations/{id}/run` | 空 body——对既有会话 run = resume 语义 |
| `sessionList` | `GET /api/conversations/search` | 分页 `{items, next_page_id}`（`GET /conversations` 空路径是 batch-get 需 ids，非枚举） |
| `approvePermission` | `POST /api/conversations/{id}/events/respond_to_confirmation` | `{accept: bool, reason: string}`——accept=非 reject |
| `sessionFork` | `POST /api/conversations/{id}/fork`（**2026-08-04 拍板提前**） | `ForkConversationRequest{from_event_id?}`——null=整会话深拷贝，源会话不变（平行宇宙）；按 `from_event_id` 切片（"删掉卡住循环省 token"） |
| `sessionNavigate` | `POST /api/conversations/{id}/navigate`（**2026-08-04 拍板提前**） | `NavigateConversationRequest{event_id}`——就地 re-root HEAD 到指定事件，上下文 = active branch（O(1) 回退，废弃分支保留） |
| `onEvent` | WS `/sockets/events/{id}` 订阅 | 首消息 `{type:"auth", session_api_key}`；见 3.5.4 事件映射 |
| `close` | `DELETE /api/conversations/{id}` + 关 WS | cleanup 删除窗口；spawn 兜底 kill 见进程拓扑（§3.5.1） |

#### 3.5.4 事件映射（openhands-acp-agent-server WS → TransportEvent）

| openhands-acp-agent-server WS 事件 | TransportEvent | 说明 |
|---|---|---|
| `ConversationStateUpdateEvent` | （状态机输入，D-T-4） | 状态同步 + engine.state 投影 |
| `ACPToolCallEvent`（start/progress/terminal） | `tool_call_start/progress/terminal` | terminal 去重（§9.3） |
| `AgentMessageChunkEvent` | `agent_message_chunk` | 升级声明/escalate 提取（§8.3） |
| `UsageEvent` | `usage` | token 可观测性 |
| 审批事件（request_permission 转出） | `request_permission` | 审批决策器（§9.1） |

#### 3.5.5 验证分层策略（2026-08-04 决策：mock 锁定契约 + 真实依赖冒烟，壳集成推迟生产）

**背景**：真实 agent-server（openhands-sdk）在 Windows 安装受阻——硬依赖 `litellm==1.93.0` 在 PyPI **只发 Linux wheel（无 Windows wheel，1.60~1.93 全系实测）**，sdist 带 Rust 扩展（maturin），Windows 编译失败。litellm 在 ACPAgent 模式下仅做 cost/token 归属、**不参与 LLM 请求**（`settings/model.py` 注释原文）——纯装包必须带的重量，不为功能付费。

**验证分层**（按"测自己写的 + 测不可靠外部依赖"原则，不为验证而验证）：

| 层 | 验证对象 | 方式 | 状态 |
|----|---------|------|------|
| L1 单元 | openhands-client 状态机/命令/Fact/审批 | 单测（`openhands-client.test.ts` 23 用例） | ✅ 全过 |
| L2 契约 | OpenHandsTransport 端点/事件解析 | mock fetch/WS 单测（`transport-openhands.test.ts` 12 用例，契约=源码取证 §3.5.3） | ✅ 全过 |
| L3 真实依赖 | kimi acp = 可被壳 spawn 的 ACP server | 冒烟（`scripts/smoke-kimi-acp.mjs`：initialize + session/new 直连） | ✅ 通过（2026-08-04） |
| L4 生产集成 | 真实 agent-server ↔ openhands-client 全链路 | **已完成（2026-08-04）**：litellm 1.94.0 首发 Windows wheel（research `2026-08-04-1320-ts-llm-gateway-litellm-win-wheel.md`），openhands-sdk 约束升级 `>=1.94.0`（实测装 1.95.0 win wheel）；`npm run smoke:real-shell` 验证 sessionNew（ACPAgent + kimi acp）→ sessionPrompt → WS 事件流（状态 + kimi 回复）全通 | ✅ |

**不做什么**：不写 Node 假壳模拟 agent-server（2026-08-04 拍板弃用）——契约已被 L2 mock 单测锁定，真实网络栈是 Node 标准库无需自测；假壳与 transport 同源取证存在"一起错测试也绿"的失真风险。集成测试的验证对象是 mypi 侧代码（L1/L2 已覆盖），不是 OpenHands 内部实现。

## 4. 控制面命令（openhands-client 对外 API）

主 agent（大脑）经控制面 API 操控被管会话。API 形态：openhands-client 内部方法 + CLI 壳（bin/computer-use.js 或 openhands-client CLI 子命令）+ serve HTTP 端点（调试/常驻）。**实现经 openhands-acp-agent-server REST/WS（ITransport 映射见 §3.5.3），不直接对 kimi 发 ACP**：

| openhands-client 命令 | agent-server 实现（映射 §3.5.3） | 状态转换 | 语义 |
|---|---|---|---|
| `run [--workflow <f>]` | `sessionNew`（POST /conversations）+ `sessionPrompt`（POST /{id}/run） | `IDLE→RUNNING` | 清场 → spawn agent-server → 创建会话（agent = ACPAgent，acp_command 指向 kimi acp；mcpServers 传 screen 工具服务）→ 注入 workflow → 记 session_id → 置 RUNNING |
| `resume [--instruction <s>]` | `sessionResume` + `sessionPrompt`（POST /{id}/run 恢复） | `PAUSED / WAITING / STUCK / ERROR → RUNNING` | 恢复既有会话续接（跳过历史回放）；`--instruction` = 大脑指令（WAITING 恢复续跑时必带；STUCK 重试时可选） |
| `pause` | `POST /{id}/pause`（等当前工具调用完成 ≤15s） | `RUNNING→PAUSED` | 优雅暂停：session 保留（现场不丢，resume 续跑）——替代强杀。**2026-08-04 拍板：暂不实现**（无应用场景，接口语义保留；MVP 只实现 `interrupt`） |
| `interrupt` | `POST /{id}/interrupt`（立即） | `RUNNING→PAUSED` | 立即打断当前一轮（含 mid-LLM，不等 LLM 返回）；与 pause 差别 = 是否等待收尾，终态同为 PAUSED。**MVP 实现（computer-use 刚需：小脑卡长 LLM 调用时立即停；壳层原生支持，透传即可）** |
| `confirm` | 审批 `approvePermission`（approve_once）+ `sessionResume` | `WAITING→RUNNING` | 大脑确认升级点并给指令（对齐 OpenHands "二次 run 隐式确认，清标志继续同一任务"） |
| `abort` | `interrupt` + 弃会话（删除） | `STUCK / WAITING → IDLE` | 大脑放弃本轮：cancel + 弃 session + 重置状态；下次 run 是全新任务 |
| `finish` | 本地状态收尾（无 agent-server 对应） | `STUCK→FINISHED` / `WAITING→FINISHED`（**mypi 控制面自研决策边**，spec §3.6 拍板 2026-08-04） | 大脑决策中止收尾：记录中止原因到 state，走阶段 E 汇报，会话可被新消息重置接新任务。**WAITING 场景多一步：拒绝挂起确认请求**（对齐 `reject_pending_actions`，解除小脑阻塞——STUCK 场景无挂起动作，见 spec §5 待办 3） |
| `fork [--from <event_id>]` | `sessionFork`（POST /{id}/fork，**2026-08-04 拍板提前**） | 无（平行会话） | 复制会话到新 id（默认整拷贝；`--from` = 按事件切片）——STUCK 第三张牌之一：删掉卡住循环省 token / 平行宇宙试验；源会话不变 |
| `navigate <event_id>` | `sessionNavigate`（POST /{id}/navigate，**2026-08-04 拍板提前**） | `任意态 → 回退 HEAD` | 就地回退到指定事件，上下文 = active branch（O(1)）——STUCK 第三张牌：**回退换分支重试**（裁掉卡住循环，上下文干净）；废弃分支保留可再查/fork 回来。**ACP 张力**：壳侧事件树基于 ACP 转发事件重建，kimi 自身 session 历史独立——navigate 后壳重放给 kimi 的实际效果需壳对接实证（§11 开放问题 11 / D-T-3） |
| `status` | `sessionList` + 本地 state（GET /conversations + GET /{id}） | 无 | 输出 `execution_status` + `stage` + `checkpoint` + 会话信息 |
| `cleanup` | cancel 会话 + 关 WS + kill 残留兜底 | `任意态 → IDLE` | **本地清残留**（spec §3.1 定稿：cleanup 不属于状态机语义——DELETING 是壳删除窗口态，由壳驱动；cleanup 清完镜像重置 IDLE，可接新任务） |

**命令语义要点**：
- `run`/`resume` 互斥（对齐 OpenHands：已 RUNNING 时拒绝重复启动——409 语义）；`pause`/`interrupt` 仅 RUNNING 有效；`confirm` 仅 WAITING 有效
- 所有命令幂等或返回结构化错误（`{ok:false, error:"invalid_state:<当前状态>"}`），不抛裸异常
- 大脑经 Bash 调 CLI 壳；serve HTTP 端点扩展为 `/state /pause /resume /confirm /abort /finish`（调试/常驻形态）

## 5. 状态机落地

### 5.1 状态枚举与转换规则

8 状态枚举 + 转换规则表**直接引用** `specs/computer-use/architecture.md` §3.1/§3.2/§3.6——本文不复制（单一来源）。落地时逐边对照 spec §3.6 图的映射标注：程序化边由 openhands-client 代码强制，大脑边由控制命令触发，自研决策边 `STUCK→FINISHED`（2026-08-04 拍板保留）。

### 5.2 状态持久化（agent-scope state，对齐 OpenHands base_state 快照）

`.run/engine.state`（JSON，对齐 `base_state.json` 快照 + `__setattr__` autosave；语义对齐 kimi "agent-scope state container——可观测 + 随 agent 销毁"）。文件名 `engine.state` 为**历史命名**（继承自早期"引擎"设计，命名说明见 §7）——语义 = openhands-client 状态文件，与 `built-in-cli/computer-use/src/engine.ts` 无关：

```json
{
  "version": 1,
  "execution_status": "IDLE",
  "session_id": null,
  "workflow_ref": "workflow.md",
  "stage": null,
  "checkpoint": null,
  "escalation": null,
  "updated_at": "2026-08-04T06:20:00+08:00"
}
```

- **autosave**：任何状态/字段变更即写盘（对齐 OpenHands `__setattr__` 钩子）；批量变更用一次写（对齐 `with state:` 上下文批量提交）
- `execution_status` ∈ 8 枚举（字符串值对齐 OpenHands：`idle/running/paused/waiting_for_confirmation/finished/error/stuck/deleting`，**状态值语义与壳对齐，零映射**）
- `session_id`：`session/new` 返回的 kimi ACP session id
- `checkpoint`：最后阶段汇报摘要（`{"stage":"D","result":"ok"}` 等），resume 时注入小脑提示"从上次卡点继续"
- `escalation`：最近一次升级声明/审批上下文（WAITING/STUCK 时保留，供大脑决策）
- 恢复语义：`resume` 先读 state（对齐 OpenHands `create()` 恢复路径），无 state 或 state 无 session_id → 报错提示先 run

### 5.3 状态变更事件（对齐 ConversationStateUpdateEvent）

每次状态转换发 `{"type":"engine.state",...}`（见 §7 事件流）——大脑/主 agent 的实时感知通道，等价于 OpenHands 的 `ConversationStateUpdateEvent` 经 WS 推送前端。

### 5.4 读写模型（数据层：五原语 + 双轨持久化 + 相位机）

> 依据：kimi rw-model-design.md（`D:/learn/agent/kimi-code/packages/agent-core-v2/docs/rw-model-design.md` 五原语模型）+ OpenHands 双轨持久化（`base_state.json` 快照 + EventLog 事件文件流，源码 `conversation/state.py` / `event_store.py` / `persistence_const.py`）。本节定义 openhands-client 全部数据怎么读、怎么写——状态/事实/命令/信号/副作用的职责边界。**五原语术语（Fact/Command/View/Signal/Effect）为 kimi rw-model 概念**，本节按 kimi 定义使用，与 mypi 记忆架构的 `record` 术语无关。

#### 5.4.1 五原语映射（engine.md 业务 → 读写模型）

| 原语 | openhands-client 中的实例 | 对应 engine.md 业务 |
|------|--------------------------|---------------------|
| **Fact**（已发生、可回放） | 状态转换（IDLE→RUNNING→…）/ 升级声明 escalate / 阶段上报 stage_report / 终态工具调用 / 最终结论 | §5 状态机 + §7 事件流的持久化部分 |
| **Command**（验证+决策→产 Fact，不回放） | run / resume / pause / interrupt / confirm / abort / finish / cleanup（§4） | §4 控制面命令 |
| **View**（Fact 流纯函数折叠，唯一状态载体） | `execution_status` / `stage` / `checkpoint` / `escalation` / `session_id` | §5.2 状态持久化 |
| **Signal**（易失，不落盘） | 工具调用流式进度 / token 实时用量 / `engine.upgrade` 通知大脑 / activity 心跳 | §7 事件流 + §9.3 UsageUpdate |
| **Effect**（订阅变化→发 Command，live-only） | 超时检测 / ACP 进程崩溃检测 / no_progress STUCK 检测（消费工具服务判定结果） | §8.1 层 1 程序化兜底 |
| **Hook**（写操作内参与/否决） | `request_permission` 审批决策器（白名单 approve_always / reject / 升级） | §9.1 工具面闸门 |
| 运行时资源（非可折叠状态） | spawn 的 kimi acp 进程句柄 / ACP 连接 / WS 订阅 / 定时器 | §4 run 清场 + 进程生命周期 |

**kimi 核心纪律（直接采用）**：Command 不持有可折叠状态——所有"resume 后必须还在"的状态在 View；service 私有字段只装运行时资源（进程句柄、连接、定时器）。

#### 5.4.2 持久化双轨（对齐 OpenHands base_state + EventLog）

| 轨 | 落盘 | 用途 | 恢复角色 |
|----|------|------|---------|
| 轨 1 快照 | `.run/engine.state`（JSON，autosave，§5.2） | 当前状态快速恢复 | **恢复读它，不重放** |
| 轨 2 Fact 日志 | `.run/engine.facts.jsonl`（JSONL 追加，每行一个 Fact，带递增 seq） | 审计 / 对账 / 可回放（含终态工具调用） | 挂载供查询，不参与恢复折叠 |

- 对齐 OpenHands：`base_state.json`（快照）+ `events/event-{idx}-{id}.json`（EventLog 事件文件流，带索引 + 文件锁）；mypi 侧用**单文件 JSONL 追加**（TS 简化实现，语义相同——事件可回放、带递增序号）
- **恢复路径**（对齐 OpenHands `create()`）：读快照 → 挂 Fact 日志 → 进入 live。**不重放 Fact 折叠**（快照 autosave 已是最新）
- Fact 与 §7 事件流的关系：**Fact commit → 投影为 `engine.*` 事件发大脑**；Signal（流式进度）只发不落盘
- 大载荷（`raw_output` 长文本等）截断/offload 存储（对齐 kimi `blobs` 语义），Fact 记录引用而非全文
- `seq` 为进程内单调递增逻辑序号（不落盘，数据结构冻结）：用于 view 版本号、写回声、订阅游标

#### 5.4.3 相位机（resuming → live）

```
resuming ──(读快照 + 挂 Fact 日志完成)──▶ live
```

| 相位 | commit(Fact) | View 读 | Effect | Signal |
|------|-------------|---------|--------|--------|
| resuming | ❌ 抛错 | ✅ 静默 | ❌ 不运行 | ❌ 不发出 |
| live | ✅ | ✅ | ✅ | ✅ |

- **恢复期禁 Effect**（决策 D-读写-4）：防止 resume 时误触发超时/崩溃/no_progress 检测把刚恢复的状态打乱——违规抛错（对齐 kimi 相位机纪律：违规是响声不是静默）
- resume 后首个命令（如 `resume --instruction`）进入 live

#### 5.4.4 写路径规范（Command）

```ts
// 唯一合法形态：验证/决策 → commit Fact → 结束
resume(instruction: string): void {
  // 1. 验证（相位、当前状态、session 存在）
  // 2. 决策（读 View：execution_status 必须 ∈ WAITING/PAUSED/STUCK/ERROR）
  // 3. 产出事实（0..n 个）
  this.stream.commit({ type: 'state.transition', from: 'WAITING', to: 'RUNNING' });
  this.stream.commit({ type: 'resume.instructed', instruction });
  // 4. 副作用：发 ACP session/resume（运行时资源操作，非状态）
}
```

规则：
- Command 不持有可折叠状态（状态在 View）；进程句柄/ACP 连接/定时器是运行时资源，放私有字段
- Command 不在恢复期运行（相位机保证）；replay 只折叠 Fact
- `commit()` 返回 `{ seq }`：写回声给大脑（对齐 kimi C4 乐观确认语义——控制面命令返回当前状态快照供对账）

#### 5.4.5 读路径规范（View）

- View = Fact 流上的纯函数折叠（`execution_status`/`stage`/`checkpoint`/`escalation` 从 Fact 折叠，不手写私有字段）
- onChange 通知 → 投影为 `engine.*` 事件（§7）+ 驱动 Effect（§5.4.1）
- 冷读（`status` 命令）：读快照 + 挂 Fact 日志即得，无副作用（对齐 OpenHands 读语义——不隐式创建会话）

#### 5.4.6 决策登记（2026-08-04 拍板）

| # | 决策 | 内容 |
|---|------|------|
| D-读写-1 | 持久化双轨 | 对齐 OpenHands：快照（engine.state autosave）+ Fact 日志（engine.facts.jsonl），恢复读快照不重放（比 kimi 启动折叠更轻） |
| D-读写-2 | 工具调用划分 | 流式进度 = Signal（易失）；终态去重 = Fact（可回放/审计）——对齐 §9.3 terminal 去重 |
| D-读写-3 | 信号计算职责 | 确定性信号（no_progress/content_changed/errHits）由工具服务计算，openhands-client 消费判定结果做 STUCK 检测（Effect）——单一事实源 |
| D-读写-4 | 相位机 | resuming → live，恢复期只读快照+挂 Fact 日志，禁 Effect/Command/Signal；违规抛错 |

## 6. 状态转换信号源映射（关键设计）

OpenHands 的状态转换由 run 循环代码强制（LLM 不参与）。openhands-client 经 ACP 驱动 `kimi acp`，状态转换的触发源分三类——**设计核心：每个转换必须落在且只落在一类触发源**，避免"谁都能改状态"的混乱：

| 触发源 | 谁 | 性质 | 对应转换 |
|---|---|---|---|
| **openhands-client 规则**（程序化） | openhands-client | 代码强制，LLM 无法绕过 | 超时 / ACP 进程崩溃 → `ERROR`；`session/update` 工具事件流检测 no_progress/重复模式 → `STUCK` |
| **小脑事件**（LLM 侧） | kimi acp `session/update`（`agent_message_chunk` / `tool_call*`） | 由 workflow 约束强度限定 | 阶段 E 完成汇报 → `FINISHED`；`escalate(level:2/3)` → `WAITING` |
| **大脑命令**（外部） | 主 agent + 用户 | 前台控制面，随时可介入 | `pause/interrupt` → `PAUSED`；`resume/confirm` → `RUNNING`；`abort` → `IDLE`；`finish` → `FINISHED`；`cleanup` → `IDLE`（本地清残留，DELETING 归壳） |

**会话与状态的关系**（engine.state 是唯一事实源，ACP 会话只是载体）：
- `RUNNING` = ACP 会话活跃且未 cancel
- `PAUSED` = 已 `session/cancel`，session 在 kimi 磁盘（`session/resume` 续跑）
- `WAITING/STUCK` = 小脑已结束当前一轮（升级前先归还前台 + 输出声明），session 在磁盘
- `FINISHED/ERROR` = 小脑已退出，结论已记录
- `IDLE` = 无活跃会话（可 run 新任务）
- openhands-client 崩溃恢复：启动时读 state，若 `execution_status ∈ RUNNING/PAUSED/WAITING/STUCK` 且 ACP 子进程已死 → 置 `ERROR`（对齐 OpenHands 恢复校验——上次运行未正常收尾）

## 7. 事件流协议（openhands-client → 大脑）

> ⚠️ **命名说明（防误导，2026-08-04）**：事件名前缀 `engine.*`（`engine.state` / `engine.upgrade` / `engine.tool_call` / `engine.stage_report` / `engine.output`）与状态文件 `.run/engine.state` 是**历史命名**（继承自早期"引擎"设计）。**这些事件与状态由 openhands-client（`src/openhands-client/`）实现并发出，与 `built-in-cli/computer-use/src/engine.ts` 无关**——engine.ts 的代码**仅作业务逻辑参考**（screen_* 工具封装 + 确定性信号），**不得因命名带 `engine` 而集成/复用其代码**（事件流/状态机/ACP 均由 openhands-client 从 0 实现）。语义上这些事件 = 壳事件（runtime events），后续可统一改名（如 `runtime.state`），本 design 保留原名避免全链改名。

**事件源**：ACP `session/update` 流经 openhands-client 交互循环分派（§9.3）后，与 openhands-client 自身状态变更一起，以统一事件协议发往主 agent（stdout 每行一个 JSON；对齐 OpenHands `ConversationStateUpdateEvent` 经 WS 推前端的语义）：

| 事件 | 触发 | 载荷 | 消费方 |
|---|---|---|---|
| `engine.state` | 状态转换（§5.3） | `{from, to, at}` | 主 agent 感知状态机 |
| `engine.upgrade` | 进入 WAITING/STUCK | `{level: 1\|2\|3, state: "WAITING"\|"STUCK", reason, stage, context}` | **大脑介入触发信号** |
| `engine.tool_call` | ACP `tool_call_start/progress`（terminal 去重） | `{tool_call_id, tool_name, status, raw_input, raw_output}` | 工具调用可观测性（对齐 OpenHands `ACPToolCallEvent`） |
| `engine.stage_report` | 小脑阶段上报（从 `agent_message_chunk` 提取） | `{stage, result, detail, next}` | 主 agent 看进度 |
| `engine.output` | 小脑最终结论 | `{status: "done"\|"blocked", ...}` | 主 agent 收结论 |

**升级事件示例**（主 agent 的决策输入）：

```
{"type":"engine.upgrade","level":3,"state":"WAITING","reason":"OCR 持续识别不到 0154 文档入口","stage":"B","context":"已重试2次，文件树未展开","at":"..."}
{"type":"engine.upgrade","level":1,"state":"STUCK","reason":"no_progress:连续3次感知内容相同","stage":"D","context":"滚动无效","at":"..."}
```

## 8. 大脑介入流程

### 8.1 三层升级落地（对应 spec §2）

| 层 | 触发 | 判定者 | 状态 | 大脑角色 |
|---|---|---|---|---|
| **1 程序化兜底** | openhands-client 超时 / ACP 进程崩溃 / 工具事件流检测 no_progress | **openhands-client 代码**（不依赖小脑自觉） | `ERROR`（超时/崩溃）/ `STUCK`（no_progress） | 被动接收 upgrade 事件 → 决策 |
| **2 声明式升级** | workflow 里显式声明的升级点 | workflow 约束 + 小脑执行到该点 | `WAITING` | 给指令 → 续跑同一任务 |
| **3 小脑主动求助** | 小脑自觉搞不定 | 小脑（LLM），须留结构化理由 | `WAITING` | 看理由 → 给指令 / 问用户 / 放弃 |

### 8.2 审批通道 = 工具面闸门 + 大脑介入双重身份

`session/request_permission`（kimi 工具审批 + elicitation 共用通道）是**大脑介入的原生通道**，两个用途：

1. **工具闸门**（harness 约束强度，§9.1）：openhands-client 审批决策器自动裁决——白名单 `approve_always` / 非白名单 `reject` / 需大脑确认升级
2. **升级放行**：WAITING 状态下大脑决策后，openhands-client 以 `approve_once` 放行该次工具调用（对齐 OpenHands "确认后继续同一任务"）

### 8.3 小脑输出协议扩展（升级声明，方案 B 定稿 2026-08-04）

小脑升级**走 ACP 原生 elicitation 通道（方案 B 定稿）**，不再依赖文本 JSON 解析：

- **升级通道（方案 B，已验证）**：小脑在 workflow 升级点调 **AskUserQuestion 求助** → ACP `session/request_permission`（kimi 原生桥接，`question.ts`）→ 壳 → WAITING_FOR_CONFIRMATION → 大脑介入 → 壳 respond_to_confirmation → 小脑收到答案继续（§11 开放问题 7 源码取证）
- **前提**：小脑 mode=yolo（§11 开放问题 6 决策）——yolo 允许 AskUserQuestion；auto 模式禁止提问（升级求助失效）
- **`level:2` 声明式升级**：workflow 显式声明的岔路升级点（约束强度：小脑不能自由决定升级，只能在工作流规定的岔路求助）
- **`level:3` 主动求助**：最后手段（LLM 自觉，须结构化理由——AskUserQuestion 的 question 文本里写明）
- 升级前小脑必须：归还前台（`screen_back`）→ 发起求助 → 结束当前一轮（session 保留在磁盘）
- openhands-client 收到 `request_permission` 型事件 → `RUNNING→WAITING` → 发 `engine.upgrade` → 等当前一轮结束（超时兜底 cancel）
- ~~方案 A（文本 JSON 解析）~~：**弃用**——升级声明不再放回复文本里（壳直接收结构化请求，无需解析 `agent_message_chunk` 累积文本）；文本内 JSON 仅保留阶段上报（`{"status":"done|blocked"}`）

### 8.4 大脑决策矩阵

| 状态 | 主 agent 决策 | 命令 | 结果 |
|---|---|---|---|
| `WAITING`（升级） | 给指令续跑 | `resume --instruction "..."` | `WAITING→RUNNING`，续跑同一任务（现场不丢） |
| `WAITING` | 问用户 | （转达用户）→ 用户指令 | 同上或 `abort` |
| `WAITING` | 放弃本轮 | `abort` | `WAITING→IDLE` |
| `WAITING` | 中止收尾 | `finish` | `WAITING→FINISHED`（**自研决策边**，拒绝挂起确认 + 记录中止原因） |
| `STUCK`（接管） | 给新指令重试 | `resume --instruction "..."` | `STUCK→RUNNING`（重试/重置） |
| `STUCK` | 中止收尾 | `finish` | `STUCK→FINISHED`（**自研决策边**，记录中止原因） |
| `STUCK` | 放弃重置 | `abort` | `STUCK→IDLE` |
| `RUNNING` | 暂停小脑 | `pause` / `interrupt` | `RUNNING→PAUSED`（session 保留） |
| `PAUSED` | 恢复 | `resume` | `PAUSED→RUNNING` |

### 8.5 介入时序（升级 → 决策 → 执行）

```mermaid
sequenceDiagram
    participant 小脑 as 小脑 kimi acp（ACP server）
    participant 壳 as 壳 OpenHands（ACPAgent，ACP client）
    participant MA as openhands-client（src/openhands-client/）
    participant 主 as 主 agent（L4 前台）
    participant 用户 as 用户

    小脑->>壳: escalate(level 2/3) / 工具事件（ACP session/update 反向推送）
    壳->>MA: 状态转换 + 工具事件（OpenHands 事件接口转发）
    MA->>MA: RUNNING→WAITING / STUCK（写 engine.state）
    MA->>主: engine.upgrade {level, state, reason, stage}
    主->>主: 决策（看 escalation 上下文）
    主->>用户: 需要用户拍板时转达
    用户-->>主: 指令
    主->>MA: resume --instruction / finish / abort
    MA->>壳: run（OpenHands 接口，注入指令）
    壳->>小脑: session/prompt（ACP，注入指令）
    小脑->>壳: stage_report / done / blocked（session/update）
    壳->>MA: 阶段事件 / 结论事件
```

### 8.6 策略迭代闭环（大脑自主优化 workflow，2026-08-05 增补）

> **两层闭环同构**：小脑层升级（§8.1）= 执行卡住 → 大脑介入；**策略层升级（本小节）= 优化卡住 → 用户介入**。execution loop 与 strategy loop 是同一控制论模式在不同层级上的复现（loop engineering）。

**闭环结构**：

```
e2e 执行 → trace 落盘（trace-recorder，span.duration/status/感知质量）
    ↓
大脑分析（每步耗时 / 失败工具 / 感知质量 / 版本对比）
    ↓
判定可优化？──是──→ 修订 workflow → 再跑 e2e（循环）
    ↓否
升级用户（"尽力了" + 卡点类别 + 证据 + 建议）
```

**触发升级用户的 4 条件**（任一满足即"尽力了"，不打扰用户）：

| # | 条件 | 判定 | 例 |
|---|------|------|-----|
| C1 | 收益递减 | 连续 2 轮总耗时改善 < 10% | 11s/步 → 9s/步后再调无变化 |
| C2 | 卡点不可突破 | 根因超出 workflow 修订能力（工具面/引擎物理限制） | OCR 中文乱码是引擎极限，不换引擎无法再快 |
| C3 | 回归 | 修订后总耗时或失败率上升 | 改 Ctrl+P 后反而多 5 次调用 |
| C4 | 预算上限 | 单次闭环最多 3 轮（防无限循环烧钱） | 3 轮后仍有空间 → 报告现状让用户决定 |

**升级报告结构**（"尽力了"必须含证据）：当前最优 workflow 版本 + 总耗时 → 卡点类别（C1/C2/C3/C4）→ 证据（trace 数据：最慢工具 / 感知质量指标 / 失败率）→ 建议（换 OCR 引擎 / 工具面扩展 / 架构调整）。

**大脑感知通道 = 混合触发模型（2026-08-05 用户补充）**：

| 通道 | 粒度 | 角色 | 协调 |
|------|------|------|------|
| 事件驱动（serve /api/events 长轮询） | 有事件秒级返回（eventTimeoutMs 默认 10s 为无事件超时） | 主动感知——escalate/工具事件立即唤醒 | 事件唤醒后 **cron 计时重新计算**（重置看门狗） |
| 定时兜底（大脑 cron） | **30s 一次**（2026-08-05 定，原粒度太大） | 兜底——WS 断开/事件丢失时仍能发现状态变化 | cron 是**看门狗**：30s 无任何事件才触发，防事件通道静默故障 |

**混合触发原则**：事件驱动是主通道（快、准），cron 是看门狗兜底（防丢）。**事件唤醒后 cron 必须重置**——刚处理完事件立即又空转触发 cron 是重复轮询（浪费大脑轮次）；cron 只在"30s 完全静默"时触发，保证大脑最坏 30s 内感知任何状态变化，且不与事件驱动重复。

### 8.7 workflow 版本管理与复盘沉淀（2026-08-05 增补）

> **闭环的记忆**：策略迭代闭环（§8.6）每次修订后必须留下**可追溯的版本痕迹**——否则"优化了什么"不可知、下次跑的是哪版不可知，闭环退化为无记忆的随机搜索。复盘时机（用户定）：**大脑判断完成一次 e2e 任务之后立即复盘**，以优化下一次。

**版本载体**：`built-in-cli/computer-use/computer_use_goal_runtime/workflow.md` 头部维护版本块（单一事实源）：

```markdown
> 版本: v3（2026-08-05）
> 变更历史:
>   - v3（2026-08-05）：阶段 B Ctrl+P 优先——trace 显示文件树逐级找 23 次调用/253s，Ctrl+P 实测一次成功（坑 42）
>   - v2（2026-08-05）：……（上一轮复盘修订）
>   - v1（2026-08-05）：初始版（tab/文件树逐级找）
```

**复盘流程**（大脑 e2e 完成 → 复盘 → 沉淀）：

1. **复盘**：读本次 trace（总耗时/每步耗时/失败工具/感知质量）→ 判定瓶颈 + 修订建议（§8.6 C1-C4 判据）
2. **修订**：改 workflow → 版本 vN+1 + 变更历史加一行（**改了什么 + trace 数据依据**，防止无依据的拍脑袋修订）
3. **提醒用户**：向用户报告"**本次优化了什么**"（变更历史最新条目）+ 数据依据
4. **跑前版本确认**：下次 run 前，大脑先读 workflow 版本块 → 提醒用户"**本次跑的是 vN（YYYY-MM-DD 更新）**"——用户知情该版本相对上次优化了什么，必要时可要求回退/换版

**trace 关联版本**：subagent 根 span 的 attrs 记录 `workflowVersion`（`{workflowRef, version}`）——复盘时能按版本聚合"该版跑了多久"，验证修订是否真有效（闭环的度量环节，§8.6）。

**版本回退**：git 管理 workflow.md 历史天然支持回退；"换版跑"= checkout 旧版本 workflow.md 或维护多个版本文件（远期，当前 git 历史够用）。

## 9. harness 约束强度层（工具面）

> 依据：kimi code 自带 ACP server（`kimi acp`，`packages/acp-adapter/`）；OpenHands ACP client 参考（`openhands/sdk/agent/acp_agent.py`）。**工具闸门 = `request_permission` 审批决策器**（ACP 原生），插件 hooks 降级为 Stop 完成闸门补充。机制研究见 `research/2026-08-04-0645-openhands-acp-client.md`。

### 9.1 工具面闸门 = request_permission 决策器

kimi 发 `session/request_permission`（工具审批）→ openhands-client 审批决策器：

| 判定 | 响应 | 语义 |
|---|---|---|
| 白名单（`mcp__plugin-computer-use_engine__*`） | `approve_always` | **session 级 allow 规则**（同工具后续免审批 = 白名单 ACP 原生实现） |
| 非白名单工具 | `reject` | 拒绝（对齐 agent 文件 tools 白名单，程序化第二道防线） |
| 需大脑确认 | 升级 `engine.upgrade` → 大脑决策后 `approve_once`/`reject` | 审批升级通道（§8.2） |

> **computer-use 场景注记（2026-08-04 用户拍板）**：白名单 = **workflow 人类评审的粗粒度授权**——workflow 是自然语言、经人类评审，评审时已知小脑会调哪些工具（screen_* 只读工具集），工具基本只读（感知/滚动/点击），**不存在细粒度逐次确认场景**。主路径 = workflow 评审时已粗粒度授权 + 白名单自动放行；`request_permission` 逐次审批（升级通道）在真实场景几乎不走。**实现不得为"细粒度审批"过度设计**（勿加逐工具确认流程）；若未来接入危险写操作工具或他生态再评估。

> **重试上限 / 频率节流**：不放在审批层（审批是"是否允许这个工具"，重试/节流是"这次调用合不合理"）——由 openhands-client 在 `session/update` 的 `tool_call` 事件流上做程序化检测（连续同动作 >2 次 → 升级或 cancel），对齐 workflow 硬规则。

### 9.2 补充：kimi 插件 Stop 完成闸门（非主机制）

`kimi.plugin.json` 的 `hooks` 字段声明 **Stop 完成闸门**（`stop-gate.js`）——防小脑过早 done 的结构性检查（阶段 E 是否归还前台 / 结论是否含 `{"status":"done|blocked"}`），不满足 → `block` + 反馈注入（对齐 OpenHands Stop hook 语义）。**PreToolUse 不再需要**（工具闸门已由审批通道覆盖）。

### 9.3 openhands-client 交互循环职责（对齐 OpenHands ACPAgent 参考）

1. **session_update 分派**：`ToolCallStart/Progress` → `engine.tool_call`（**terminal 去重**：仅首次进入终态 emit 一个事件，对齐 OpenHands 的 O(n²) 修复，`acp_agent.py:1295`）+ 状态机输入；`UsageUpdate` → token 消耗记录（可观测性接口）；`AgentMessageChunk` → 阶段上报/结论/escalate 提取
2. **request_permission 决策器**（§9.1）
3. **activity 心跳**：prompt 期间定期发活动信号（防 idle 误杀，对齐 OpenHands `_maybe_signal_activity`）
4. **通道纪律**：ACP stdout 只走 JSON-RPC，runtime 日志走 stderr
5. **TS 库**：`@agentclientprotocol/sdk`（kimi acp-adapter 同款），**事件模型/类型参考**（解析壳转发的 ACP 事件，openhands-client 不发起 ACP 调用——见 §3.5 D-T-5）

## 10. 从 engine 提取的业务参考清单（screen 工具服务）

engine.ts（MVP 验证产物）**不集成进壳**，但以下业务封装是 screen 工具服务的直接来源（提取为独立工具服务，供小脑经 mcpServers 转发调用）：

| 提取项 | 来源（engine.ts） | 用途 |
|---|---|---|
| screen_* 工具定义 | `MCP_TOOLS`（11 个工具 schema + 描述；剔除废弃的 screen_scroll——滚动统一用 screen_scroll_page，对齐 check-workflow 白名单） | 工具服务对外接口 |
| 确定性信号 | `digestPerceive`（no_progress / content_changed / errHits / 指纹跟踪） | 小脑决策信号 + openhands-client 卡住检测输入 |
| 鼠标节流 | `throttledMouse`（MOUSE_MIN_INTERVAL_MS=120） | 防驱动 bug（源头预防） |
| 窗口事实 | window-facts（`screen_window_title` 确定性读标题） | 文档确认唯一可靠通道 |
| 布局/清遮挡原语 | win32-place / `cmdLayoutWindows` / `cmdClearObstacles` | 顶层约束确定性执行 |
| 超时包装 | `withTimeout` | 工具调用超时预算（≤5s 对齐） |

> **不提取**：runKimi / cmdRun / cmdResume（CLI 驱动小脑）、mcpServe / httpMcpServe（引擎作为 MCP server 暴露）、cleanupReflexArc（进程管理）——这些是引擎的驱动/CLI 逻辑，由 openhands-client 重新实现（ACP client / 会话管理 / 清理）。

### 10.1 手写 MCP 协议栈决策登记（工具选型，2026-08-04 补登记）

**决策**：手写 MCP 最小 stdio 子集（`tools/mcp-client.ts` 274 行 + `tools/server.ts` 133 行，零第三方依赖），**刻意不用官方 `@modelcontextprotocol/sdk`**。此为**显式抉择**（此前为默认行为未记录，2026-08-04 研究 codex-vision-proxy 时确认并补登记）。

**三方案评估**（对齐"工具选型三方案"硬规则）：

| 方案 | 评估 | 结论 |
|---|---|---|
| 太重：官方 SDK（1.30.0） | unpacked 4.3MB + **15 依赖**（express/hono/zod/ajv/jose/eventsource/express-rate-limit…），全功能（stdio/SSE/HTTP/WebSocket 四传输 + OAuth + 完整 types + 资源/提示词 API） | 只用 stdio 1 传输 + 4 方法（initialize/tools/list/tools/call/ping），**杀鸡用牛刀**，重依赖拖进需离线确定性运行的轻量工具服务 |
| 太轻：无 | — | — |
| **刚刚好：手写最小 stdio 子集** | 407 行零依赖，node 内置 spawn/readline，JSON-RPC 2.0 每行一消息 | ✅ **采用**——离线自包含可移植（用户确认的初心），最小协议面够用 |

**理由（用户确认）**：① **离线自包含可移植**——工具服务要能在无网络环境独立运行、可整体搬移；官方 SDK 的 15 依赖是净负担。② **最小 stdio 子集**——当前只需 stdio 传输 + 4 个方法，官方 SDK 的传输/认证/完整类型全用不上。③ 确定性：手写协议面窄，行为可预期，测试可注入。

**边界（何时换官方 SDK）**：若将来需要多传输（SSE/HTTP/WebSocket）、OAuth 认证或完整协议类型，再评估引入官方 SDK——`McpClient`（`tools/mcp-client.ts`）与 `ScreenToolServer`（`tools/server.ts`）接口已隔离，单点可替换，不影响上层（dispatch/nuphus 桥）设计。

## 11. 开放问题（登记，不散在正文）

1. **`STUCK→FINISHED` 已拍板保留（2026-08-04）**：mypi 控制面自研决策边（OpenHands 壳无此概念——中止决策不在壳职责范围），spec §3.6 已登记；本文 §4 `finish` 命令按保留实现
2. **`WAITING→FINISHED` 已拍板（2026-08-04）**：大脑升级点"中止收尾" = `finish` 命令复用（与 STUCK 对称，不新增 `confirm --abort`）；**关键实现约束：finish 在 WAITING 场景必须拒绝挂起确认请求**（对齐 `reject_pending_actions`——WAITING 时小脑挂起在确认点，不拒绝则小脑永久阻塞；STUCK 场景无挂起动作）——spec §5 待办 3
3. **`pause` vs `interrupt` 已拍板（2026-08-04）**：**不合并**（语义区分保留：pause = 温和暂停下个迭代生效 / interrupt = 立即打断含 mid-LLM）；**MVP 只实现 `interrupt`**（computer-use 刚需——小脑卡长 LLM 调用时立即停，壳层原生支持透传），**`pause` 暂不实现**（当前无应用场景，接口语义保留，将来需要温和暂停时再加）
4. **升级通道落地形态（2026-08-04 已拍板 (a) 非阻塞事件）**：openhands-client 感知 WAITING/STUCK → 发 upgrade 事件（含 checkpoint/上下文）→ 不阻塞等待，主 agent 异步决策 → 调控制命令（`resume --instruction` / `confirm` / `finish` / `abort` / `navigate`）。**两层语义分离**：壳侧小脑阻塞在确认点（WAITING 等 `respond_to_confirmation`，elicitation 链路 §8.3 方案 B）是壳语义；openhands-client → 大脑是非阻塞事件（主 agent 是 LLM 循环，事件驱动异步）——spec §5 待办 1 已拍板
5. **小脑角色约束注入（ACP 下）**：`kimi acp` 无 `--agent-file`——screen-operator 的角色约束如何注入？**决定性取证（2026-08-04）**：
   - **OpenHands 侧**（`openhands-sdk/profiles/agent_profile.py`）：sessionNew 的 AgentProfile 只有启动配置（acp_* 字段），无角色注入；注释明确 *"ACP agents own their tooling and prompt construction"*——壳设计上不注入。
   - **kimi acp 侧（源码取证，`kimi-code/packages/acp-adapter/`）**：`configOptions` **只支持 3 个 option**——`model`/`thinking`/`mode`（`config-options.ts`）；`session/set_config_option` 对未知 configId 直接 `invalid_params`（-32602）拒绝（`server.ts`）；`session/new` 的 `configOptions` 传 systemPrompt 被**静默忽略**（不报错不生效，2026-08-04 黑盒实测）。**→ configOptions 塞 system prompt：不支持**（原"待验证"项关闭）。
   - **真正的主通道 = 小脑工作目录的 AGENTS.md 层级**：`newSession` → `harness.createSession({ workDir: params.cwd })`（`server.ts`）——**kimi acp 的 session 就是 kimi code 的 agent 会话，workDir = ACP cwd**；kimi code 原生从工作目录加载 AGENTS.md/`.agents/` 指令（`agent-core-v2/src/agent/profile/context.ts`："AGENTS.md content is injected in full"）。**方案：screen-operator 角色规范写入小脑工作目录的 AGENTS.md（或 .agents/），kimi acp spawn 时 cwd 指向该目录即自动注入**——与 mypi "规范文件驱动 vibe coding"哲学一致（用户 2026-08-04 确认方向）。**✅ 已端到端实测（2026-08-04）**：workdir 放 AGENTS.md（约束"回答以'橙子：'开头"）→ spawn kimi acp（cwd=workdir）→ prompt"你是谁"→ 回答"橙子：我是屏幕操作员 screen-operator，代号橙子…"且思考过程引用 AGENTS.md 约束——**注入生效**。
   - **结论（决策 2026-08-04）**：不做 OpenHands 原生 Agent 形态（TS vs Python + D2 生态目标）；角色注入 = ① **小脑工作目录 AGENTS.md/`.agents/`（主通道，kimi 原生机制，待端到端实测）** ② 发消息带 workflow（session/prompt resource 块，已验证）③ `acp_session_mode`（如 bypassPermissions，关联审批策略 §9.1 / 开放问题 6）
6. **审批触发策略（2026-08-04 源码取证，kimi-code `agent-core-v2/src/agent/permissionPolicy/`）**：kimi 侧**每个工具执行跑 permissionPolicy 责任链**（`permissionGateService` "for every tool execution"）。**触发 `request_permission` 的条件 = permission mode + 工具是否命中 policy**：
   - `auto`/`yolo` 模式（`auto-mode-approve`/`yolo-mode-approve`）：**全局 approve，不触发审批**；auto 额外 `auto-mode-ask-user-question-deny`（禁止 AskUserQuestion，agent 自行决策），yolo 允许提问
   - `manual`（default/plan）：无全局 approve → 走 user-configured 规则 + 特定场景（sensitive-file-access-ask / git-control-path-access-ask / git-cwd-write-approve）+ **`default-tool-approve` 白名单**（Read/Grep/Glob/ReadMediaFile/TodoList/WebSearch/FetchURL/Agent/AskUserQuestion 等 25 个）+ **`fallback-ask` 兜底（其余工具 → ask，触发 request_permission）**
   - **screen_\* 工具不在默认白名单** → manual 模式下**每次调用都触发 ask**（小脑灾难：每个屏幕操作都要审批）
   - **结论（决策 2026-08-04）**：小脑启动设 **mode=yolo**（工具自动批准 + agent 可提问；`configOptions.mode` 已验证可设）——**审批闸门在壳侧**（openhands-client `approvePermission` 白名单，§9.1，粗粒度授权不做细粒度审批；小脑侧不逐个审批，壳侧按 workflow 约束粗粒度控制）。**注意**：yolo 下 agent 仍可 AskUserQuestion——小脑升级求助（WAITING）可用此通道，auto 模式下被禁（设计 §11 开放问题 7 elicitation 关联）
7. **升级声明的 ACP 原生通道（2026-08-04 源码取证，kimi-code `acp-adapter/src/session.ts:1353` + `question.ts`）**：**方案 B 成立**——kimi 的 AskUserQuestion 工具（SDK `QuestionRequest`）桥接到 **ACP `session/request_permission`**（源码："ACP has no dedicated `session/request_question`, re-uses requestPermission"，optionId 用 `q{n}_*` 命名空间区分提问与工具审批）。**小脑升级链路（定稿）**：workflow 升级点 → 小脑调 AskUserQuestion 求助 → ACP `request_permission` → 壳 → WAITING_FOR_CONFIRMATION → 大脑介入 → 壳 respond_to_confirmation（approve/reject）→ 小脑收到答案继续。**取代方案 A（文本 JSON 解析）**——壳直接收结构化请求，无需解析 workflow 输出里的 `{"escalate":"..."}`（§8.3 待更新 A→B）。**前提**：mode=yolo（2.5b 决策）允许 AskUserQuestion；auto 模式禁止（`auto-mode-ask-user-question-deny`）——升级求助会失效
8. **kimi ACP 无 `session/close`**：会话清理 = `session/cancel` + 关连接（kimi 侧进程退出）；`cleanup` 保留 kill 兜底（§4）。**openhands-acp-agent-server 模式（§3.5）下已部分缓解**：cleanup 走 `DELETE /{id}` + 关 WS + kill openhands-acp-agent-server 兜底（D-T-5），kimi 侧 session 由 OpenHands 壳管理
9. **openhands-client 模块边界（2026-08-04 定稿：独立，不复用）**：`src/openhands-client/` 与 `src/subagent-runtime/`（一次性子 agent 执行器：临时不持久化 + `ToolRegistry` 工具过滤白名单 + `executeSubagents` 并行）**边界清晰，互相独立、互不依赖**：
   - **工具过滤语义不同层，不复用**：subagent-runtime = mypi 内部 harness 层（创建 agent 时按 profile 白名单注册工具）；openhands-client = 壳对接层（被管会话的工具面由壳/小脑管，审批走 OpenHands `confirmation_policy` + ACP `approvePermission`，§9.1）——"白名单"概念同源但实现层完全不同
   - **并行不复用**：subagent-runtime 支持并行多 agent（executeSubagents）；openhands-client 管**单个**被管会话（computer-use 单小脑执行，无并行需求）
   - **状态模型不同**：subagent-runtime 临时一次性（不持久化）；openhands-client 持久可恢复（壳会话生命周期 + 8 态观测）
   - **终态关联**：阶段 2 harness 内迁（D3）时，mypi 内部 agent 机制（subagent-runtime 一侧）与"被管会话"概念可能融合——留待终态设计（§11 开放问题 13 关联）
10. **screen 工具服务的落点**：从 engine 提取后放哪（openhands-client 内工具面 / built-in-cli/computer-use 内独立服务）——**D-T-3 定了传递方式**（openhands-client 起 MCP stdio server 经 session/new mcpServers 传 kimi、随会话启停），但**代码落点（放哪个目录）仍待 plan 阶段定**
11. **真实壳集成（2026-08-04/05 已解除）**：~~openhands-sdk 依赖 `litellm==1.93.0` 无 Windows wheel~~ → **litellm 1.94.0 首发 Windows wheel**（PyPI 实测 cp310-314），openhands-sdk 约束升级 `>=1.94.0` 后 Windows 原生可装。`npm run smoke:real-shell` 已验证：起壳 → ACPAgent 会话（acp_command=kimi acp）→ 最小指令 → WS 事件流（状态同步 + kimi 回复）真实跑通。**screen 工具服务经壳转发部分验证（2026-08-05）**：mcp_config 结构 = `{name: MCPServer}`（stdio 用 command/args/cwd，源码取证 `settings/model.py MCPServer` + `acp_agent.py _mcp_config_to_acp_servers`）；实测 sessionNew 带 `mcp_config: {"screen-tools":{command:"node",args:[tsx,entry.ts],cwd}}` + `acp_model`（快模型）+ `acp_session_mode`（yolo）→ **① 壳接受（请求体断言 + 201 创建）② kimi spawn 了工具服务 entry.ts 进程**（进程实测）——**精确结论：mcp_config 结构阻塞风险解除**，**不是"小脑能用工具"的完整端到端**。**完整端到端待验证**：kimi ↔ 工具服务 MCP 握手（initialize 通不通）＋ kimi 拿到 screen_* 工具列表 ＋ 实际调用一次（如 `screen_window_title`）——留真实 computer-use 任务时验证（plan computer-use-kapoint-landing D 项记录）
12. **nut.js vs nuphus 评估（后续 roadmap，2026-08-04 登记）**：nuphus（Rust，唯一接口 MCP stdio）→ 工具服务多一跳 MCP 桥（NuphusBridge + McpClient，§10.1 已确认手写 MCP 是显式抉择）。候选简化方向：`@nut-tree/nut-js`（Node 原生 API）由工具服务直接调用，**拍平 nuphus 这一跳 MCP**。**待评估**：nut.js 的 OCR / 窗口标题读取 / 布局 / 清遮挡能力完整性（nuphus 是 MVP 验证过的）；评估结论决定是否换实现。**暂不实施**（当前 nuphus 链路已冒烟验证），进后续 roadmap
13. **D3 终态隐藏优势：宿主可统一存储（2026-08-04 登记）**：阶段 1 的"双记录冗余"（kimi 私有 session + 壳侧事件树各记一份，同一份言行落两份）是 **ACP 协议模型的必然**——协议只在两端传消息、不共享存储，客户端永远拿不到 agent 后端存储（ACP 设计哲学：session 归 agent 后端所有，存储是私有领域，协议只定义交互接口）。**但阶段 2（D3 终态，mypi harness 内迁、mypi 本身即 agent runtime/"宿主"）时，被管 agent 的执行环境与管控者合体**——不再是两个独立软件隔协议相望，可以设计成**一份存储 + 两种视图**（执行视图：agent 干活上下文 / 管控视图：大脑观测·审批·fork/navigate），消除双记录。**提示**：阶段 2 设计自研 harness 时勿忘此自由度（是否统一存储、两种视图如何切分）——阶段 1 双记录不是设计缺陷，是 ACP 模型下的正确形态
14. **小脑模型选型 = 快模型（2026-08-04 链路计时实测）**：kimi acp **默认模型是推理模型**（DeepSeek Reasoner 类，回答前 100+ 条 thought_chunk，**分钟级**），不符合小脑"低功耗快速执行"定位。**实测（时间标签）**：`configOptions.model` 指定 `deepseek/deepseek-v4-flash` 后，链路 **7.4s** 完成（spawn→握手 0.7s / 会话创建 0.4s / prompt 确认 4.2s / LLM 回答 2.1s），且 AGENTS.md 约束仍遵守（回答"橙子：我是屏幕操作员 screen-operator…"）。**结论**：小脑启动时必须 `configOptions.model` 指定快模型（flash 级）；默认推理模型不适合小脑——深度推理留给大脑（主 agent），小脑只做确定性屏幕操作。关联 §11 开放问题 5（configOptions 支持 model 已确认）
