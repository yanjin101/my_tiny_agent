# kimi code 记忆系统研究——信息层级视角

> 创建日期: 2026-08-01 22:20
> 场景: mypi 记忆架构 Roadmap 定位——用信息层级话语体系重读 kimi code 源码（D:/learn/agent/kimi-code），理解它为什么把记忆分成"高抽象层注入 LLM + 低抽象层给人查"两层，为 mypi 记忆架构（engram/state/窗口已实现）校准方向。本次修订：以 **v1（agent-core，生产默认引擎）** 为主要证据——v2（agent-core-v2）是实验栈（工具集比 v1 少、compaction 缺失），其"没有记忆工具"不能单独作为设计结论，需 v1 完整证据

> 来源: kimi code 源码静态分析（D:/learn/agent/kimi-code）——packages/agent-core v0.15.7（生产默认引擎：context/records/compaction/message/services/tools/session）、packages/agent-core-v2 v0.3.0（实验栈：wireService/contextOps/compactionHandoff/fullCompactionService/contextInjectorService/llmRequesterService/loopService/appendLogStore/agentLifecycleService/tools）、packages/kap-server（search/searchService、routes/search、transcript）、packages/minidb（text-index）、packages/transcript（foldFacts/groupTurns/contextTranscript）
> 调研日期: 2026-08-01

---

## 1. 用信息层级话语读 kimi：一句话全景

kimi code 的记忆系统可以读成一句话：**LLM 只接触"高抽象层"的少量信息（压缩摘要 + 状态 + 最近的用户消息头尾），"低抽象层"的完整历史（wire 全量日志）永远不直接进模型上下文——它的消费者是人和 UI**。

这个分层的判据，就是我们定的**信息层级**：模型完成任务需要的是"工作集"（当前任务是什么、最近在聊什么、做过什么重要的事），不是"全部发生过的事"。把这条话语体系当透镜看 kimi 源码，处处是印证；反之则处处是谜。

```
kimi 记忆分层（信息层级视角）
├── 高抽象层（进 LLM）：compaction 摘要 + 用户消息 head/tail（v1/v2 同构）
│   └── v1 补充：importContext（用户/宿主手动导入先前上下文）
├── 低抽象层（不进 LLM）：wire 全量日志（append-only 永删）
│   ├── → transcript 重建（人看：TUI / REST）
│   └── → GlobalSearch FTS（人查：POST /search，构建于 v2 生态）
```

下面按这个层级逐层读懂它的设计。

## 2. 高抽象层：LLM 实际看到什么

### 2.1 会话内上下文 = 全量消息窗口 + token 预算（v1）

v1 的 `ContextMemory`（`src/agent/context/index.ts:52`，注释自证 "the live context"）持有当前会话完整消息数组 `_history`（:55），`project()`（:452）在每次请求时把整个窗口投影为发给模型的 `Message[]`。**上下文 = 完整窗口，无"检索片段"概念**——超出窗口的内容靠压缩（2.2）消化，不是靠检索。

### 2.2 超窗处理 = FullCompaction（LLM 摘要，无检索）——v1/v2 同构

**v1**（`src/agent/compaction/`）：
- 触发阈值 85% 上下文窗口（`strategy.ts:25-31`）
- 压缩后形态（`handoff.ts:9-18`）：**保留的用户消息（head 2000 tokens 最早 + tail 其余预算，合计 20k tokens，:21-28）+ 单条 user-role 摘要**，elision 标记告知模型被省略内容；assistant/工具消息全部丢弃
- 摘要由 LLM 生成（`full.ts` summarizer 请求，`compaction-instruction.md` 模板）
- MicroCompaction（截断大工具结果）**已禁用**（`micro.ts:50-53` "Micro compaction is disabled… detection is intentionally a no-op"）

**v2**（`compactionHandoff.ts:50-99`）形状一致：
```
[oldest user head (≤2000 tokens)] + [elision 标记] + [最近用户消息 tail (≤20000 tokens)] + [compaction_summary 摘要消息]
```
- 常量 `COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000`、`COMPACT_USER_MESSAGE_HEAD_TOKENS = 2_000`（:12-13）
- elision 标记（:124-130）：`<system-reminder> Some of this conversation's user messages were omitted here during compaction: ... roughly N tokens in between were dropped. The omitted content is covered by the compaction summary at the end of the conversation.`
- 摘要生成：专门一轮 LLM 调用（`fullCompactionService.ts:633`，`compaction-instruction.md` 指令 → `collectSummary` :803-820），后处理追加待办列表（`postProcessSummary` :766-772），落成 wire 记录（:717-723）

