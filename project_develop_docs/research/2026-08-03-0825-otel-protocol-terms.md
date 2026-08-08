# OTel/OTLP 协议术语研究报告：可观测性协议术语体系

> 场景: 集中解释 OpenTelemetry（OTel）协议术语体系——mypi 评估接入 OTel 生态时，文档/代码/对话中出现的 OTLP、trace、span、span context、traceparent、semantic conventions 等术语需要一个统一解释与对照，防止"OTel 与 OTLP 混用""trace 与 span 混用"类理解偏差。术语表登记见 `built-in-cli/check/terminology.md`。

> 创建日期: 2026-08-03 08:25
> 来源: OpenTelemetry 官方文档 + `research/2026-08-03-0820-otel-coding-agent-practices.md`（coding agent 接入实践）
> 读者: mypi 开发者/agent 写文档或讨论可观测性时的术语速查

## 一句话定位

OTel 是**可观测性标准**（项目 + 规范总称），OTLP 是其中**传输协议**（怎么把数据发出去）；trace 是**完整请求链路**（一组 span 的树），span 是**单个操作单元**（树上的一个节点）。本文按"从大到小"的层级组织，先建立全局概念再逐词解释。

---

## 1. 术语层级总览

```
OpenTelemetry (OTel) ── 可观测性标准（项目 + 规范总称）
├── Signals（信号）：Traces / Metrics / Logs —— 三种观测数据类型
│   └── Trace（一条完整请求链路）= Span 组成的树
│       └── Span（一个操作单元）＝ 树上的节点
│           ├── SpanContext（span 的最小身份：trace_id + span_id + flags + state）
│           ├── Attributes（key-value 元数据）
│           ├── Events（单点时间戳标注，结构化日志）
│           ├── Status（Unset / Ok / Error）
│           └── Links（关联其他 span，跨 trace 因果）
├── Context Propagation（上下文传播）＝ 把 span context 跨进程传下去
│   └── W3C TraceContext（标准：traceparent / tracestate 头）
├── Semantic Conventions（语义约定）＝ 属性命名标准（如 gen_ai.*）
└── 导出链路：SDK Exporter → Collector（可选）→ 后端
    └── OTLP（传输协议）：gRPC 4317 / HTTP 4318
```

**核心区分**（最易混用的两对）：
- **OTel ≠ OTLP**：OTel 是"标准/项目"，OTLP 是"协议/传输格式"。说"接 OTLP"= 按 OTLP 协议导出；说"用 OTel"= 整套可观测性标准
- **trace ≠ span**：trace 是完整链路（树的整体），span 是单个操作（树的节点）。说"trace 树/决策链路"指整体；说"span 层级/父子 span"指节点

---

## 2. 逐术语解释

### 2.1 顶层：OpenTelemetry / Signal / Resource

| 术语 | 中文阐释 | 定义 | 易混点 |
|------|---------|------|--------|
| **OpenTelemetry (OTel)** | 开放遥测 | 开源可观测性标准：API/SDK/语义约定/导出协议的总称，由 CNCF 维护 | 与 OTLP 混用（见 2.5） |
| **Signal（信号）** | 信号 | 观测数据的一种类型：Traces / Metrics / Logs 三信号，各自独立但共享上下文传播 | 常被忽略——agent 遥测通常只要 Traces |
| **Resource（资源）** | 资源 | 产生遥测的实体信息（服务名/版本/主机），随每条数据附加 | — |

### 2.2 Trace 与 Span（核心）

| 术语 | 中文阐释 | 定义 | 易混点 |
|------|---------|------|--------|
| **Trace** | 链路 | 一次逻辑操作的完整路径，由多个 span 组成的 DAG（有向无环图）；根 span 无 parent | 与 span 混用；说"trace 树"指整体 |
| **Span** | 跨度/操作单元 | 一个操作单元：有名字、起止时间、attributes、events、parent_id、status | 说"span 层级/父 span"指节点 |
| **SpanContext** | 跨度上下文 | span 的最小不可变身份：trace_id + span_id + trace flags + tracestate；跨进程传播的就是它 | 是"身份"不是"内容"——消息体不在此列 |
| **TraceId** | 链路 ID | 16 字节随机数，标识整条 trace；所有同 trace 的 span 共享 | mypi 场景：一个 agent 会话的 traceId 应稳定 |
| **SpanId** | 跨度 ID | 8 字节随机数，标识单个 span；子 span 的 parent_id = 父 span 的 span_id | — |
| **parent_id** | 父 ID | 子 span 指向父 span 的 span_id；空 = 根 span | — |
| **SpanKind** | 跨度类型 | CLIENT / SERVER / INTERNAL / PRODUCER / CONSUMER，提示后端如何组装 | agent 内部逻辑多用 INTERNAL |
| **Span Event** | 跨度事件 | span 上的单点时间戳标注（结构化日志）；有含义的时间点用 Event，无时间含义的用 Attribute | — |
| **Span Attribute** | 跨度属性 | key-value 元数据（key 必须字符串，value 可为 string/bool/float/int/数组） | 有标准命名（语义约定） |
| **Span Status** | 跨度状态 | Unset（默认，无错完成）/ Ok（显式成功）/ Error（出错） | 与 HTTP 状态码无关 |
| **Span Link** | 跨度链接 | 关联其他 span（可跨 trace），表达因果/批量/异步关系 | 与 parent 不同：link 不构成父子 |

### 2.3 传播（Context Propagation）

