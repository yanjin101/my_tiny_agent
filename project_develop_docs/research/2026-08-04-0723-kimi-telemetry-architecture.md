# kimi telemetry 架构分析：共享基础设施包的形态学（对 mypi 对接层的启示）

> 创建日期: 2026-08-04 07:23
> 场景: 用户提出 kimi-code `packages/telemetry` 与 mypi computer-use 对接层（OpenHands 壳封装）"很像这种设计"，要求分析该模块后决定对接层命名。本文回答：telemetry 是什么、它的设计模式、为什么"像"对接层、对命名与实现的启示。

## 一句话核心发现

telemetry 是 kimi code 的**共享遥测基础设施包**（`@moonshot-ai/kimi-telemetry`），它的价值不在"遥测"业务本身，而在**模块形态**：独立共享包 + 单例函数门面 + 上下文贯穿（deviceId/sessionId 随事件传播）+ 可插拔后端（sink/transport 接口）+ 组装工厂（bootstrap）+ 崩溃兜底——这套形态正是 mypi 对接层（壳的封装通道）需要的，但 telemetry 是**纯观察侧**（数据只出不进、永不阻断主流程），对接层是**管控侧**（命令进 + 事件出），不能照搬语义，只能借鉴形态。

## 1. 它是什么（大白话）

一句话：**kimi code 的"打点上报"模块**——程序在跑的时候往哪记了一笔、记了什么、怎么发出去，全在这个包里。

它回答四个问题：

| 问题 | 答案 |
|------|------|
| 谁负责记？ | `TelemetryClient`（核心对象，进程内单例）——调用方调用 `track(event, props)` |
| 记在哪个"身份"下？ | `deviceId` + `sessionId`（**上下文**，随每个事件自动带上） |
| 往哪发？ | `EventSink`（缓冲）→ `AsyncTransport`（HTTP POST 到 kimi 后端）；发失败**落盘 JSONL**，下次启动重放 |
| 什么时候组装？ | `initializeTelemetry({...})`（bootstrap）——一次性把 client/transport/sink/采集器串起来 |

模块文件分工：

| 文件 | 职责 |
|------|------|
| `client.ts`（297 行） | **核心**：TelemetryClient 单例 + 函数门面（track/setContext/withContext/flush/shutdown）+ 队列缓冲 + 可插拔 sink |
| `bootstrap.ts`（75 行） | 组装工厂：环境开关判断 → 建 transport/sink/采集器 → 挂到 client → 启动定时 flush + 磁盘重放 |
| `sink.ts`（127 行） | 缓冲器：定时（30s）/ 阈值（50 条）flush；给事件补"运行上下文"（app/version/platform/arch/node 版本…） |
| `transport.ts`（350 行） | 发送器：HTTP POST + 指数退避重试（1s/4s/16s）+ 超时（10s）+ abort；失败落盘 + 启动重放（7 天过期清理） |
| `crash.ts`（99 行） | 崩溃兜底：uncaughtException + unhandledRejection 双钩子，崩溃也打一条点 + 同步落盘 |
| `systemMetrics.ts`（110 行） | 系统指标采集：CPU/内存/loadavg，5 分钟间隔 + 1.5s 预热采样 |
| `remote.ts`（42 行） | git remote URL 规范化（工具函数，与遥测主链路无关） |
| `types.ts`（38 行） | 事件/上下文/transport 的类型契约；属性白名单（只收 primitive） |

## 2. 架构分层与数据流

```mermaid
graph LR
    subgraph "调用方（agent 主循环 / TUI / 各包）"
        CALLER[track / setContext / withContext]
    end
    subgraph "telemetry 包"
        CLIENT[TelemetryClient<br/>单例 + 队列缓冲 + ScopedClient]
        SINK[EventSink<br/>缓冲 + 定时/阈值 flush + 上下文补全]
        TRANSPORT[AsyncTransport<br/>HTTP + 重试 + 落盘兜底]
        DISK[(磁盘 JSONL<br/>failed_*.jsonl)]
    end
    subgraph "外部"
        BACKEND[kimi telemetry 后端<br/>telemetry-logs.kimi.com]
    end

    CALLER -->|track| CLIENT
    CLIENT -->|attachSink 后直投| SINK
    CLIENT -->|sink 未挂时入队| CLIENT
    SINK -->|flush| TRANSPORT
    TRANSPORT -->|HTTP POST| BACKEND
    TRANSPORT -->|发送失败| DISK
    TRANSPORT -->|启动重放 retryDiskEvents| DISK
```

