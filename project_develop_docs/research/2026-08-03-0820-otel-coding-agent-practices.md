# OTel 协议研究与 coding agent 接入实践

> 场景: 评估 mypi 接入 OpenHands agent-canvas 控制面的技术路径——用户问"适配 OTel 协议需要做哪些扩展"。研究 OTel/OTLP 协议本身，并取证 eve / OpenHands / vercel-ai / kimi-code / Claude Code 五个 coding agent 的接入方式，确认 agent-canvas 到底消费什么协议。

> 创建日期: 2026-08-03 08:20
> 来源: OpenTelemetry 官方文档 + Anthropic 官方文档 + 本地源码取证（eve / openhands / openhands-sdk / vercel-ai / kimi-code / Claude Code 源码）
> 前置研究: `2026-08-02-0838-eve-observability.md`、`2026-08-03-0154-openhands-agent-sdk.md`、`2026-08-02-1953-eve-trace-data-structure.md`

## 核心结论（一句话）

**OpenHands agent-canvas 控制面消费的是 agent-server REST/WS + ACP 协议，不消费 OTel**；OTel 只是 OpenHands SDK 内部（及 eve / Claude Code）的**可观测性导出标准**。mypi 想接入 agent-canvas，关键路径是 **ACP 协议（Agent-Client Protocol）**，OTel/OTLP 是配套的观测通道，两者解决的问题不同。

---

## 1. OTel 协议核心（官方概念）

### 1.1 三个信号（Signals）

| 信号 | 作用 | 对应 mypi 现状 |
|------|------|----------------|
| **Traces** | 一次请求的跨组件路径（span 组成的 DAG） | `.mypi/traces/*.jsonl` span 树 |
| **Metrics** | 可聚合的数值测量（counter/gauge/histogram） | 未做 |
| **Logs** | 结构化日志 | 未做 |

### 1.2 Trace 的构成（关键概念）

- **Trace** = 一组 span 组成的 DAG，边是 parent/child 关系
- **Span** = 一个操作单元，包含：操作名、起止时间戳、Attributes（key-value 元数据）、Events（单点时间戳标注）、Parent span ID、Links、Status
- **SpanContext** = 跨进程传播的最小身份：`trace_id`（16 字节随机）+ `span_id`（8 字节）+ trace flags + tracestate
- **SpanKind**：CLIENT / SERVER / INTERNAL / PRODUCER / CONSUMER——提示后端如何组装 trace

### 1.3 上下文传播（Context Propagation）

- **W3C TraceContext 规范**：`traceparent` 请求头格式 `00-<trace_id>-<parent_span_id>-<trace_flags>`（如 `00-a0892f3577b34da6a3ce929d0e0e4736-f03067aa0ba902b7-01`）
- **Baggage**：跨服务传播任意 key-value（有隐私风险，勿放凭证）
- 传播是"分布式追踪"的核心——span 无论在哪生成，都能通过 trace_id 组装回同一 trace

### 1.4 导出（Export）

- **OTLP** = OpenTelemetry Protocol：官方传输协议，支持 gRPC（4317）与 HTTP/protobuf（4318）
- 标准环境变量：`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`、`OTEL_EXPORTER_OTLP_TRACES_HEADERS`、`OTEL_TRACES_EXPORTER`
- **Collector** 架构：应用 → SDK Exporter → Collector（聚合/采样/清洗）→ 后端（Jaeger/Laminar/Langfuse…）
- 标准库分层：**API**（跨切面接口，被第三方库 import）/ **SDK**（应用所有者安装）/ **Semantic Conventions**（语义约定命名）/ **Contrib**（可选集成）

### 1.5 语义约定（Semantic Conventions）

- **gen_ai.\*** 系列是 LLM 遥测的标准属性：`gen_ai.operation.name` / `gen_ai.provider.name` / `gen_ai.request.model` / `gen_ai.response.id` 等
- eve 使用该系列（见第 2 节源码）；属性命名标准化让不同后端的 trace 可互相理解

---

## 2. 各 coding agent 接入方式取证

### 2.1 eve（最完整的 OTel 参考）

**结论：原生 OTel，`agent.*` 结构语义 + OTLP/JSON 落盘**