**用信息层级话语读这个形状**：tail = "最近工作会话"（中抽象，mypi 的窗口）；summary = "做过的重要的事"（高抽象，mypi 的 engram）；head = "最初的起点"（例外保留——防止压缩摘要失真，给模型一个原始锚点）。三条都是"高抽象层少量信息"，**中间被省略的部分（低抽象层细节）用 elision 标记明说"这些被摘要覆盖了"**——模型被告知省略是刻意的，不是丢了。

**摘要的生产方式值得注意**：不是"检索出来的"，是**模型对低抽象层历史的主动概括**——这正是"高抽象层信息"的正确生产方式：由模型把海量细节凝合成少量概况。这与 mypi 的 engram（dream 凝合机制生成概况）是同一个思想：**高抽象层不是低抽象层的投影，而是低抽象层的提炼**。

### 2.3 跨会话注入 = 用户手动 importContext，core 不自行检索（v1 独有，重要）

v1 的 `importContext`（`src/agent/context/index.ts:187-245`）：把任意文本包成 `<system>…IMPORT_CONTEXT_GUIDANCE…</system>` + `<imported_context source="…">` 追加进历史。入口是 RPC `core.rpc.importContext`（`session/rpc.ts:228`、`rpc/core-api.ts:489`），载荷注释明确 "Raw text supplied by the host. Core does not perform file I/O"（`rpc/core-api.ts:262-266`）。

**这是 v1 里唯一与"先前会话内容进 LLM"相关的机制，且它的形态是"人/宿主手动提供文本"，不是引擎自动检索**——`IMPORT_CONTEXT_GUIDANCE = 'This is a prior conversation history that may be relevant to the current session…'`（`context/index.ts:39-41`）。CLI/TUI 源码里也 grep 不到调用方（无内置命令触发），纯 API 面。

> **用信息层级话语读**：跨会话的"低抽象层历史"要进入 LLM，kimi 的选择是**由人判断相关性并手动注入**——引擎不做自动召回。这与 mypi"不做 agent 记忆召回、低抽象层给人查"的边界一致，且多了一层印证：即便要注入先前上下文，kimi 也把决定权交给**人**，而不是模型按需检索。

## 3. 上下文控制机制：不是"动态加载 wire"，是"状态流 + 四步闭环"

> 回答"kimi 怎么控制 LLM 上下文、怎么从 wire 加载内容"：**kimi 不存在"按需从 wire 拉取内容"的机制**。wire 是 append-only 的完整状态流，resume 时一次性顺序重放全部记录重建 `ContextMemory` 状态；之后每次 LLM 请求由 `project()` 从内存 history 纯投影出模型消息。真正的"动态"在四个环节：**构建（追加）→ 投影（形状修复）→ 裁剪（压缩-摘要-替换）→ 注入（运行时塞内容）**。

### 3.1 构建：消息怎么进上下文

`ContextMemory`（`context/index.ts:52`）持有会话完整消息数组 `_history`，两个追加入口：

| 入口 | 位置 | 说明 |
|------|------|------|
| `appendUserMessage(content, origin)` | `context/index.ts:70-95` | 用户真实输入；图片压缩成 caption system-reminder（:81-88）后 `appendMessage` |
| `appendLoopEvent(event)` | `context/index.ts:651-762` | 处理 5 种 `LoopRecordedEvent`：`step.begin`（建 assistant 空消息）、`step.end`（结算 token）、`content.part`（塞内容）、`tool.call`（挂 toolCalls）、`tool.result`（建 tool 消息） |
| `appendMessage(message)` | `context/index.ts:764-774` | 通用入口；有未闭合 tool 交换时进 `deferredMessages`（:769-772），闭合后 flush（:776-782） |
| `injectAndNotify(content)` | `context/index.ts:115-120` | 直接 `turn.steer()` 启动一轮（重放/转写时进模型上下文） |