事件从 `track` 到落地的完整链路：

```mermaid
sequenceDiagram
    participant C as 调用方
    participant CL as TelemetryClient
    participant S as EventSink
    participant T as AsyncTransport
    participant B as 后端 / 磁盘

    C->>CL: track(event, props)
    alt sink 已挂
        CL->>S: accept(record)（补 device/session 身份）
    else sink 未挂（初始化前）
        CL->>CL: 入队（上限 1000，超限丢最旧）
    end
    S->>S: 补运行上下文（app/version/platform…）
    S->>T: flush（30s 定时 / 50 条阈值触发）
    alt 发送成功
        T->>B: HTTP POST
    else 失败（5xx/429/网络错）
        T->>T: 指数退避重试（1s/4s/16s）
        T->>T: 仍失败 → saveToDisk（JSONL）
    end
    Note over T: 下次启动 retryDiskEvents 重放（7 天过期清理）
```

## 3. 五个关键设计模式

### 3.1 单例 + 函数门面（调用方无感）

`TelemetryClient` 是模块级单例（`defaultClient`），对外只暴露**纯函数**（`track/setContext/withContext/flushSync/shutdown`）。调用方**不需要持有 client 实例**，import 后直接 `track("xxx")`。换实现（单例还是 new）不影响调用方。

### 3.2 上下文贯穿 + 作用域继承（最像对接层的一点）

`deviceId` + `sessionId` 是**身份上下文**，每个事件自动带上。两个操作：

- `setContext({sessionId})`：全局设置（比如会话开始/切换时）
- `withContext({sessionId})`：返回一个 **ScopedTelemetryClient**（子代理）——它在父 client 基础上合并/覆盖上下文，`track` 时自动带上**自己作用域的身份**

```ts
const scoped = withContext({ sessionId: 'abc' });  // 子作用域
scoped.track('tool_call', {...});                  // 这条事件 session_id='abc'
track('heartbeat', {...});                         // 这条事件 session_id 用全局值
```

这就是 OTel `span context` 的简化版：**身份随调用链传播，子作用域继承父身份、可覆盖**。kimi 把"这个事件属于哪个设备/哪个会话"做成了基础设施能力，调用方不用自己传。

### 3.3 可插拔后端（sink/transport 接口）

client 只依赖 `EventSink` 接口，sink 只依赖 `TelemetryTransport` 接口（send/saveToDisk/retryDiskEvents）。**换后端（HTTP→本地、kimi→自建）不碰 client**。`attachSink` 换 sink 时会先 flush 旧 sink 再切——平滑替换。

### 3.4 缓冲 + 异步 flush + 落盘兜底（永不阻断主流程）

事件先进缓冲，定时/阈值触发异步 flush；HTTP 失败**落盘 JSONL**（`failed_*.jsonl`），下次启动重放；同步 `flushSync` 只用于崩溃/关闭时刻。代码注释明写："Telemetry must never make shutdown fail"——**观察侧永远零阻断**。

### 3.5 组装工厂 + 优雅关闭 + 崩溃兜底

`initializeTelemetry({...})` 一次性完成"环境开关（`KIMI_DISABLE_TELEMETRY`）→ 建 transport/sink/采集器 → 挂到 client → 启动 flush + 重放"——**依赖注入 + 生命周期集中在入口**。关闭走 `shutdown({timeoutMs})`（带 abort 超时）；崩溃走 `installCrashHandlers()`（双钩子 + flushSync），崩溃也留痕、且**绝不 mask 原始异常**。

## 4. 为什么"很像 mypi 对接层"（映射分析）

用户看到 telemetry 觉得"很像对接层设计"——像的是**模块形态**，不是业务。逐条映射：