- 依赖 `@opentelemetry/api` + `@opentelemetry/otlp-transformer` + `sdk-trace-base`（`packages/eve/package.json`）
- 结构语义（`agent-otel-provider.ts`）：
  ```
  session trace（agent.session.id = traceId，所有 turn 共享）
    └── agent.turn（agent.turn.id, sequence）
        └── agent.step（agent.step.index, attempt）
            ├── 模型 span（gen_ai.operation.name / provider / model）
            └── agent.action（kind: tool/skill/subagent/remote-agent）
  ```
- 关键设计：**session = trace**（跨 turn 稳定 traceId）；subagent 用独立 session trace，通过 **link** 指回调用方
- 落盘：`.eve/traces/v1/<traceId>/<spanId>.otlp.json`，不可变 OTLP/JSON 段是唯一事实源，索引是可重建消费者
- 内容默认不捕获（消息/工具参数 off by default，结构化属性默认开）

### 2.2 OpenHands SDK（Python）

**结论：OTel 是"可选可观测性 provider"，通过 Laminar 懒加载；控制面不依赖它**

- `observability/laminar.py`：`maybe_init_laminar()` 按 env（`LMNR_PROJECT_API_KEY` / `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` 等）懒加载，未设置时零开销 pass-through
- `@observe` 装饰器：不启用时不 import lmnr，纯 pass-through
- **RootSpan** 长生命周期 span（会话级）：`start_span` + `use_span` 跨 asyncio/线程/进程重附着（解决 contextvars 并发丢失，实测约 60% 会话丢失 trace context）
- span_type：DEFAULT / LLM / TOOL

### 2.3 OpenHands 前端 agent-canvas（关键！）

**结论：控制面走 ACP + agent-server 协议，不消费 OTel**

- `src/api/event-service/`：REST 拉事件历史 + `respond_to_confirmation`（管控：确认/拒绝）
- `src/api/acp-service/`：探测第三方 agent（claude-code / codex / gemini-cli）的登录状态——**ACP 是接入第三方 agent 的方式**
- `acp_agent.py`（SDK 侧）：`from acp.client.connection import ClientSideConnection`——通过 `@agentclientprotocol/*` npm 包接入 Claude Code / Codex / Gemini
- **前端是纯薄代理**：`src/api/` 全是 `@openhands/typescript-client` 适配层；真正逻辑（事件持久化、agent loop、状态机）在 Python SDK
- **OTel 在 OpenHands 里的位置**：只是 SDK 内部可观测性（Laminar provider），前端控制面不读 OTLP

### 2.4 vercel-ai SDK 7.x（趋势信号）

**结论：从 OTel 转向 Node 内置 tracing-channel——"事件总线 + 可插拔集成"**

- `src/telemetry/tracing-channel.ts`：`'ai:telemetry'` 命名 channel，消息 = `{type, event}`（generateText / streamText / step / languageModelCall / executeTool / embed / rerank）
- `telemetry-registry.ts`：`registerTelemetry(...integrations)` 全局注册可插拔集成
- **不再直接依赖 `@opentelemetry`**（v7 源码无 opentelemetry import）——用 Node 原生 `AsyncLocalStorage` / `tracingChannel` 作为事件管道
- 这印证了 eve 的架构判断：**框架层只发事件，观测集成是插拔的**；OTel 只是其中一个可选的消费端

### 2.5 kimi-code（同侪参考）

**结论：自研 telemetry 事件系统，不走 OTel**

- `packages/agent-core-v2/src/app/telemetry/`：`defineTelemetryEvent` 事件注册 + `ITelemetryService.track2`，事件含 `trace_id` / `turn_id`（**trace_id 是业务关联字段，不是 OTel 的**）
- `agentTelemetryContext.ts`：`loop` domain 设置 `turn_id` 和 `trace_id`——kimi 用 trace_id 做会话内事件关联，但导出走自家云上报（`kfc_` 前缀），不接 OTLP
- 命名规范值得抄：事件/属性 snake_case、时长带 `_ms` 单位后缀、不注册用户内容/文件路径

### 2.6 Claude Code（最接近 mypi 的产品）

**结论：原生 OTel——三信号（metrics/logs/traces）导出；traces 为 beta 需显式开启；`claude_code.*` span 命名**

> 注：本地源码 `claude-code-source-code` 为旧版（beta 特性未完整），本节以 Anthropic 官方文档为准（docs.claude.com/en/docs/claude-code/monitoring-usage，页面 2026-08-03 抓取）。