调用方：`turn/index.ts:359`（steer 缓冲 flush）、:599（turn 起点 appendUserMessage）、:795（UserPromptSubmit hook 产物）、:952（Stop hook 续跑原因）；loop 事件源 `loop/turn-step.ts:157-162`（step.begin）、`loop/tool-call.ts:171-172/:213-226`（tool.call/result）。

### 3.2 投影：project() 纯形状修复，不做 token 裁剪

`project()`（`context/index.ts:452-473` → `context/projector.ts:111-127`）在每次请求前把 `_history` 投影成发给模型的 `Message[]`：合并相邻 user 消息 → 修复 tool 交换邻接（tool_result 拉回 tool_use 旁）→ 丢孤儿 tool_result → 丢开头非 user 消息。**只修形状，不裁 token**——裁剪在 compaction 与 tool 结果预算（§3.4）。

三种投影：`messages`（默认）、`strictMessages`（400 重发）、`mediaDegraded/StrippedMessages`（413 媒体降级，`context/index.ts:563-592`）。

### 3.3 token 计数：无 tokenizer，字符启发式估算 + 真实 usage 覆盖

`utils/tokens.ts:27-38`：`estimateTokens = ceil(asciiCount/4) + nonAsciiCount`——注释明说 "without paying for a tokenizer"，是瞬态值。每步 `step.end` 事件携带 provider 真实 usage，覆盖 `_tokenCount`（`context/index.ts:688-706`），尾部未覆盖部分补估算。

### 3.4 裁剪：85% 阈值触发压缩-摘要-替换

- **触发**：每步 `beforeStep` 检查（`turn/index.ts:864-883` → `full.ts:270-275`）——`shouldCompact`（`strategy.ts:51-57`）：`usedSize >= maxSize×0.85 || usedSize + 50_000 >= maxSize`（:67-70，50k 保留输出预算）；`maxSize` = `min(配置, 观测)`（`full.ts:126-135`），配置来自 provider/model 目录 `max_input_tokens`（`agent/config/index.ts:265-266`）
- **溢出恢复**：`APIContextOverflowError`/413 → `handleOverflowError`（`full.ts:254-268`）→ 强制压缩重试，`maxOverflowCompactionAttempts=3`（`strategy.ts:30`）
- **预算分配**：`handoff.ts:21-28`——保留的用户消息总预算 20k tokens，head 分 2k（最早，保头截断 `truncateTextToTokens` :118-137），tail 分剩余（保尾截断 :144-170），中间省略段插 elision 标记（`context/index.ts:341-347`，origin `injection/compaction_elision`）；assistant/tool 消息全部丢弃；只有 `user` origin 与 user-slash 触发的 skill/plugin 消息保留（:61-87）
- **摘要生成**：专门一轮 LLM 调用（`full.ts:400-669`）——`stripDynamicToolContext(history)`（:453）→ `project(..., {synthesizeMissing:true})`（:464-467）→ 追加 `compaction-instruction.md` 指令（:468）→ `agent.generate`（:481-488，budget 封顶 min(maxContext, 128k)）→ 摘要后处理追加待办（:390-398）；溢出时按 0.7/0.5/0.35 收缩输入（:536-549）
- **替换语义**：`applyCompaction`（`context/index.ts:314-430`）——`_history = [...keptMessages, summaryMessage]`（:415-417），summaryMessage 是 `origin: {kind:'compaction_summary'}` 的 user 消息（:391-396）；`_tokenCount = tokensAfter`（:423）；清 openSteps/pendingToolResultIds/deferred（:418-422）；压缩完成后 `refreshSystemPrompt()` + `injection.injectAfterCompaction()`（`full.ts:345-349`）→ `turn.onCompactionFinished()` 重放压缩期间缓冲的输入（:376-381）

### 3.5 注入：运行时动态塞内容（真正的"动态"）

v1 的 `injection/`（InjectionManager + DynamicInjector）：每步 `beforeStep` 后 `injection.inject()`（`turn/index.ts:875` → `injection/manager.ts:38-42`）注入 4 个 system-reminder——plugin-session-start / **todo-list 提醒**（每 10 轮）/ plan-mode / permission-mode；turn 起点注入 goal 上下文（`turn/index.ts:817`）+ loadable-tools diff（:821）；压缩后重新注入（`manager.ts:62-85`）。注入以 `appendSystemReminder` 追加 user 角色消息（`injector.ts:25-34`）。**v2 的 contextInjector 是同一模式的 v2 化**（contextInjectorService 头部注释：onWillBeginStep 注入 + eventBus 跟踪位置 + wire 恢复后 reconcile）。