| 术语 | 中文阐释 | 定义 | 易混点 |
|------|---------|------|--------|
| **Context Propagation** | 上下文传播 | 把 span context（trace_id + parent span_id）跨进程/网络传递的机制——分布式追踪的核心 | 无它则 span 无法跨进程组装成 trace |
| **W3C TraceContext** | W3C 链路上下文标准 | 标准传播格式：`traceparent`（`00-<trace_id>-<parent_span_id>-<flags>`）+ `tracestate`（厂商扩展）头 | mypi 子进程/HTTP 请求用它 |
| **traceparent** | 链路父头 | 具体请求头，如 `00-a0892f3577b34da6a3ce929d0e0e4736-f03067aa0ba902b7-01` | Claude Code 子进程用环境变量 TRACEPARENT（见 2.5） |
| **Baggage** | 行李 | 跨服务传播任意 key-value 的机制（如用户 ID） | 隐私风险——勿放凭证/PII |

### 2.4 语义约定与导出

| 术语 | 中文阐释 | 定义 | 易混点 |
|------|---------|------|--------|
| **Semantic Conventions** | 语义约定 | 属性 key 的标准命名体系（如 HTTP/DB/LLM 各自一组） | 用自己的随意命名 = 后端无法聚合 |
| **gen_ai.\*** | LLM 语义属性 | LLM 遥测标准属性：`gen_ai.operation.name` / `gen_ai.provider.name` / `gen_ai.request.model` 等 | eve/OpenHands 用它；mypi llm span 应对齐 |
| **Exporter** | 导出器 | SDK 中把 span/metrics/logs 发给消费者的组件（console/OTLP/文件） | — |
| **Collector** | 采集器 | 可选中间层：聚合/采样/清洗后转发到后端 | 单机 agent 场景可不部署 |
| **OTLP** | 开放遥测传输协议 | OpenTelemetry Protocol：官方传输协议，gRPC（4317）/ HTTP protobuf（4318） | 与 OTel 混用（见 2.5） |
| **OTLP Endpoint** | OTLP 端点 | 接收 OTLP 数据的地址（`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`） | — |

### 2.5 关键区分：OTel vs OTLP vs 控制面协议

| 概念 | 是什么 | 解决什么 | 对应 mypi 场景 |
|------|--------|---------|----------------|
| **OTel** | 可观测性标准（项目+规范） | 一套统一的数据模型/API/导出标准 | mypi trace 输出对齐 OTel 数据模型 |
| **OTLP** | OTel 的传输协议 | 把 trace/metrics/logs 按标准格式发给后端 | mypi 接 Jaeger/Laminar/Langfuse 时用 OTLP 导出 |
| **TRACEPARENT**（环境变量） | W3C trace context 的进程传递 | 子进程继承父 trace context，span 挂到同一 trace | mypi subagent 进程继承主 agent traceId |
| **ACP**（Agent-Client Protocol） | agent 与客户端的控制协议 | 让 agent 被外部客户端托管/管控（非观测） | mypi 想进 OpenHands agent-canvas 走 ACP |
| **agent-server REST/WS** | OpenHands 自家控制面协议 | OpenHands 前端 ↔ SDK 会话的 REST/WS | — |

> ⚠️ **OTLP 不是控制协议**：OTLP 只能"发观测数据给后端看"，不能"让人管控 agent"。管控（暂停/确认/发指令）是 ACP/agent-server 的事。mypi 接 OTel 生态 = 观测；接 OpenHands 控制面 = ACP。

---

## 3. 与 mypi 现状的术语映射

| OTel 术语 | mypi 现状对应 | 对齐动作（未来） |
|-----------|--------------|-----------------|
| Trace | `.mypi/traces/<traceId>.jsonl` 整文件 | 概念一致；格式对齐 OTLP |
| Span | jsonl 每行一个 span（`{traceId, spanId, parentSpanId, name, kind, ...}`） | 结构已同构；补 OTLP 导出字段 |
| trace_id | mypi traceId（= agentId 主键） | 已是"会话即 trace"（与 eve/Claude Code 一致） |
| parent_id | parentSpanId | 已有一致 |
| SpanKind | mypi kind（run/tool/llm/subagent/internal） | 与 OTel 的 CLIENT/INTERNAL 等语义不完全对齐（mypi 是结构角色，OTel 是网络角色）——不强行映射 |
| Span Event | 无 | 未来可用 span event 记录"决策点" |
| gen_ai.\* 属性 | llm span attrs（model/tokens 等） | 属性 key 对齐 `gen_ai.*` 标准 |
| TRACEPARENT 传播 | 无（单进程，无 subagent 并行） | 未来 subagent 场景：子进程继承 TRACEPARENT |

---

## 4. 写作/对话时的用词约定

1. **OTel**：指标准/项目。说"对齐 OTel 数据模型""OTel 生态"。
2. **OTLP**：指传输协议。说"OTLP 导出""OTLP endpoint"。**不要**说"OTLP 协议"（OTLP 本身就是 Protocol，冗余）；不要用"OTel 协议"指 OTLP。
3. **trace / span**：trace = 整条链路，span = 单个操作。说"trace 树""决策链路"用 trace；说"span 层级""父子 span""span 属性"用 span。
4. **span 与 event 的界限**：有含义的时间点（如"等待用户确认"）→ span event；无时间含义的元数据（如"模型名"）→ span attribute。
5. **观测 vs 管控**：OTLP/OTel 是观测（看）；ACP/agent-server 是管控（管）。不要用"接 OTLP"表达"接入 OpenHands 控制面"。

---

## 5. 参考

- OpenTelemetry Traces 概念：https://opentelemetry.io/docs/concepts/signals/traces/
- Context Propagation：https://opentelemetry.io/docs/concepts/context-propagation/
- OTel 总览/语义约定：https://opentelemetry.io/docs/specs/otel/overview/
- 协议接入实践：`research/2026-08-03-0820-otel-coding-agent-practices.md`
