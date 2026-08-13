# mypi 术语表（受控词表）

> 创建日期: 2026-08-01 20:08
> 场景: 文档用词的单一事实源——`term-consistency` 检查项翻译本表为扫描规则，命中禁用词报违规；写作/审查以规范用词为准
> 迁移标注（2026-08-08）：术语的架构角色/作用域列引用旧 mypi 实现路径（如 `src/openhands-client/`、`mcp_service/mcp_tools/computer-use/`）——保留为历史参考（参考源 = MYPI_REF），新项目按需重新适配；受控词与禁用词本身有效

## 格式说明（机器可解析，勿改列名）

本表由 `built-in-cli/check` 的 `term-consistency` 检查器解析（按表格列名读取，列顺序可调整，列名不可改）。每个条目：

| 列 | 含义 |
|----|------|
| 概念 | 领域概念名（不扫描，仅阅读） |
| 规范用词 | 文档应使用的词 |
| 禁用词 | 扫描命中的词（`\|` 分隔多个；按独立单词匹配，如 `turn` 不会误伤 `turn_start`） |
| 豁免上下文 | **合法使用禁用词的语境**（单个正则，`\|` 分隔分支；豁免匹配与命中词**重叠**或在其**左侧 ≤30 字符**内则跳过该命中） |
| 作用域 | 扫描范围（`*` = 全部扫描目录；逗号分隔 glob 限定子范围） |
| 语义 | 中英对照定义（不扫描，供人/agent 阅读） |

**内置豁免**（checker 通用，无需登记）：引号/反引号包裹的元引用（`turn`、`"turn"`）与代码路径段（`agent/turn/index.ts`）默认豁免——写作时引用禁用词本身请用引号包裹。

**写作约定**：文档中使用"规范用词"；确需引用禁用词时（如描述存量代码 `turn_start`、引用 kimi code 的 `turn` 概念），应使用引号包裹或落入"豁免上下文"列的正则范围，否则报违规。