### 3.6 恢复：wire 一次性全量重放重建状态（不是按需加载）

`agent/resume()`（`agent/index.ts:533-548`）→ `records.replay()`（`records/index.ts:255-317`）：
- 重放到 ContextMemory 的记录：`context.append_message`/`append_loop_event`/`update_token_count`/`clear`/`apply_compaction`/`undo`（:87-113）——**恢复只重建内存状态，不发 LLM 请求、不执行工具、不发外部副作用**（`records/index.ts:22-31` 契约）
- `apply_compaction` 重放时重新折叠：新旧算法向后兼容（`context/index.ts:331-340`、:411-417）
- 重放完成后 `context.finishResume()`（:599-610 补合成中断 tool 结果）+ blob 大内容 rehydrate（`records/index.ts:302-306`）

### 3.7 上下文控制机制总览表

| 机制 | 阶段 | 触发时机 | 证据位置 |
|------|------|---------|---------|
| `appendMessage`/`appendLoopEvent` 追加 | 构建 | turn 起点、每步流式回调、hook/steer/后台通知 | `context/index.ts:70-105, 651-774`；`turn/index.ts:599, 1081-1092` |
| `project()` 形状修复（非 token 裁剪） | 构建 | 每次请求 buildMessages | `context/index.ts:546-554`；`projector.ts:111-127` |
| token 估算（字符启发式）→ 真实 usage 覆盖 | 监控 | importContext/压缩预算/每步 step.end | `utils/tokens.ts:27-38, 58-80`；`context/index.ts:688-706` |
| 85% 触发 + 50k 保留预算 | 裁剪 | 每步 beforeStep | `strategy.ts:25-31, 51-70`；`full.ts:270-275` |
| 溢出强制压缩恢复 | 裁剪 | provider 溢出/413 | `full.ts:254-268`；`turn/index.ts:1027-1043` |
| head 2k + tail 剩余 20k + elision | 裁剪 | applyCompaction 时 | `handoff.ts:21-28, 257-326, 333-339` |
| 摘要生成（独立 LLM 调用） | 裁剪 | compactionRound | `full.ts:400-669`；`compaction-instruction.md` |
| `applyCompaction` 替换语义 | 裁剪 | 摘要完成后 | `context/index.ts:314-430` |
| 运行时 system-reminder 注入（todo/plan/permission/goal） | 注入 | 每步 beforeStep 后、turn 起点 | `turn/index.ts:817, 875`；`injection/manager.ts:28-42` |
| 压缩后 reinject | 注入 | 压缩完成后 | `full.ts:345-349`；`injection/manager.ts:62-85` |
| `importContext` 手动注入 | 注入 | 用户/SDK 显式调用 | `context/index.ts:187-245` |
| wire 顺序重放重建状态 | 恢复 | resume 时一次全量 | `records/index.ts:255-317, 32-150` |

> **用信息层级话语读**：上下文控制 = "**高抽象层（当前工作集）的持续精炼**"——构建/投影保证工作集完整，裁剪把工作集压回高抽象形态（摘要+头尾），注入保证工作集里的"状态提醒"始终在场。wire 全程不参与 LLM 请求，只在恢复时一次性重放。**mypi 的 events 表同理**：它是重建/查询源，不是注入源；恢复注入的是 engram/state/窗口，每次 run 从这些高抽象源构建上下文，events 全量只服务人查。

### 3.8 数据流图解（消息从诞生到消亡）

> 载体：**Message（消息）**，形态在流转中不断变化——`UserMessage`（用户输入，图片转 caption）→ `AssistantMessage`（流式拼装 content.part）→ `ToolCall/Result`（>50k 落盘+2k 预览）→ `SystemReminder`（注入提醒）→ `CompactionSummary`（折叠后摘要，**替换** `_history`）→ `WireRecord`（每事件落盘一行）。

**图 1：运行时上下文闭环（一次 LLM 请求的数据流）**