**① 三信号导出（OTel 标准，全部可选）**
- 总开关：`CLAUDE_CODE_ENABLE_TELEMETRY=1`
- **Metrics**（`OTEL_METRICS_EXPORTER=otlp`）：时间序列，如 `claude_code.session.count`；默认 60s 导出间隔
- **Logs/Events**（`OTEL_LOGS_EXPORTER=otlp`）：结构化事件，如 `claude_code.user_prompt`；默认 5s 导出间隔；OTLP event 记录带 `trace_id`/`span_id` 关联
- **Traces**（beta）：需 `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` + `OTEL_TRACES_EXPORTER=otlp`，默认关闭；复用 OTLP 公共配置（endpoint/protocol/headers/mTLS）
- 通用配置：`OTEL_EXPORTER_OTLP_PROTOCOL`（grpc / http/json / http/protobuf）、`OTEL_EXPORTER_OTLP_ENDPOINT`（默认 localhost:4317）、`OTEL_EXPORTER_OTLP_HEADERS`（认证）、按信号可覆盖的 `*_TRACES_/METRICS/LOGS_ENDPOINT`

**② span 层级（官方文档，与旧源码一致）**
```
claude_code.interaction（根，一次用户 prompt → 响应周期）
  ├── claude_code.llm_request（模型/model、tokens、ttft_ms；连 Anthropic API 时带 W3C traceparent）
  ├── claude_code.hook（requires detailed beta tracing）
  └── claude_code.tool（父 = interaction）
      ├── claude_code.tool.blocked_on_user（等权限决策）
      ├── claude_code.tool.execution
      └── (Agent/Task tool) subagent 的 llm_request / tool spans 嵌套在父 tool 之下
```

**③ 关键设计（对 mypi 最具参考价值）**
- **分布式传播**：
  - 子进程自动继承 `TRACEPARENT` 环境变量（W3C trace context）——Bash/PowerShell 子进程可把 span 挂到同一 trace 下
  - 模型请求带 `traceparent` 头、`traceresponse` 记录为 span link——客户端 span 与服务器侧 trace 相连
  - Agent SDK / `-p` 会话**读取入站 `TRACEPARENT`/`TRACESTATE`**——嵌入方把 trace context 传入子进程，Claude Code 的 span 成为调用方 trace 的子节点；交互式会话忽略入站值（避免 CI/容器污染）
- **隐私默认**：span 默认 redact prompt 文本、工具输入、工具内容（`OTEL_LOG_USER_PROMPTS` / `OTEL_LOG_TOOL_DETAILS` / `OTEL_LOG_TOOL_CONTENT` 才记录）
- **托管环境锁定**：managed settings 可强制 OTLP 目标（移除开发者设置的 endpoint/protocol/credentials），企业集中管控
- **状态语义**：llm_request / tool.execution / hook 失败时设 `ERROR` 状态，其余 span 始终 `UNSET`
- **旧源码补充**（实现细节，与新文档不冲突）：`AsyncLocalStorage` 管 span 上下文；`WeakRef` + TTL 30min 清理孤儿 span；`span.type` 属性区分类型
- 结论：Claude Code 是"OTel 原生导出"的最直接参照——mypi 的 trace hook 落盘 JSON 与它的 OTLP 导出一一对应；**`TRACEPARENT` 子进程传播 + 入站 trace context 是"分布式 agent trace"的现成机制**，对应 mypi 未来 subagent 场景

---

## 3. 核心认知澄清：控制面 ≠ 观测面

| 概念 | 协议 | 解决什么 | mypi 需要的 |
|------|------|---------|-------------|
| **控制面**（agent-canvas） | ACP + agent-server REST/WS | 人看多个 agent、发确认/暂停、管理会话 | ACP server 端（像 Claude Code 那样被托管） |
| **观测面**（trace 可视化） | OTel/OTLP | trace 导出到 Jaeger/Laminar/Langfuse 等 | OTLP exporter（可选 provider） |
| **内部事件** | 自研（AgentEvent / tracing-channel） | agent loop 发出结构化生命周期事件 | mypi 已有 AgentEvent（hook 订阅） |

**OpenHands 控制面怎么接第三方 agent（ACP 视角）**：
- OpenHands SDK 的 `acp_agent.py` 用 `ClientSideConnection` 连第三方 agent 的 ACP server
- Claude Code / Codex / Gemini 都是通过 `@agentclientprotocol/*` 适配——**一个 agent 只要实现 ACP server 端协议，就能被 agent-canvas 托管**
- ACP 是 `@agentclientprotocol` 组织维护的规范（npm 包：`claude-agent-acp` / `codex-acp` 等）