## 粒度术语（记忆架构，见 designs/memory/architecture.md）

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 交互级（一次问答） | `run()` | `turn` | `turn[._][a-z]+\|end_turn\|prompt-turn\|kimi\|eve\|grok\|claude\|事件名\|span 名` | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/modules/**, AGENTS.md, README.md` | 一次问答：用户发一条消息，agent 处理到给出最终回答的完整过程。英文 interaction-level。⚠️ `turn` 在 kimi code 是交互级、在 mypi 事件名里却是迭代级——同一词两层含义，mypi 文档统一用 `run()` |
| 迭代级（一轮循环） | `round` | `turn` | `turn[._][a-z]+\|end_turn\|prompt-turn\|kimi\|eve\|grok\|claude\|事件名\|span 名` | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/modules/**, AGENTS.md, README.md` | 一轮循环：一次"调 LLM → 解析 → 执行工具 → 结果回填"。英文 iteration-level。⚠️ 同上一行——mypi 文档统一用 `round`；存量事件名 `turn_start/turn_end` 描述时加注"实指迭代级" |
| 事件级（一条记录） | `record` |  |  | `*` | 不可再分的最小状态转移（一条消息/一次工具调用/一次用量）。英文 event-level。代码名 `WireRecord` |
| 会话级（一次对话） | `session` |  |  | `*` | 从创建到结束的完整对话，跨多次交互持续累积。英文 session-level |

## 目录与模块命名

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 内置 CLI 目录 | `built-in-cli` | `build-in-cli` |  | `*` | 项目内置 CLI 工具集目录（曾误写为 `build-in-cli`，命名不一致已修复，防复发）。英文 built-in CLI |

## 记忆召回概念（语义约束，判据见 research/2026-08-01-2048-kimi-code-history-recall.md）

> 语义纠偏组：无禁用词（"记忆召回/记忆重放/RAG"等均为合法词），约束靠**语义列**——写作时按语义列的定义与从属关系使用，防止"RAG 与 agent 记忆召回并列"、"把 wire 重放叫成记忆召回"类错误。**规范用词用英文专业术语（与粒度术语组同模式：`run()`/`round` 一样），中文只做阐释**。概念详细论证见研究报告 §0。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 信息层级判据 | `information-level criterion` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：信息层级判据（高抽象层/低抽象层）。记忆召回的根本判据是信息层级（抽象度×信息量）：LLM 完成任务只需高抽象层（概况/状态/窗口），低抽象层（全量逐事件细节）给人查。**不是**"结果进不进 LLM 上下文"（人搜到的结果最终也可贴回给 LLM——那是人发起的注入） |
| agent 记忆召回 | `agent memory recall` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：agent 记忆召回（宽泛概念，模型运行时按需召回自身记忆，本质是按需检索注入）。**⊇ RAG**（RAG 是其一种技术/子集）。**mypi 未实现**（狭义召回：查询驱动的按需检索注入；mypi 现有 wire 重放/engram 注入属"记忆重放/固定注入"，不是召回）。英文 ≈ retrieval-augmented injection |
| RAG | `RAG` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：检索增强生成。agent 记忆召回的**一种技术（子集）**：针对外部知识库的按需检索注入，可理解为前者的"缓存加速"。**不是并列概念**。mypi 无外部知识库，无关。英文 retrieval-augmented generation |
| 按需检索注入 | `on-demand retrieval injection` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：按需检索注入。agent 记忆召回的别名/本质特征：区别于 engram/state/窗口的"结构化固定注入"（固定来源+固定时机） |
| 记忆重放 | `memory replay` / `wire replay` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, README.md, AGENTS.md` | 中文：记忆重放 / wire 重放。**mypi 已实现**的恢复机制：启动/切换容器时，从 wire.jsonl **按固定顺序重放**事件流，重建滑动窗口（最近 maxRounds 轮完整消息链）与上次任务状态（state），供 LLM 使用。特征是**固定来源（wire）+ 固定时机（恢复时）+ 固定形态（窗口/状态）**——不是"按查询检索"。**≠ memory recall**（二者是并列机制，不是同义）：replay = "恢复现场"（机械回放已有记录，mypi 在做）；recall = "按需检索"（查询驱动挑选相关记忆，mypi 未实现）。**写作提示**：描述 mypi 的 wire 恢复机制用 memory replay（记忆重放），不要用 memory recall（记忆召回）；讨论召回机制本身（为什么不做/未来是否做）仍用 memory recall——两者都是合法词 |

## 可观测性协议术语（语义约束，判据见 research/2026-08-03-0825-otel-protocol-terms.md）

> 语义纠偏组：无禁用词（OTel/OTLP/trace/span 等均为合法词），约束靠**语义列**——写作时按语义列的定义与层级关系使用，防止"OTel 与 OTLP 混用""trace 与 span 混用""用 OTLP 表达接入控制面"类错误。**规范用词用英文专业术语，中文只做阐释**（同记忆召回组模式）。完整术语体系（含导出链路、传播、语义约定）见研究报告。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 开放遥测标准 | `OpenTelemetry` / `OTel` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：开放遥测。可观测性标准总称（项目+规范：API/SDK/语义约定/导出协议，CNCF 维护）。**≠ OTLP**（OTLP 只是其传输协议）。指"标准/生态"时说 OTel；不要用"OTel 协议"指 OTLP |
| 开放遥测传输协议 | `OTLP` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：开放遥测传输协议。OTel 的官方传输协议（gRPC 4317 / HTTP 4318），把 trace/metrics/logs 按标准格式发给后端。**≠ OTel**（OTLP 是协议，OTel 是标准）。**⚠️ 只做观测（发数据给后端看），不做管控（暂停/确认/发指令）**——管控是 ACP/openhands-acp-agent-server 的事。**不要**说"OTLP 协议"（OTLP 本身就是 Protocol，冗余）。英文 OpenTelemetry Protocol |
| 完整请求链路 | `trace` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：链路。一次逻辑操作的完整路径 = 多个 span 组成的 DAG（根 span 无 parent）。**≠ span**（span 是链路上的单个操作节点）。说"trace 树/决策链路"指整体。英文 trace（注意与 mypi 事件名 `traceId` 同源：mypi traceId = agentId，会话即 trace，与 eve/Claude Code 一致） |
| 单个操作单元 | `span` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：跨度/操作单元。一个操作：名字、起止时间、attributes、events、parent_id、status。**≠ trace**（span 是节点，trace 是整棵树）。说"span 层级/父子 span/span 属性"用 span。英文 span |
| 原始事件 | `event` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：原始事件。agent runtime 会话的**全量事件流**（MessageEvent/ACPToolCallEvent/ActionEvent/ObservationEvent 等 SDK 事件）——忠实记录、信息完整，供审计/重放/重投影。**≠ span**（span 是事件流聚合出的操作节点，带起止/耗时/状态；event 是链路的原始素材，不带聚合语义）。**≠ trace**（trace 是 span 组成的链路，event 是链路背后的原始记录）。**写作提示**：描述"全量原始记录"用 event（原始事件），不要用 span/trace 表达（那是聚合产物）；span/trace 的原始来源是 event 流。对齐 openhands-sdk `EventLog`（`conversation/event_store.py`：线程安全/进程安全的事件存储）；Vercel AI SDK 无此层（telemetry 只记 span，不存原始事件流）。英文 event |
| 跨度身份 | `span context` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：跨度上下文。span 的最小不可变身份：trace_id + span_id + trace flags + tracestate；跨进程传播的就是它。是"身份"不是"内容"（消息体不在此列）。英文 span context / SpanContext |
| 上下文传播 | `context propagation` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：上下文传播。把 span context（trace_id + parent span_id）跨进程/网络传递的机制——分布式追踪的核心，无它则 span 无法跨进程组装成 trace。标准格式 W3C TraceContext（`traceparent` 头）；子进程经环境变量 `TRACEPARENT` 继承。英文 context propagation |
| LLM 语义属性 | `gen_ai.\*` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：LLM 语义属性。LLM 遥测的标准属性命名（`gen_ai.operation.name` / `gen_ai.provider.name` / `gen_ai.request.model` 等），eve/OpenHands/Claude Code 均使用；mypi llm span 属性应对齐，未来接任何后端零映射。英文 gen_ai semantic attributes |
| agent 控制协议 | `ACP` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：agent 客户端协议。让 agent 被外部客户端托管/管控（会话/工具/确认/媒体消息）的协议——OpenHands agent-canvas 经 `@agentclientprotocol/*` 接入 Claude Code/Codex/Gemini。**⚠️ 管控协议，不是观测协议**：想"接入 OpenHands 控制面"走 ACP，不要用"接 OTLP"表达。英文 Agent-Client Protocol。mypi 未实现，未来评估 |

## computer-use 架构角色术语（判据见 specs/computer-use/architecture.md D1-D5 + designs/computer-use/openhands-shell.md + research/2026-08-04-0645-openhands-acp-client.md）

> 语法纠偏组：约束 computer-use 模块文档的术语用词。**架构角色（2026-08-04 定稿 + 2026-08-06 命名修订 + 2026-08-10 措辞修订）**：**统一 agent runtime 抽象层 = agent-server**（openhands-acp-agent-server，管理被管会话：生命周期/8 状态机/事件流/审批——2026-08-10 用户拍板措辞：统一 **agent runtime** 抽象层，强调壳抽象的是任意 agent runtime 后端，非笼统 agent）；**小脑 = kimi agent runtime**（kimi acp = 其 ACP server 形态，被管 agent：语义判断 + 执行上下文记忆）；**ACP = 交互协议**（壳 ↔ 小脑）；**大脑 = 主 agent + 用户**（前台控制面，升级才介入）；**openhands-client = agent 消费层**（`src/openhands-client/`：消费壳接口 + 状态翻译 + 控制面命令 + 业务逻辑——OpenHands 生态对应 consumer/client，对齐 openhands `remote_conversation.py`；曾用名沿革："对接层"→"交互层"→2026-08-06 定稿"消费层"）；**engine.ts = 业务参考**（screen_* 工具封装 + 确定性信号，**不做集成**）。判断拆两级：确定性信号判断（工具服务层：`content_changed`/`no_progress`/`errHits`）vs 语义状态判断（小脑：理解 OCR 内容）。

| 概念 | 规范用词 | 禁用词 | 提示词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|--------|-----------|--------|-----------------|
| 统一 agent runtime 抽象层（agent-server） | `agent-server` / `OpenHands` | `壳` \| `自研壳` \| `mypi 壳` | `不是 mypi 自研\|曾误写` | `agent-runtime`\|`agent_runtime`\|`mypi 自研`\|`外壳` | `project_develop_docs/designs/computer-use/**, project_develop_docs/specs/computer-use/**, built-in-cli/computer-use/**, project_develop_docs/plans/computer-use-arch-loop.md` | 中文：统一 agent runtime 抽象层（openhands-acp-agent-server）。**壳 = 弃用口语简称（2026-08-13 用户拍板禁用，正式用 agent-server/统一 agent runtime 抽象层——存量文档历史引用豁免，新文档/新代码禁用）**——管理被管会话（生命周期/8 状态机/事件流/审批），对上层（openhands-client 消费层）提供统一 agent runtime 抽象：任意 agent runtime 后端（acp 类型 = kimi acp / sdk 类型）都归一为被管会话。**壳 = agent-server，不是 mypi 自研模块，也不是 engine.ts**（2026-08-04 修正：曾误把"壳"理解为 mypi 自研 agent runtime；2026-08-06 补定位"统一 agent 抽象层"；2026-08-10 用户拍板措辞为"统一 agent runtime 抽象层"——壳抽象的是 agent runtime 后端）。提示词命中说明附近可能有"壳 = agent runtime"类短语错位。英文 shell / agent server / OpenHands |
| agent 消费层 | `openhands-client` | `managed-agent` \| `mypi 对接层` \| `调度层` | `交互层` |  | 同上 | 中文：agent 消费层。**mypi 侧消费壳接口的层**（对齐 OpenHands 术语：RemoteConversation / consumer / client，判据见 research/2026-08-04-0723-kimi-telemetry-architecture.md + openhands-sdk `conversation/impl/remote_conversation.py`）——消费壳 REST/WS + 状态翻译（壳 8 态 → mypi 控制面语义）+ 控制面命令（11 命令）+ 业务逻辑（workflow 注入 / 事件消费 / 大脑通道 / 审批决策）。**不是 LLM agent**（程序模块），**不是壳**（壳 = agent-server 统一 agent 抽象层），**不是小脑**（小脑 = kimi agent runtime）。命名沿革：`managed-agent`（误导弃用，2026-08-04）→ `对接层`（2026-08-04 定稿 `src/openhands-client/`）→ `交互层`（2026-08-06，与 ACP 交互语义撞车）→ **`消费层`（2026-08-06 定稿：与 ACP client 天然区分——client 是协议角色，consumer 是业务消费方；OpenHands 官方术语 RemoteConversation / consumer / client 中 consumer 最强调业务消费）**。**进程/会话分工（2026-08-11 登记）**：openhands-client 管**会话级操控**（被管会话 run/resume/pause/abort/goal/status + 壳 8 态翻译 + 事件流消费），**不管进程**——agent-server 进程的拉起/就绪/停止/空闲回收是 service manager（外部编排器）职责，见文末「服务托管分工」组。英文 agent consumer layer / openhands client |
| openhands-client 的传输实现 | `OpenHandsTransport` |  |  |  | 同上 | 中文：openhands-client 模块内的 **ITransport 实现**（`src/openhands-client/transport-openhands.ts`，与 InMemoryTransport 平级，可插拔替换）——**agent-server 的 REST/WS client**（发起 HTTP 请求 + 订阅 WS 事件流），把 ITransport 方法映射到 agent-server 端点（design §3.5.3）。**内部可插拔组件**：openhands-client 对外（大脑）只暴露控制面 API（run/resume/pause…），OpenHandsTransport 是内部连 agent-server 的传输件，**对外不可见**。**不是 server**（agent-server 才是 server，监听端口等请求）。英文 OpenHandsTransport |
| 小脑（被管 agent） | `小脑` |  | `kimi -p` |  | 同上 | 中文：小脑。**kimi agent runtime**（kimi acp = 其 ACP server 形态，被管 agent）：语义判断 + 执行上下文记忆（低功耗长时间自动执行，IO 强约束固定）。**≠ 壳**——壳（OpenHands）是管控方，小脑（kimi agent runtime）是被管方。提示词 `kimi -p` 命中说明附近可能有"小脑 = kimi -p session"旧表述（应 kimi agent runtime）。英文 cerebellum / kimi agent runtime |
| 交互协议（壳↔小脑） | `ACP` |  |  |  | 同上 | 中文：agent 客户端协议。**壳（OpenHands）↔ 小脑（kimi agent runtime）之间的交互协议**——会话（new/load/resume）/prompt/事件流（session/update）/审批（request_permission）/cancel。**角色分工（2026-08-04 确认）**：ACP client = 壳内 **ACPAgent**（agent-server 的 agent 后端类型 `agent_kind="acp"`）；ACP server = 被管 agent（kimi acp = agent-server 视角的 **agent 后端**）。**接口边界**：openhands-client 的对外接口面 = **agent-server 方法（REST/WS 会话控制 + 事件流）**，ACP/ACPAgent 是壳内部实现不外露——openhands-client 仅解析事件流中转发出来的 ACP 事件格式，不发起 ACP 调用。英文 Agent-Client Protocol |
| 壳会话（被管会话） | `conversation` |  |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/modules/**, README.md, AGENTS.md` | 中文：会话（conversation）。**openhands-sdk 的被管会话实体**（`conversation/base.py` `BaseConversation`： "manage the interaction between users and agents, handling message exchange, execution control, and state management"）——**一个 conversation = 一个 agent 的完整交互容器**：1 agent（`agent: AgentBase`）+ 1 workspace + 状态机（`execution_status` 8 态）+ 事件流（EventLog）+ 确认策略/安全分析 + 持久化目录。API 形态 `POST/GET /api/conversations/*`。**壳（agent-server）管理 conversation**；openhands-client 操控的"被管会话"就是 conversation。**≠ `session`**（术语表粒度组"会话级"：一次对话跨多次交互的通用概念；conversation 是 openhands-sdk 的具体容器实体）——描述壳侧被管会话用 conversation，不要用 session。**trace 语境**：壳会话 span 树落盘目录 `.mypi/traces/conversations/`（traceId 前缀 `conversation-`，对齐 openhands-sdk）。英文 conversation |
| 小脑的指代 | `小脑` / `screen-operator` | `子 agent` |  |  | 同上 | 中文：小脑的指代。computer-use 模块文档中，执行 workflow 的角色只叫 **小脑 / screen-operator**，**不要叫"子 agent"**（那是通用 agent 术语，本模块心智模型不用它——小脑是被管 agent、screen-operator 是 agent 文件）。英文 cerebellum / screen-operator |
| 工具服务（业务参考） | `engine`（业务参考） | `执行引擎` | `引擎` |  | 同上 | 中文：engine（`built-in-cli/computer-use/archive/engine.ts`，2026-08-05 归档）是 MVP 验证产物，**仅作业务逻辑参考**（screen_* 工具封装 + 确定性信号 no_progress/content_changed/errHits + 节流 + window-facts），**不做集成**——壳逻辑由 OpenHands + openhands-client 对接层承担。**不要写"engine 是壳/engine 做集成"**。提示词 `引擎` 命中说明附近可能有"引擎状态机/引擎是壳"错位（应"壳状态机"、壳 = OpenHands）。英文 engine（business reference only） |
| 小脑工具通道 | `mcp__screen-tools__screen_\*` | `mcp__engine__\*` \| `mcp__plugin-computer-use_engine__\*` |  | `mcp_call\|mypi 侧\|mypi 运行时\|mcp\.servers\.engine\|mcp\.servers\.screen-tools` | 同上 | 中文：小脑工具通道。小脑（kimi agent runtime）经壳（agent-server）ACP `session/new` 的 `mcpServers` 转发连接 screen 工具服务的 MCP server（`src/screen-tools/`，小脑唯一 MCP 面，stdio / streamable-http 双形态，2026-08-09 移植），拿到 `screen_*` 工具（暴露面白名单 13 个，见 `EXPOSED_TOOL_NAMES`；`src/screen-mcp/` 引擎 14 个 `screen_*` + `desktop_*` 原语内部封装不外露）。小脑侧工具名格式 `mcp__screen-tools__screen_*`（server 名 = screen-tools）。`mcp__engine__*` / `mcp__plugin-computer-use_engine__*` 是旧 engine 时代命名（engine 2026-08-05 归档，仅业务参考），小脑用不到 |

## ACP 协议状态术语（协议层标准，判据见 ACP prompt-lifecycle.mdx + specs/computer-use/architecture.md §3.1 事实登记）

> 语义纠偏组：无禁用词，约束靠**语义列**。**ACP 协议层状态 ≠ OpenHands 壳状态**——ACP（agentclientprotocol.com）是壳↔小脑的交互协议。**当前 OpenHands 壳跑 ACP v1**（`acp_agent.py:2694` `initialize(protocol_version=1)`，v1 是 `prompt-turn` 模型，**无统一状态枚举**）；下面登记的 Session States 3 态 + stopReason 是 **ACP v2（draft）的协议未来标准，当前对接层不涉及**——不要用 v2 状态描述当前事件流。OpenHands 8 态是**壳内部实现细节**（本地 Conversation 执行状态机），与 ACP 协议状态无强绑定（壳把 v1 的 prompt 完成/中断翻译成自己的 8 态）。**写作约束**：写"壳状态机/被管会话状态"用 OpenHands 8 态（IDLE/RUNNING/…，见 computer-use 架构角色组与 spec §3.1）；写"ACP 协议事件"（当前只有 v1 事件）不要引入 v2 的 `state_update` 状态名；**不要用 OpenHands 状态名描述 ACP 协议事件，也不要用 ACP 状态名替代 OpenHands 壳状态**。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| ACP 会话状态 | `Session States` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：ACP 会话状态。**ACP v2（draft）协议层**的前台工作状态，经 `session/update`（`state_update`）通知上报，**只有 3 个值**：`running`（前台工作进行中）/ `idle`（agent 就绪，可处理新 prompt）/ `requires_action`（前台工作被用户动作阻塞）。**无 stuck/error 状态**（错误走 error 类型，取消走 `stopReason: cancelled`）。**⚠️ 当前 OpenHands 壳跑 ACP v1，不产生 v2 的 `state_update` 事件**——本条目是未来协议标准，不是当前对接层协议。英文 Session States |
| ACP 停止原因 | `stopReason` |  |  | 同上 | 中文：ACP 停止原因。**ACP v2（draft）** idle `state_update` 必须携带的停止原因，5 个标准值：`end_turn`（LLM 无更多请求自然完成）/ `max_tokens`（token 上限）/ `max_turn_requests`（模型请求次数超限）/ `refusal`（拒绝继续）/ `cancelled`（客户端取消）。自定义值必须以 `_` 开头。当前壳跑 v1，无此字段。英文 stop reason |
| ACP 协议版本（当前壳实际） | `ACP v1` | `ACP v2` |  | 同上 | 中文：ACP 协议版本。**当前 OpenHands 壳（ACPAgent ↔ kimi acp）实际跑 ACP v1**——`openhands-sdk/openhands/sdk/agent/acp_agent.py:2694` `conn.initialize(protocol_version=1)`，v1 是 `prompt-turn` 模型（`session/prompt` 等完整 `PromptResponse`，无统一状态枚举）。**不要写"当前对接层是 ACP v2"**——v2 只是协议规范未来版（draft），当前对接层不涉及。**调研登记（2026-08-04）**：OpenHands main **无 v2 支持**（`protocol_version=1` 硬编码无版本协商，acp SDK schema ref `v0.12.2` = v1 系列）；ACP v2 官方公告（2026-07-20 `acp-v2-draft.mdx`）：**draft，官方明确"会变、别上生产、v1 长期共存"**（发布形式 `v2.0.0-alphaX`）；OpenHands issues 无 v2 升级计划。英文 ACP v1 |

## hook 语义术语（判据见 specs/modules/hooks.md §待办 + kimi code 源码取证）

> 语义纠偏组：约束 hook 相关文档用词。**两套 hook 系统**必须区分——mypi 内部 hook（`src/hooks/`，observe-only，管 mypi 主 agent 的 AgentEvent）与 kimi code / Claude Code / OpenHands 的 hook（**可阻断**，PreToolUse/Stop 等，管 agent 执行）。写"mypi hook"指前者（observe-only）；写"kimi/生态 hook"指后者（可阻断）。hook 可阻断化（mypi 侧）是待办，见 specs/modules/hooks.md。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 只观察 hook（mypi 现状） | `observe-only` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/specs/project/terminology.md` | 中文：只观察钩子。hook 只读事件、只做副作用（写日志/记忆/通知），**不能**拦截事件、**不能**阻断 agent 动作、**不能**修改/注入模型上下文（mypi v3 约束 1）。mypi 内部 hook 的语义。英文 observe-only |
| 可阻断 hook（生态标准） | `blockable` / 可阻断 |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/specs/project/terminology.md` | 中文：可阻断钩子。handler 返回 `action: 'allow' \| 'block'`（+ reason），PreToolUse 可拦截工具调用、Stop 可拒绝 agent 停止。kimi code（`HookResult.action`）、Claude Code、OpenHands（`blocked_actions` 持久化）的标准。**mypi 未实现**（待办，specs/modules/hooks.md §待办）。英文 blockable hook |
| hook 语义分级 | `hook 语义` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：hook 语义分级。按"能否改变 agent 行为"分两级：observe-only（只观察，不改行为）⊂ 可阻断（可拦截/拒绝，改行为）。mypi 内部 hook = observe-only；生态 hook = 可阻断。**写作提示**：描述 mypi 内部 hook 说"observe-only"；描述 kimi/Claude Code/OpenHands hook 说"可阻断"；不要混用（"mypi hook 可阻断"是待办，当前不成立） |
| 双端兼容 hook | `双端兼容` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/specs/project/terminology.md` | 中文：双端兼容。同一 hook 声明在 mypi 与 kimi code 两端都能被驱动（hook.md 不变，handler 双模式：被 mypi import 导出 handle / 被 kimi 按 command 拉起走 stdin/stdout）。**语义差异**：观察型事件两端都是 observe-only；阻断型事件（Stop）kimi 端保留阻断、mypi 端映射为记录（待办：可阻断化后两端语义对齐）。英文 dual-compatible hook |
| 工具使用前 hook（生态事件名） | `PreToolUse` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/specs/project/terminology.md` | 中文：工具使用前钩子。kimi/Claude Code/OpenHands 事件：agent 调用工具前触发，可返回 block 拦截（mypi 对应 AgentEvent 的 `tool_execution_start` 之前，待办加阻断点）。英文 PreToolUse |
| 停止钩子（生态事件名） | `Stop` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/specs/project/terminology.md` | 中文：停止钩子。kimi/Claude Code/OpenHands 事件：agent 想结束（FINISHED）时触发，可返回 block **拒绝停止**（把反馈注入 user 消息让 agent 继续）。**≠ resume**（Stop 管"能不能停"，resume 管"停后怎么恢复"，两码事）。mypi 对应 AgentEvent 的 `agent_end` 之前（待办加阻断点）。英文 Stop hook |

## agent 运行时术语（判据见 research/2026-08-04-0645-openhands-acp-client.md + OpenHands SDK 源码 + kimi-code agent-core-v2 源码）

> 语义纠偏组：无禁用词，约束靠**语义列**。**`agent runtime` 是 computer-use 壳的新架构归属**——engine（MVP 验证产物）不做集成，仅作业务代码参考（screen_* 工具封装 + 确定性信号）；壳 = agent runtime（从 0 开发）+ OpenHands 机制参考。OpenHands **没有** "agent runtime" 统一定义（"runtime" 在其语境指远程执行环境）；kimi-code 有 **per-agent runtime**（每 agent 实例的工具注册/激活），含义相近但范围不同，引用时用原词。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| agent 运行时 | `agent runtime` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, built-in-cli/computer-use/**, AGENTS.md` | 中文：agent 运行时。**对齐 kimi-code 定义**：执行 agent 的运行时（agent 作用域全部执行机制）——Agent 实体 + 交互循环 + 工具面（toolRegistry → toolActivation → toolApproval → toolExecutor）+ 权限（permission\*）+ 上下文（context\*）+ 状态（agent-scope state container，可观测 + 随 agent 销毁）+ 遥测 + 持久化（wire.jsonl）。kimi-code 证据：`agent-core/src/agent/cron/manager.ts` "the rest of the agent runtime (Agent / turn / telemetry / tool surface)"；`agent-core-v2/src/agent/`（agent 作用域全部执行机制）；CHANGELOG #2192 "per-agent runtime state … in the agent-scope state container"。**OpenHands 无此统一定义**（SDK 无 runtime 模块；其 "runtime" 指远程执行环境/运行中切模型；执行 agent 拆为 `Conversation` + `openhands-acp-agent-server` + `workspace`）。computer-use 语境（2026-08-04 修正）：**小脑 = kimi agent runtime（kimi acp = 其 ACP server 形态，被管 agent）；壳 = OpenHands（software-agent-sdk，管控方）**——agent runtime 是 **kimi 的（被管侧）**，不是 mypi 自研壳；mypi 侧对接层 = **openhands-client（`src/openhands-client/`，命名 2026-08-04 定稿）**：封装 OpenHands 接口 + ACP 事件解析层 + 业务逻辑；engine（`src/engine.ts`，MVP 产物）仅作业务代码参考（screen_* 工具封装 + 确定性信号），不做集成。英文 agent runtime |
| 每 agent 运行时（kimi 叫法） | `per-agent runtime` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**` | 中文：每 agent 运行时。**`agent runtime` 的 kimi-code 叫法（同义）**——kimi-code 对"每个 agent 实例的运行时"的称呼（agent-core-v2：toolContribution "registers it into the per-agent runtime registry"、toolActivation 把 toolRegistry 贡献变成 per-agent runtime 条目；CHANGELOG #2192 "per-agent runtime state … agent-scope state container"）。与 `agent runtime` 同义：mypi 文档统一用 `agent runtime`，引用 kimi 源码/文档时可用原词 per-agent runtime。英文 per-agent runtime |
| 本项目 agent 核心引擎 | `agent core` | `agent_runtime`（目录名） |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, built-in-cli/computer-use/**, AGENTS.md` | 中文：agent 核心引擎。**本项目自研的 agent 引擎**（`src/agent.ts`：Agent React Loop + 工具执行 + 事件 emit + 上下文管理，src/ 装配 `src/index.ts` 启动）——trace 语境下，其跑出的实例记录落盘 `agent_core/agent_{agentId}.jsonl`（trace hook 记录，round/tool span——round = 迭代级根，对齐术语表 `round`）。**≠ `agent runtime`**（agent runtime = 小脑 = **kimi 的** agent runtime，被管侧，术语表本组上一行）——`agent core` 是**本项目自己的引擎**，不是 kimi agent runtime；目录/文件名**不要用 `agent_runtime`**（会和"小脑 = kimi agent runtime"混淆，2026-08-11 讨论）。英文 agent core |

## 确定性工程（方法论核心思想，判据见 https://github.com/alibaba/open-code-review/blob/main/README.zh-CN.md + designs/computer-use/openhands-shell.md §8.6 策略闭环）

> **语义纠偏组**：无禁用词（"确定性/工程/Agent"均为合法词），约束靠**语义列**。核心思想：**"确定性工程 × Agent 混合驱动"**——把系统里"不能出错"的环节交给工程逻辑（代码/模板/规则，确定性、可预期、可调试），把"动态决策"交给 Agent（LLM，擅长模糊判断）。**确定性工程负责强约束，Agent 负责动态决策，各司其职。** 这不是"工程 vs Agent 二选一"，而是**分层**：确定性工程是底座（保证下限），Agent 是上层（负责弹性）。判断写作是否用对：写"某环节由确定性工程保证"时，必须能指出**具体用什么工程机制**（模板引擎/规则匹配/独立模块），不能空说"用确定性方法"；写"某环节交给 Agent"时，必须说明**为什么这里需要动态决策**（模糊/上下文相关/无固定规则）。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 确定性工程 | `确定性工程` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, AGENTS.md` | 中文：确定性工程。**核心思想（open-code-review 定义）**："将确定性工程与 Agent 结合，各司其职。确定性工程——负责强约束：对场景中'不能出错'的环节，由工程逻辑而非语言模型来保证"（精准文件筛选、智能文件打包、精细化规则匹配、外挂定位/反思组件）。**本质：把"必须正确"的环节从 LLM 的模糊性中剥离，交给可预期、可调试、可测试的工程逻辑**。mypi 对应：确定性信号（content_changed/no_progress/errHits）、工具面白名单、状态机、trace 落盘、策略闭环的 C1-C4 判据、**screen 工具服务的确定性原语**（布局/激活/窗口标题，不依赖 OCR 判断）。英文 deterministic engineering |
| Agent 动态决策 | `Agent 动态决策` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, AGENTS.md` | 中文：Agent 动态决策。**核心思想（open-code-review 定义）**："将 Agent 的优势集中发挥在它真正擅长的地方——动态决策、动态召回上下文"（场景化提示词调优、场景化工具集沉淀）。**本质：LLM 负责模糊/上下文相关的判断，不负责确定性执行**。mypi 对应：小脑的"当前 UI 是什么/滚动到哪/这个报错意味着什么"语义判断、workflow 阶段决策、升级判断。英文 agent dynamic decision |
| 混合驱动 | `确定性工程 × Agent 混合驱动` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, AGENTS.md` | 中文：确定性工程与 Agent 混合驱动。**open-code-review 核心设计理念**——确定性工程负责强约束（不能出错的环节），Agent 负责动态决策（模糊判断），两者组合而非替代。**判断标准：一个环节要么归确定性工程（必须有具体工程机制），要么归 Agent（必须说明为何需动态决策），不允许模糊地带**。mypi 对应：computer-use 的四层架构（L1 手眼确定性原语 + L2 壳确定性信号 + L3 小脑语义判断 + L4 大脑决策）正是混合驱动的落地；策略闭环（design §8.6）的 C1-C4 判定 = 确定性判据 + 大脑动态决策。英文 hybrid driven (deterministic engineering × agent) |

## subagent-bridge 命名术语（judge/steer 语义区分 + 生命周期分类，判据见 specs/modules/subagent-bridge.md 决策表"命名现状" + designs/subagent-bridge.md v2 + 2026-08-10 用户拍板生命周期分类）

> 语义纠偏组：无禁用词（judge/followup/steer 均为合法词、各司其职），约束靠**语义列**——**judge 只用于验证裁决语境，followup 只用于委派启动语境，steer 只用于 step 级注入纠偏语境**，防止"监督端点叫 judge""judge 一词混用两语义"类错误（plan 25 拆两版本）。**规范用词用英文专业术语，中文只做阐释**（同记忆召回组模式）。**openhands-mcp 的工具按工具状态的生命周期分类（2026-08-10 用户拍板）**：judge = 临时（状态在 agent runtime session，超时，裁决完生命周期结束）；followup = 可复用（openhands-mcp 托管，状态在 openhands-mcp 状态机 + agent runtime session）。**统一术语（2026-08-10 拍板 + 2026-08-13 改名）：`subagent-mcp` 不存在，一律叫 `followup mcp`（原 `steer mcp` 改名，2026-08-13 用户拍板——steer 语义回归 step 级注入原语，委派启动语义归 followup）**——followup mcp 本质上就是 subagent mcp 加上委派启动的业务逻辑；**openhands-mcp 托管的是 followup mcp**；**openhands-mcp 是 service、agent-server 也是 service，都由 service manager 管理**。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 验证裁决（临时生命周期） | `judge`（验证裁决） |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/modules/**, README.md, AGENTS.md` | 中文：验证裁决。**openhands-mcp judge 命令语义（生命周期分类：临时）**：工具状态保存在 **agent runtime 原生 subagent 的 session 里**（壳 spawn 的 kimi 会话）——**临时的、有超时机制的、结果裁决完生命周期就结束的**（2026-08-10 用户拍板分类）；以 trace 为唯一证据 + verdict JSON 判定。**写作提示**：描述验证/裁决/verdict 判定用 judge；描述委派启动**不要用 judge**（用 followup）；描述 step 级注入纠偏**不要用 judge**（用 steer）。英文 judge / adjudication |
| 委派启动（可复用生命周期） | `followup` / `followup mcp`（委派启动） | `subagent-mcp`（统一改 followup mcp，2026-08-10 拍板 + 2026-08-13 改名） |  | 同上 | 中文：委派启动。**followup = 委派启动原语（原 steer 改名，2026-08-13 用户拍板"本项目的steer改为followup"）**：spawn/复用 agent runtime 会话 + **会话消息级注入任务书**，即返 task_id（= session_id）——后台执行由壳会话承担，等完成信号由调用方后台 bash 承担（不轮询）。生命周期分类：**可复用**（状态在 openhands-mcp 状态机 + agent runtime session，2026-08-10 用户拍板）。**followup mcp（2026-08-13 用户拍板）= 原 `steer mcp` 改名 + 委派启动业务逻辑**——大脑/其他 agent runtime 经 MCP（`followup_start`/`followup_status` 形态，原 `steer_start`/`steer_status`）请求委派；**openhands-mcp 托管的是 followup mcp；openhands-mcp 是 service、agent-server 也是 service，都由 service manager 管理**。英文 followup |
| step 级注入纠偏（原语粒度描述，未实现） | `steer`（step 级注入纠偏） |  |  | 同上 | 中文：step 级注入纠偏。**steer 原语（2026-08-13 粒度描述登记，参考 deepseek-harness `steer()`）**：向**进行中 agent 的 next-step 队列**注入消息并唤醒（`send(target:'next-step', wakeup:true)`），配合 `turn-stopping` 拦截（turn 即将关闭时数据驱动决定是否续跑——防 agent 提前收工）。**当前本项目未实现**——壳（OpenHands agent runtime）仅提供会话级 `sendMessage`，无 step 级注入；原 steer 的委派启动语义已改名 followup（2026-08-13 用户拍板）。未来若实现 = 宿主级原语（非 mcp 工具面）。英文 steer |

## 服务托管分工（进程 vs 会话，2026-08-11 用户拍板登记）

> 语义纠偏组：无禁用词，约束靠**语义列**。**进程托管 ≠ 会话操控**——service manager（外部编排器）管 agent-server / openhands-mcp / screen 工具服务的**进程生命周期**（拉起/就绪探测/停止/孤儿兜底/空闲回收）；openhands-client（消费层）管**会话级操控**（被管会话 run/resume/pause/abort/goal/status + 壳 8 态翻译 + 事件流消费），**不管进程**。工具状态生命周期（judge 临时 / steer 可复用，见上组）是 openhands-mcp 的工具分类维度，与进程/会话分工正交。**分工链（2026-08-11 用户确认）**：service manager 管进程（壳 + 工具服务常驻）→ openhands-client 管会话（操控壳被管会话）→ 壳（agent-server）托管小脑 agent 干活。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 进程编排器 | `service manager` |  |  | `project_develop_docs/designs/**, project_develop_docs/specs/**, project_develop_docs/plans/**, project_develop_docs/research/**, project_develop_docs/modules/**, README.md, AGENTS.md` | 中文：服务管理器 / 外部编排器。本项目 App 级进程管理（`built-in-cli/service/`，2026-08-09 移植）：拉起长驻服务（agent-server / openhands-mcp / screen 工具服务）+ 就绪探测 + 停止（taskkill 整树）+ 孤儿兜底 + **空闲回收**——agent-server 暴露 `/server_info` 的 `idle_time` 观测点，官方 runtime-api/k8s 即轮询该端点杀空闲进程；service manager 承接官方"外部编排器"角色，对齐 ManagedAPIServer 模式（subprocess.Popen + /health 轮询 + terminate → kill 兜底）。**管进程，不管会话**。英文 service manager / external orchestrator |
| 会话级操控 | `openhands-client`（会话级操控） |  |  | 同上 | 中文：会话级操控。openhands-client 对被管**会话**的操作面：run/resume/pause/abort/goal/status 等 + 壳 8 态翻译（`state-machine.ts` `canTransition` 规则校验）+ REST/WS 事件流消费；状态投影持久化 `.mypi/openhands/engine.state`，client call 级恢复。**不管进程**——agent-server 进程的拉起/停止/空闲回收是 service manager（外部编排器）职责。英文 conversation-level control |

## approval-gate 门控术语（壳侧审批门控，2026-08-12 改名登记）

> 语义纠偏组：**壳侧审批门控** = `approval-gate`（禁用 `acp-hook`）——模块 `src/openhands-client/approval-gate.ts`（曾用名 acp-hook，2026-08-12 改名）。**归属 = openhands-client 消费层的"审批决策"业务**（术语表"agent 消费层"：消费壳接口 + 状态翻译 + **审批决策**）；**ACP 协议 wire 细节由 agent-server 壳内处理**（`request_permission` 回调在 `_OpenHandsACPBridge`，acp_agent.py:1410，ACP client SDK `acp/client/router.py` 自动路由）——消费层不直接调 ACP，只定义门控判定 + 生成 monkey-patch 指令字符串，由 service-manager 的 agent-server def 包装注入。**接线结论（2026-08-12 源码取证）**：kimi acp-server 进程内跑完整 agent-core-v2 引擎 → permissionGate policy 链（default mode = manual → Bash 不在 default-tool-approve → fallback-ask 无条件 ask）→ interaction-bridge 发 ACP `session/request_permission` → 壳 `_OpenHandsACPBridge.request_permission` 回调（当前 auto-approve）→ approval-gate monkey-patch 替换为三态门控（布局保护 reject / Bash 沙箱门控（plan 38：workspace 内文件读写 approve，其他 reject——fail-closed）/ 白名单 approve / 其他放行）。**命名沿革**：`acp-hook`（2026-08-09 立项）→ **`approval-gate`（2026-08-12 改名：语义是程序化审批门控，不是 kimi code 的事件 hook，禁用旧名）**。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 壳侧审批门控 | `approval-gate` | `acp-hook` | 描述存量历史（plan 13 等归档文档原文）用引号包裹 | `project_develop_docs/specs/modules/approval-gate.md, project_develop_docs/plans/35-bash-gate-and-three-screen.md, src/openhands-client/**, built-in-cli/service/**, README.md, AGENTS.md` | 中文：壳侧审批门控。openhands-client 消费层的审批决策模块（`src/openhands-client/approval-gate.ts`）——定义三态门控判定（布局保护命中 → reject / Bash → 沙箱门控（plan 38：workspace 内文件读写 approve，其他 reject）/ 白名单 screen_* → approve / 其他放行）+ 生成给 agent-server 的 monkey-patch 指令字符串（替换壳 `_OpenHandsACPBridge.request_permission` 回调，agent-server 进程内裁决，不经协议传递）。**≠ kimi code 事件 hook**（kimi/生态 hook 是 PreToolUse/Stop 可阻断事件；本模块是 ACP 审批回调的 monkey-patch 注入）。**≠ 壳**（壳 = agent-server 统一 agent runtime 抽象层；本模块是消费层定义、编排层注入）。英文 approval gate |

## agent-gateway 命名术语（本地委派网关 + capability 体系，2026-08-13 用户拍板立项）

> 语义纠偏组：**本地委派网关** = `agent-gateway`——capability 声明式封装子 agent 委派的本地层。**与 agent-server（统一 agent runtime 抽象层）区分**：agent-server = OpenHands 壳 + kimi agent runtime，管**被管会话**（大脑/小脑，生命周期/8 态/事件流/审批）；agent-gateway = 主 agent 侧**一次性委派**子 agent（coder/explore），独立 kimi 进程（`kimi --agent-file <path> -p "<task>"`——--agent-file 在 -p 之前，探针实测 2026-08-13）跑完退出，能力 = capability 声明（kimi Agent 文件 frontmatter 超集）。**目录/文件名禁用 `agent_runtime`**（2026-08-11 拍板：会和"小脑 = kimi agent runtime"混淆）。命名依据：deepseek-harness 术语表 gateway = "适配进程、网络、RPC 或 API 边界"的命名角色（研究源码区 `docs/i18n/terminology.md`）。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| 本地委派网关 | `agent-gateway` | `agent_runtime`（目录名）\| `agent-runtime` | 描述 deepseek-harness 原文 | `project_develop_docs/specs/modules/agent-gateway.md, project_develop_docs/designs/agent-gateway.md, project_develop_docs/plans/42-agent-gateway.md, src/agent-gateway/**, README.md, AGENTS.md` | 中文：本地委派网关。**capability 声明式封装子 agent 委派的本地层**（`src/agent-gateway/`，2026-08-13 立项）——主 agent/workflow 按 capability profile 委派子 agent：能力边界（工具面白名单/禁用）、约束（超时/输出契约）、提示词模板全部声明化；第一后端 = kimi CLI（`--agent-file` 加载声明，kimi 官方 tools/disallowedTools 双重强制检查 = 确定性门控），agent-core 后续可插拔（seam 三角色：Definition/Provider/Consumer）。**≠ agent-server**（agent-server = 统一 agent runtime 抽象层，管被管会话；agent-gateway = 一次性委派，**轻量级本地化**——本地直连 kimi CLI 跑完退出，无状态机/事件流/审批/长驻）。英文 agent gateway |
| 能力声明 | `capability` | `feature`（能力） | 描述 dsh 原文 | 同上 | 中文：能力声明。**capability = 一个子 agent 能做什么的声明**（对齐 deepseek-harness 术语表 capability=能力，≠feature=功能）：工具面白名单/禁用/委派范围/提示词片段/输出契约；声明文件 = kimi Agent 文件（md + frontmatter）超集，新增 profile = 新增声明文件不改代码。英文 capability |
| 委派后端 | `DelegationProvider` |  |  | 同上 | 中文：委派后端。agent-gateway 的 provider 接口（seam：Definition/Provider/Consumer 三角色）——本期实现 `KimiProvider`（spawn `kimi --agent-file <path> -p "<task>"`），后续 `agent-core` 后端实现同一接口即换执行世界。英文 delegation provider |

## workflow 命名术语（workflow 编排层，2026-08-14 用户拍板立项）

> 语义纠偏组：**workflow 编排层** = `workflow`（模块 `src/workflow/` + `workflow` CLI）——开发流程可执行化的编排层：加载 workflow 声明（meta + 声明式步骤），确定性推进（委派 agent-gateway + 判据 + 分支路由）。**与三个概念区分**：① skill 概念的 develop-workflow（`.agents/skills/develop-workflow/` = 知识源文档，workflow 实例是可执行化投影，两存并行）；② **goal**（openhands-client 的 goal API = 同 session 长跑/后台/恢复/审批——workflow 与 goal 职责边界严格分离：workflow = 有界一次性委派/扇出，goal 的"后台/恢复/审批/整体超时"不属于 workflow，2026-08-14 用户纠偏"不要混为一谈"）；③ agent-gateway（委派底座——workflow 只消费其 CLI，不 import 代码）。重构蓝本：deepseek-harness workflow 包（meta/body 分离 + 纯编排 + 观察权/控制权分离 + fatal/null 二分 + seam）。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| workflow 编排层 | `workflow`（编排层） | `agent_runtime`（目录名）\| 把 workflow 当 goal 描述 | 描述 deepseek-harness 原文 | `project_develop_docs/specs/modules/workflow.md, project_develop_docs/designs/workflow.md, project_develop_docs/plans/43-workflow-orchestration.md, src/workflow/**, README.md, AGENTS.md` | 中文：workflow 编排层。**开发流程可执行化的编排层**（`src/workflow/`，2026-08-14 立项）——加载 workflow 声明（md：frontmatter meta + body 声明式步骤列表），确定性推进每步：委派 capability 服务（`ctx.capabilities.delegate`，进程内消费）→ 判据检查（确定性 file/grep/cmd + 可选 judge）→ 分支路由（pass→next / fail→retry/abort）。**纯编排不做业务执行**（业务 = 子 agent capability 委派）；**≠ goal**（goal = openhands-client 的 goal API，同 session 长跑，后台/恢复/审批归它）；**≠ develop-workflow skill**（知识源文档，实例是可执行化投影）。英文 workflow orchestration layer |

## capability / cordis 命名术语（AI-native 开发范式，2026-08-14 用户拍板立项）

> 语义纠偏组：**capability = 依赖 cordis 的独立模块**（`src/capability/`，原 agent-gateway 迁入其 runtime 子模块）——对外 `ctx.capabilities` 服务（cordis Service），runtime/ = 其 agent runtime 依赖（capability-loader + KimiProvider）。**cordis = 插件框架**（`@deepseek-ai/cordis` v4.0.1，dsh 底层，npm 依赖进 node_modules——隔离第三方框架，不 vendor 复制）。**AI-native 开发范式** = 插件骨架模板（apply + inject + Service 子类）给 coding agent"复制模板填业务"——模板代码结构强制，不是文档 LLM 自觉（对齐 kimi align.md DI×Scope 模板 + dsh cordis-tutorial）。**agent-gateway 已废止**（2026-08-14 用户拍板迁入 capability——"相当于 capability 内部使用的 agent runtime 依赖"）。

| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义（中英对照） |
|------|---------|--------|-----------|--------|-----------------|
| capability 模块 | `capability`（模块） | `agent-gateway`（已废止）\| `feature`（能力） | 描述历史归档 | `project_develop_docs/specs/modules/capability.md, project_develop_docs/designs/capability.md, project_develop_docs/plans/44-capability-module.md, src/capability/**, README.md, AGENTS.md` | 中文：capability 模块。**依赖 cordis 的独立模块**（`src/capability/`，2026-08-14 立项）——对外 `ctx.capabilities` 服务（list/load/delegate），runtime/ 子模块容纳原 agent-gateway 的 capability-loader/KimiProvider（agent runtime 依赖）；插件骨架模板（templates/）给 coder 复制填业务。**≠ agent-gateway**（独立 CLI 网关，已废止迁入 capability/runtime/）；**≠ workflow**（编排层，消费 capability 服务）。英文 capability module |
| 插件框架 | `cordis` |  |  | 同上 | 中文：插件框架。**`@deepseek-ai/cordis` v4.0.1**（dsh 底层，npm 依赖进 node_modules，隔离第三方框架）——插件 = `apply(ctx)` 函数 / `Service` 子类 / `inject` 依赖声明；组合 = 配置列表。capability/workflow 均基于它装配。英文 cordis plugin framework |
| 插件骨架模板 | `templates`（插件模板） |  |  | 同上 | 中文：插件骨架模板。**`src/capability/templates/` 三份模板**（apply 函数 / Service 子类 / 消费 inject）——coder 复制填业务，模板头部写 scope 纪律（状态按身份归 App/Session/Agent，只注入自己 scope 或祖先，对齐 kimi align.md）。英文 plugin skeleton templates |

## develop-service 命名术语（开发流程 cordis 服务插件，2026-08-14 用户拍板立项）

> 语义纠偏组：**develop-service = 开发流程 cordis 服务插件**（`src/develop-service/`，2026-08-14 立项）——把开发流程（orient/design/implement/test/verify 五步）从"CLI 工具 + 声明数据"升级为可注入服务：`apply(ctx)` 注册 `ctx.develop` 服务（run 执行开发流程 / stage 单步推进 / listWorkflows），内部**复用** workflow-executor 编排 + capability 委派（薄服务壳，零重复实现——plan 44 死代码教训），CLI 薄壳装配（workflow CLI 进程内 ctx.plugin 两插件，命令面不变）。**依赖链单向**：develop-service → workflow → capability（业务服务层 → 编排层 → 委派底座）。**是 cordis 服务插件生态的一员**（capability 是第一个，develop-service 是第二个——templates/service-plugin 模板的第一个真实业务消费实例）。

| 术语 | 规范用词 | 禁用词 | 参考源 | 相关文档 | 说明 |
|------|---------|--------|--------|---------|------|
| 开发流程服务插件 | `develop-service` |  | 描述本模块 | `project_develop_docs/specs/modules/develop-service.md, project_develop_docs/designs/develop-service.md, project_develop_docs/plans/46-develop-service-cordis-plugin.md, src/develop-service/**, README.md, AGENTS.md` | 中文：开发流程 cordis 服务插件。**`src/develop-service/`**（2026-08-14 立项）——`apply(ctx)` 注册 `ctx.develop` 服务（run/stage/listWorkflows），复用 workflow-executor 编排 + capability 委派（薄服务壳零重写）；CLI 装配消费链（主 agent bash 调 workflow CLI → CLI 进程内 ctx.plugin(DevelopService + CapabilitiesService)）。**≠ workflow**（workflow = 编排层管流程推进，develop-service = 开发流程业务服务层，依赖 workflow）；**≠ capability**（capability = 委派底座/插件生态，develop-service 经 workflow 间接触达）。英文 develop service plugin |