```mermaid
sequenceDiagram
    participant User as 用户输入<br/>turn/index.ts:599
    participant CM as ContextMemory<br/>context/index.ts:52
    participant PJ as project()<br/>projector.ts:111
    participant LLM as LLM 请求<br/>kosong-llm.ts:89
    participant EV as loop 事件<br/>turn-step.ts:157
    participant Wire as wire.jsonl<br/>records/persistence.ts

    User->>CM: appendUserMessage(content)
    CM->>CM: pushHistory(_history 追加)
    loop 每步 step
        CM->>PJ: buildMessages(history)
        PJ->>PJ: 修形状：合并user/修复tool邻接/丢孤儿结果
        PJ->>LLM: Message[]
        LLM-->>EV: 流式回调 content.part / tool.call
        EV->>CM: appendLoopEvent(内容回填)
        LLM-->>EV: tool.result
        EV->>CM: appendLoopEvent(工具结果回填)
        EV->>Wire: appendRecord(每条事件落盘)
    end
    Note over CM,Wire: beforeStep 检查 token：<br/>usedSize >= 85% maxSize ?<br/>→ 进入压缩流程（图 2）
```

**图 2：压缩流程（高抽象层如何产生）**

```mermaid
sequenceDiagram
    participant ST as beforeStep<br/>full.ts:270
    participant SM as 压缩策略<br/>strategy.ts:51
    participant FC as compactionRound<br/>full.ts:400
    participant CM as ContextMemory<br/>context/index.ts:314
    participant Wire as wire.jsonl

    ST->>SM: usedSize >= maxSize×0.85?
    SM-->>ST: 是（或溢出 413）
    ST->>FC: beginAutoCompaction
    FC->>FC: 专门一轮 LLM 调用生成摘要<br/>(compaction-instruction.md)
    FC->>CM: applyCompaction(kept head+tail+summary)
    CM->>CM: _history = [...kept, summaryMessage]  ← 替换语义
    CM->>Wire: 写 apply_compaction 记录
    CM->>CM: refreshSystemPrompt + 重新注入提醒
    Note over CM: LLM 下次请求看到折叠后数组<br/>（head 2k + elision + tail 18k + summary）
```

**图 3：resume 恢复（wire → 状态重建，不是"加载 wire 进 LLM"）**

```mermaid
sequenceDiagram
    participant Res as agent/resume()<br/>agent/index.ts:533
    participant RP as records.replay()<br/>records/index.ts:255
    participant Wire as wire.jsonl
    participant CM as ContextMemory
    participant LLM as LLM 请求

    Res->>RP: replay()
    loop 逐条重放全部记录
        RP->>Wire: 顺序读取
        Wire-->>RP: append_message / append_loop_event<br/>/ apply_compaction / update_token_count
        RP->>CM: 重建内存状态（含重新折叠）
    end
    Note over CM: 恢复后 = 折叠形状<br/>(kept 用户消息 + elision + summary)
    LLM->>CM: 每次请求 context.messages → project()
    Note over LLM,CM: wire 不再被读取——<br/>后续请求全部从内存投影
```

**ContextMemory 形态跃迁（状态机）**

| 触发事件 | 原状态 | 目标状态 | 副作用 |
|---------|--------|---------|--------|
| 消息追加 | 任意 | `全量窗口` | 写 wire 记录 |
| token ≥ 85% maxSize | 全量窗口 | `压缩中`（阻塞新请求） | 发起摘要 LLM 调用 |
| 摘要完成 | 压缩中 | `折叠`（head+elision+tail+summary） | 写 apply_compaction；重新注入提醒 |
| resume 重放 | 空 | `折叠`（重放 + 重折叠） | 补合成中断 tool 结果 |
| 溢出 413 | 全量窗口 | `压缩中` | 强制压缩（最多 3 次） |

> **一句话总结（对比 mypi）**：
> ```
> kimi:  消息 → 内存 _history → project() 投影 → LLM ← 旁路写 wire
>                                         ↑
>                               85% 触发 → 摘要替换（高抽象层）
> mypi:  消息 → events 表（全量） → 窗口/engram/state 注入 → LLM ← 旁路写 wire
>                                         ↑
>                               用户侧搜索（低抽象层，人查）
> ```
> 两者同构：**低抽象层全量只存不注入，高抽象层（摘要/窗口/状态）才是 LLM 输入**；差异只在 kimi 用"折叠替换"、mypi 用"分层注入"来维持高抽象层。