**mypi 的两条接入路径**：
1. **路径 A（ACP，进 agent-canvas 控制面）**：mypi 实现 ACP server 端 → 被 OpenHands 当第三方 agent 托管 → 人类在 agent-canvas 上看决策链路、发确认。**这是"接入控制面"的正路**，但工作量大（ACP 是完整协议栈，包含会话/工具/确认/媒体消息）
2. **路径 B（OTLP，进 OTel 生态观测）**：mypi 的 trace 输出标准化为 OTLP → 接 Laminar/Jaeger/Langfuse 看 trace。**这是"观测"不是"管控"**，工作量小（trace hook 落盘已近 OTLP 结构）

---

## 4. 对 mypi 的建议

### 4.1 分层决策

```
mypi agent loop ──emit──> AgentEvent（已有，内部事件）
                            │
                    ┌───────┴────────┐
                    ▼                ▼
             trace hook        观测 provider（可插拔）
          （已有，落盘 JSON）        │
                            ┌───────┼────────┐
                            ▼       ▼        ▼
                    OTLP exporter  本地 JSON   ACP server（未来）
                    （路径 B）     （现状）    （路径 A，接 agent-canvas）
```

### 4.2 建议优先级

**🟢 近期（低成本、验证 OTel 生态价值）**
1. **trace 输出对齐 OTLP 结构**：现有 span 格式（`{traceId, spanId, parentSpanId, name, kind, startedAt, endedAt, duration, status, attrs}`）与 OTLP span 基本同构，补 `traceparent` 可导出字段即可
2. **OTLP exporter 做成可插拔 provider**：参照 eve/OpenHands 的懒加载模式——设 `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` 才激活，零配置时纯本地 JSON（现有行为不变）。这符合用户"先做好接口"的思路：**消费层可插拔，记录层不耦合**
3. **命名对齐 gen_ai.\* 语义约定**：llm span 属性用 `gen_ai.request.model` 等标准名，未来接任何后端零映射

**🟡 中期（决定要不要进 agent-canvas）**
4. **研究 ACP 协议可行性**：`@agentclientprotocol` 的 npm 包评估——mypi 实现 ACP server 端的成本 vs 收益（人类多 agent 管控）。注意：mypi 是 TS，`claude-agent-acp` / `codex-acp` 是 Node 实现，TS 侧接入是可行的
5. **管控能力缺口**：现在 hook observe-only，无阻断。要支撑"人类发确认/暂停"，需要在 agent loop 层暴露控制接口（openhands 的 state machine / respond_to_confirmation 是参照）——这是比 OTel 更根本的架构变化

**⚪ 远期 / 不做的**
6. **完整 Collector 部署**：mypi 单机场景不需要；导出到远端后端时由后端/collector 处理
7. **Metrics/Logs 信号**：当前需求只有 traces

### 4.3 一句话结论

**接 OpenHands 控制面 = 做 ACP server（路径 A），不是配 OTel；但 OTel 是让 mypi trace 进入通用可观测生态的便宜通道（路径 B），两者可以先后做、不冲突。先做 B（成本低、验证标准协议价值），ACP 是否值得做等 B 落地后再评估。**

---

## 5. 参考链接

- OpenTelemetry Traces 概念：https://opentelemetry.io/docs/concepts/signals/traces/
- Context Propagation：https://opentelemetry.io/docs/concepts/context-propagation/
- OTel 总览/语义约定：https://opentelemetry.io/docs/specs/otel/overview/
- OpenAI Agents SDK Tracing：https://openai.github.io/openai-agents-python/tracing/
- **Claude Code OTel 官方文档**：https://docs.claude.com/en/docs/claude-code/monitoring-usage（含 traces beta / span hierarchy / 三信号配置；本地旧源码 `claude-code-source-code` 仅作实现细节参考）
- ACP（Agent-Client Protocol）：`@agentclientprotocol` npm 组织（Claude Code / Codex / Gemini 均由 openhands 通过它接入）
- 本地取证路径：`D:/learn/agent/eve`、`D:/learn/agent/openhands`、`D:/learn/agent/openhands-sdk`、`D:/learn/agent/vercel-ai`、`D:/learn/agent/kimi-code`、`D:/learn/agent/Claude Code/claude-code-source-code`