| telemetry | openhands-client（mypi 侧对接层，命名 2026-08-04 定稿） | 相似点 |
|---|---|---|
| 独立共享包（`@moonshot-ai/kimi-telemetry`） | `src/` 新模块（壳的封装） | 都是"被多个调用方复用的独立基础设施" |
| 单例 client + 函数门面 | 大脑/manager agent 调用的控制面 API | 调用方无感使用，不持有实例 |
| `deviceId`/`sessionId` 上下文贯穿 | `agentId`/`sessionId`/`traceId` 贯穿壳事件与命令 | **身份随链路传播**，子作用域继承覆盖 |
| `withContext` 作用域代理 | manager agent 会话 → 壳会话 → 工具调用的身份链 | 同一套"作用域传播"机制 |
| 可插拔 sink/transport | 阶段 1 OpenHands、阶段 2 mypi 内迁 | 换后端不换接口，平滑切换 |
| `initializeTelemetry` 组装工厂 | `initializeXxx({...})` 初始化对接层 | 生命周期集中在入口 |
| 崩溃兜底（crash.ts） | ACP 进程崩溃 → `ERROR` 状态 + 事件留痕 | 异常也留痕 |
| `KIMI_DISABLE_TELEMETRY` 环境开关 | 对接层可禁用/降级 | 用户可控 |

**核心相似**：telemetry 证明 kimi 把"一个横切基础设施"做成**包 + 门面 + 上下文传播 + 可插拔后端**的成熟做法——对接层可以完全采用这套形态。

## 5. 关键差异：观察侧 vs 管控侧（不能照搬的）

**这是最重要的边界**：

| 维度 | telemetry | mypi 对接层 |
|------|-----------|-------------|
| 方向 | **纯出**：事件只往外发 | **双向**：命令进（run/resume/cancel）+ 事件出（upgrade/tool_call） |
| 阻断性 | 永不阻断（缓冲 + 异步 + 落盘兜底） | **必须阻断语义**：`request_permission` 审批、状态机转换是管控，等确认 |
| 一致性 | 丢事件可接受（上限 1000 丢最旧） | **状态必须准**：`engine.state` 是唯一事实源，不能丢 |
| 对端 | 一个 HTTP 端点 | OpenHands 壳 + kimi ACP 两套协议 |

所以对接层**借鉴形态、不照搬语义**：单例门面/上下文传播/可插拔后端/bootstrap 组装可以学；"缓冲丢旧 + 永不阻断"不能学（管控通道丢一条命令/状态 = 状态机错乱）。

## 6. 对对接层命名的启示

telemetry 包内部核心对象叫 **client**（`TelemetryClient`），包名 `kimi-telemetry`——命名风格是**"包名 = 领域 + client"**。若对接层沿用此思路：`agent-client` / `session-client`。但注意冲突：

- `agent-client` ❌ 与 kimi ACP client（OpenHands `ACPAgent` 就是 ACP client）混淆
- `acp-client` ❌ 只覆盖 ACP，漏了 OpenHands 接口封装
- 形态学命名（gateway/bridge）✅ 强调"通道/门户"，不与任何 client 撞名

**结论**：telemetry 的启示在形态不在命名——对接层按"client 门面 + 可插拔后端"设计，名字用强调通道语义的词（gateway/bridge）更安全。

## 7. 能借鉴 / 不能照搬

**能借鉴**：
1. 单例 + 函数门面——调用方无感，控制面 API 稳定
2. 上下文贯穿 + `withContext` 作用域代理——manager agent → 壳会话 → 工具调用的身份链
3. 可插拔后端——阶段 1 OpenHands / 阶段 2 内迁，接口不变
4. bootstrap 组装工厂 + 优雅关闭——生命周期集中
5. 崩溃兜底（进程级异常也留痕）——对应 ACP 崩溃 → ERROR 的兜底语义
6. 环境开关——可禁用/降级

**不能照搬**：
1. "缓冲丢旧 + 永不阻断"——管控通道丢状态 = 状态机错乱
2. 纯观察侧单向数据流——对接层必须双向（命令 + 事件）
3. 扁平化事件/primitive 白名单——壳事件载荷是结构化 JSON（tool_call raw_input/output），不能砍成 primitive

## 来源

- GitHub: https://github.com/MoonshotAI/kimi-code/tree/main/packages/telemetry（本地源码 `D:/learn/agent/kimi-code/packages/telemetry/src/`，共 1180 行 + 2 个测试文件）
- 源码证据：`client.ts`（单例/ScopedTelemetryClient/attachSink）、`bootstrap.ts`（initializeTelemetry 组装）、`sink.ts`（缓冲阈值 50/间隔 30s）、`transport.ts`（重试退避/落盘/7 天过期）、`crash.ts`（双钩子去重）