## 4. 低抽象层：完整历史给谁用

### 4.0 低抽象层消费全景（图 4）

```mermaid
graph LR
    W[wire.jsonl<br/>append-only 永删] -->|同一份日志| T[transcript 重建<br/>contextTranscript.ts:205<br/>人看：TUI/REST]
    W -->|字节偏移增量| S[GlobalSearch 索引<br/>searchService.ts<br/>人查：POST /search]
    W -->|一次性重放| R[恢复重建状态<br/>§3.6 图 3]
    T --> H[人]
    S --> H2[人]
    style H fill:#f9f,stroke:#333
    style H2 fill:#f9f,stroke:#333
```

### 4.1 wire 全量日志：append-only 永删（v1 records + v2 appendLogStore 同构）

- **v1**：`src/agent/records/`——"Agent records are the ordered event log used to rebuild agent state on resume"（`records/types.ts:22`）。每会话一个 `wire.jsonl`，所有 `context.append_message` / `context.append_loop_event` 都写这里（`records/types.ts:102-107`），resume 时 `replay()` 逐条重放重建内存态（`records/index.ts:255-317`）。`session_index.jsonl` 仅存 sessionId→目录映射（`session/store/session-index.ts:7-11`），**不含可检索内容**
- **v2**：`appendLogStore.ts:243-258` `drain` 只 append；`rewrite`（:100-119）仅用于协议迁移/修复原子重写（`wireService.ts:195-197`）——**无 TTL/归档/截断**。大内容脱水为 `blobref:` 存 `blobs/`（`contextOps.ts:30-38`），恢复时 rehydrate（`wireService.ts:315-325`）

**用信息层级话语读**：低抽象层历史**必须完整且永不删**——因为它是唯一的事实源，高抽象层（摘要）和视图层（transcript）都从它派生。删了它，就再也无法重建任何层级。

### 4.2 低抽象层消费①：UI transcript 重建（人看）

`messageService.ts:1-20` 头注释是直接证据：

> "History source: the agent's `wire.jsonl` record log, NOT the live `getContext().history`. The live history is the model's CURRENT context — after a compaction it collapses into `[compaction_summary, ...tail]`... The wire log keeps every record, so `readWireTranscript` rebuilds the full transcript (the same view the TUI shows after resume)."

配套机制：`contextTranscript.ts:205-218`（UI 重放 `apply_compaction` 时只**插入**一条 summary 消息、保留全量历史）、`foldFacts.ts:1-30`（cold-path 事实折叠：把非 context 记录里的 tasks/interactions/todos/goal/plan/swarm 实体补进 turn 树，供 UI 展示）、`groupTurns.ts`（turn 树重建）。

### 4.3 低抽象层消费②：UI 侧全文搜索（人查）

`packages/kap-server/src/search/searchService.ts`（GlobalSearchService，跨会话 FTS，头部自证 "temporary feature, lives in kap-server until it graduates into agent-core-v2"——**构建在 agent-core-v2 生态上**，`searchService.ts:49` `import … from '@moonshot-ai/agent-core-v2'`）：
- 索引文档：wire 中 user 真实输入 + assistant 文本 + 会话标题（`wireExtract.ts:6-10`：非用户 origin 过滤、thinking/tool 结果不索引）
- 消费方：REST `POST /search`（`routes/search.ts:86-125`），返回 `GlobalSearchHit`（~80 字符 snippet + turn/stepId 定位）——**给人/UI 用，不在 LLM 工具集里**
- 增量水位线：`FileMetaDoc.offset` = wire 字节偏移（:143, 855, 960-961），`syncWireFile` 只读新增字节段（:892-908）
- literal 保证：ngram 候选 + 全文档确认两阶段（:1210-1220）——"Zero false positives is the hard guarantee of literal mode"
- 双路由：live 会话走内存 transcript 扫描，否则走 minidb 索引（:974-982）

底层索引 `packages/minidb/src/text-index.ts`：拉丁词 + CJK 单字/双字分词（:35-51），TF-IDF 打分（:317-359），纯关键词非语义/向量。

## 5. 层级分界处的设计洞察

### 洞察一：同一条 compaction 记录，LLM 侧和 UI 侧语义刻意分叉

`context.apply_compaction` 是标准 wire op（v2 `contextOps.ts:194-200`），字段带 `summary/contextSummary/compactedCount/tokensBefore/tokensAfter/keptUserMessageCount/keptHeadUserMessageCount/droppedCount`（:162-190）。消费时两侧不同：

- LLM 侧（`context.get()`）：**替换**——折叠后的数组直接是模型输入
- UI 侧（`contextTranscript.ts:205-218`）：**插入**——只加一条 summary 消息，全量历史保留

同一个事件、两种读法，正是"同一份低抽象层日志同时支撑高抽象层（LLM）与低抽象层视图（人）"的落地形态。mypi 的 events 表也应如此：注入侧（窗口/engram）和查询侧（用户搜索）读同一个表，语义不同但不冲突。

### 洞察二：压缩是"恢复时重新折叠"，不是"持久化快照"

`apply_compaction` 记录携带统计字段，恢复时基于**重放后的完整历史重新计算形状**（`buildContextCompactionShape`），不是恢复压缩当时的快照。含义：**低抽象层（全量）永远是权威，高抽象层（折叠）永远可重建**。mypi 的 events_fts 设计（可从 events 全量 rebuild）正是同一原则。

### 洞察三：两代引擎（v1 生产 + v2 实验）的 LLM 侧都没有记忆检索——这是完整证据

**v1（agent-core v0.15.7，生产默认引擎）工具集 27 个**（`src/tools/builtin/index.ts:1-27`）：
`task-list, task-output, task-stop, cron-create, cron-delete, cron-list, agent, agent-swarm, ask-user, skill-tool, edit, glob, grep, read, read-media, write, create-goal, get-goal, set-goal-budget, update-goal, enter-plan-mode, exit-plan-mode, select-tools, bash, todo-list, fetch-url, web-search`

**v2（agent-core-v2 v0.3.0，实验栈，KIMI_CODE_EXPERIMENTAL_FLAG 才启用）工具集 22 个**：`agent, agent-swarm, ask-user-question, cron, edit, fetch-url, goal, os, plan, read-media-file, select-tools, skill, task, todo-list, web-search` + 若干

**两代都没有 memory/recall/retrieve/memorize 类工具**；仅有的两个 "search" 是 `WebSearch`（互联网，`web-search.ts:1` "host-injected web search"）和 `Grep`（代码库文件内容搜索）——**都不是本地历史检索**。

佐证链（v1）：
- 无 `src/memory/` 目录；全 src grep `memory|recall|retrieve` 仅命中 `ContextMemory`（会话内历史窗口，非持久记忆）、`InMemoryAgentRecordPersistence`（子代理内存态事件日志）
- 无 FTS/全文检索/向量实现；`minidb` 引用在 v1 里零命中（minidb 消费方是 agent-core-v2 与 kap-server）
- 跨会话唯一注入是 `importContext`（用户/宿主手动，core 不自行检索，见 §2.3）

**v1 vs v2 的关系（修正此前表述）**：v2 不是"半成品所以没有"的证据死角——v1（成熟生产引擎）同样没有，两代独立实现（v1 ContextMemory / v2 contextMemoryService，同构）都未做记忆召回。kimi code 从 v1 到 v2 **从未实现过** agent 记忆召回（RAG/记忆检索注入），其记忆连续性策略始终是"会话内全量窗口 + LLM 摘要压缩 + 用户手动导入 + 人用全局搜索"。

> **用信息层级话语读**：模型从未获得"按需检索自身历史"的能力——它的工作集（高抽象层）足够完成任务，低抽象层细节在需要时由**人**检索。对应到 mypi：**不做 agent 记忆召回**（模型按需检索自身历史注入上下文），只做用户侧历史搜索。

## 6. 对 mypi 的启示

### 6.1 mypi 与 kimi 的分层同构（mypi 现状已在正确位置）

| 层级 | kimi code | mypi | 状态 |
|------|-----------|------|------|
| 高抽象层·概况 | compaction summary（LLM 生成） | engram（dream 凝合，MVP 手动写入） | ✅ 已实现（dream 是 Roadmap） |
| 高抽象层·状态 | contextInjector（v2，任务/待办） | state（currentTask/progress） | ✅ 已实现 |
| 高抽象层·最近 | 用户消息 tail（≤20k tokens） | 窗口（最近 15 轮） | ✅ 已实现 |
| 高抽象层·手动导入 | importContext（v1，用户手动） | —（mypi 无此能力，可考虑） | — |
| 低抽象层·存储 | wire 全量（append-only 永删） | events 表全量 | ✅ 已实现 |
| 低抽象层·人查 | GlobalSearch（POST /search） | 用户侧历史搜索（FTS5，memory search） | 🔜 本设计做 |
| 低抽象层·人看 | transcript 重建（TUI/REST） | —（mypi 无 UI，暂不需要） | — |
| agent 记忆召回 | v1/v2 均无 | 不做 | ✅ 一致 |

### 6.2 四个可直接吸收的设计

1. **恢复重放 ≠ 注入 LLM**：wire 重放重建状态机，LLM 拿折叠结果——mypi 的 events 表同理：它是重建/查询源，不是注入源（恢复注入的是 engram/state/窗口）
2. **elision head 保留**：kimi 压缩时保留最老用户输入（≤2000 tokens）+ elision 标记——高抽象层"少量信息"原则的例外补充（原始锚点防摘要失真）。mypi 窗口设计可参考：恢复时除最近 15 轮外，可保留最早用户消息 + 省略标记
3. **literal 零误报**：ngram 候选 + 全文确认——用户侧搜索"宁可漏、不可错"；mypi FTS5 用 trigram 短语包裹 + bm25，同理念
4. **token 计数不依赖 tokenizer**：kimi 用字符启发式估算 + 真实 usage 覆盖（`utils/tokens.ts:27-38`）——mypi 的 token 估算（`agent.ts` `estimateMessagesTokens`）同样避免引入重型 tokenizer 依赖，二者理念一致，无需新增依赖

### 6.3 技术要点（做用户侧历史搜索时）

| kimi 设计 | mypi 映射 |
|-----------|----------|
| wire 字节偏移水位线增量索引 | `events.seq` 单调自增游标（天然等价，更简单） |
| CJK 单字+双字分词 | sqlite FTS5 自带 trigram tokenizer（无需 jieba） |
| 多进程锁选举 + WAL 追赶 | mypi 单进程场景可简化 |
| live 路由（活会话扫内存/DB） | mypi：活会话直接查 events 表，不另建索引 |
| snippet + turn/stepId 定位 | HistoryHit 回查 events 取 time + 内容片段 |

## 7. 结论

1. **kimi code 的记忆系统 = 信息层级话语体系的完整实证**：高抽象层（摘要/状态/最近）进 LLM，低抽象层（wire 全量）只服务人和 UI——不是靠某个机制，而是靠一整套设计（折叠语义、双读法、永删日志、LLM 工具集无检索）共同守住这条分界
2. **上下文控制 = 状态流 + 四步闭环**：构建（追加）→ 投影（形状修复）→ 裁剪（压缩-摘要-替换）→ 注入（运行时塞内容）；**不存在"按需从 wire 加载"**——wire 只在恢复时一次性全量重放重建状态，LLM 每次请求从内存投影（§3）
3. **两代引擎（v1 生产 + v2 实验）都无 agent 记忆召回**——v1 27 个工具、v2 22 个工具均无记忆检索类；v1 的跨会话注入（importContext）也是人手动触发。证据完整，不是"半成品缺失"
4. **mypi 的分层与 kimi 同构**，engram/state/窗口已在正确位置——**无需新增机制**
5. **低抽象层只做用户侧历史搜索**（FTS5 trigram + seq 游标增量，`memory search`），LLM 侧维持结构化注入（engram/state/窗口）
6. **agent 记忆召回（含 RAG）不做**：kimi v1/v2 均无先例 + 模型工作集足够 + 需自研触发/检索/信任三链路——设计理由见 `designs/memory/history-search.md`
7. 术语定论（信息层级判据、agent 记忆召回 ⊇ RAG）已登记 `terminology.md` 语义约束组，`npm run check` 的 term-consistency 通过
