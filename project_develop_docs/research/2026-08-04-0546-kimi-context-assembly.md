# kimi-code agent 上下文组装机制研究报告
> 场景: 研究 kimi-code agent 程序如何把各种信息组织进发给 LLM 的上下文（prompt）——即"信息如何进 agent 上下文"的机制，作为 mypi 自研 agent runtime 的对照

> 来源: 源码分析（~/agent/kimi-code，packages/agent-core-v2/ 为主，packages/agent-core/ v1 作补充）
> 调研日期: 2026-08-04
> 核心发现: agent-core-v2 把"上下文"实现为 Agent scope 的一个可重放数据模型（ContextModel，存 ContextMessage[]），由 wire（wire.jsonl 日志）持久化；每次 LLM 请求由 llmRequester 在 step 边界动态组装：system prompt（profile 静态层）+ 全量历史（toolSelect 整形 + contextProjector 投影）+ 工具定义（toolSelect 渐进披露），system reminder 与 context 注入则作为 user 角色消息写进历史。没有滑动窗口——裁剪靠 fullCompaction（head+tail 保留 + 省略标记 + 压缩摘要）；messageProjection 是 REST 协议投影，不是裁剪
> 与 mypi 的相关性: mypi 的 wire 重放/上下文组织可对齐此模型——消息带 origin 元数据、loop 事件流式落盘、请求时投影而非存储时裁剪；"请求时组装"（systemPrompt 独立传参 + messages 全量历史 + tools 单独整形）是 mypi 上下文组装可借鉴的架构分界

> 分析日期：2026-08-04
> 源码根目录：`~/agent/kimi-code`
> 研究方式：直接读源码（contextMemory / systemReminder / loop / llmRequester / contextInjector / contextProjector / replayBuilder / wire 共 8 个模块，20+ 文件）

## 1. 结论速览

kimi-code agent-core-v2 中，"信息如何进 agent 上下文"的答案是**一条写入链路 + 一条组装链路**：

- **写入链路**：所有信息最终都变成 `ContextMessage` 追加进 `contextMemory`（Agent scope 的 `ContextModel`），通过 `wire.dispatch` 同时完成内存状态更新和 `wire.jsonl` 日志持久化。写入分两类：整条消息直接追加（用户 prompt、注入、hook/task 通知），以及交互循环的流式事件（step 开始/内容 part/工具调用/工具结果/step 结束），后者由 `loopEventFold` 折叠成 assistant / tool 消息。
- **组装链路**：loop 每次执行一个 step 时，`llmRequester` 现场拼装 `ModelRequestInput`——system prompt 来自 profile（独立参数），历史来自 `contextMemory.get()`（全量，经 toolSelect 整形 + contextProjector 投影），工具来自 toolRegistry（经 toolSelect 渐进披露整形）。**组装发生在请求时，而不是存储时**——存储层只保留事实，读侧按需转换。

几个容易误读的点：

- **没有滑动窗口**。`contextMemory` 存全量历史；长度控制靠 `fullCompaction`（把最旧 2000 tokens 内的用户消息 + 最新 20000 tokens 内的用户消息保留为 head+tail，中间省略并插入 elision 提醒，末尾插入压缩摘要）。
- **`messageProjection.ts` 不是上下文裁剪**，是把 `ContextMessage` 投影成 REST 协议 `Message`（给 messages/snapshot/undo 边界面），与发送给 LLM 的投影（`contextProjector`）是两条独立投影。
- **system reminder 不是 system prompt**。system prompt 是 profile 的静态+动态刷新配置；system reminder 是运行时事件生成、以 user 角色消息（内容包 `<system-reminder>` 标签）写进历史。

## 2. 前置：LifecycleScope 四层 scope 与服务绑定

`src/_base/di/scope.ts:14-18` 定义四层生命周期作用域，所有上下文相关服务绑在 Agent 层（`registerScopedService(LifecycleScope.Agent, ...)`）：

| 层 | 枚举值 | 典型绑定 |
|----|--------|---------|
| App | 0 | 进程级基础设施 |
| Workspace | 1 | 工作区级（AGENTS.md 监听、MCP 管理） |
| Session | 2 | 会话级 |
| Agent | 3 | **contextMemory / systemReminder / loop / llmRequester / contextInjector / contextProjector / toolSelect / wire / prompt / profile**（上下文全家桶） |

Agent 层服务之间通过 DI 装饰器注入互相调用（如 `loopService` 注入 `IAgentContextMemoryService` 与 `IAgentLLMRequesterService`）。一个 Agent 一个 wire 聚合，`wireService` 注释明确"aggregate identity is the Agent identity"。

## 3. contextMemory：对话历史的存储与组织

目录：`src/agent/contextMemory/`（contextMemory.ts / contextMemoryService.ts / contextOps.ts / loopEventFold.ts / messageProjection.ts / contextTranscript.ts / toolResultRender.ts / compactionHandoff.ts / types.ts 等）

### 3.1 ContextMessage 结构与 origin 元数据

`types.ts:102-108`：`ContextMessage = Message & { id?, providerMessageId?, origin?, isError?, note? }`。`origin` 是关键元数据，`PromptOrigin` 共 12 种 kind（`types.ts:88-100`）：

| kind | 含义 | 进入路径 |
|------|------|---------|
| `user` | 普通用户消息 | promptService |
| `skill_activation` | skill 触发（user-slash / model-tool / nested-skill） | skillService → prompt |
| `plugin_command` | 插件命令 | plugin |
| `injection` | 注入（variant 细分：image_compression / swarm_mode / compaction_elision / dynamic tool schema 等） | contextInjector 等 |
| `shell_command` | 命令执行回显（input/output 两阶段） | shellCommand |
| `compaction_summary` | 压缩摘要 | fullCompaction |
| `system_trigger` / `task` / `cron_job` / `cron_missed` / `hook_result` / `retry` | 各类系统事件 | 对应服务 |

origin 在压缩时决定消息去留（`compactionHandoff.ts` 的 `compactionUserMessageDisposition`：仅 `user` 和 user-slash 触发的 skill/plugin 保留，其余丢弃），在 undo 时决定锚点（`conversationTime.ts` 的 `isUndoAnchor`）。

### 3.2 存储模型：wire Model + Op 日志

`contextOps.ts` 定义 `ContextModel`（初始 `[]`）与 5 个 wire Op，每个 Op 的 `apply` 是纯数组变换：

- `context.append_message`：追加一条完整消息（用户 prompt、注入、hook/task 通知等非循环路径）
- `context.append_loop_event`：追加一个交互循环事件（step.begin / content.part / tool.call / tool.result / step.end），由 `loopEventFold.foldLoopEvent` 折叠成 assistant / tool 消息
- `context.clear`：清空（重置折叠状态）
- `context.apply_compaction`：压缩（head+tail 保留 + 摘要）
- `context.undo`：回滚 N 个用户消息锚点

Blob 处理（`contextOps.ts:64-111`）：dispatch 时 `dehydrate` 把过大的 data URI 媒体卸载到 blob 存储（记录里留 `blobref:` 引用），restore 后 `rehydrate` 只把**幸存**状态加载回来（被压缩掉的数据跳过 I/O）。

### 3.3 服务接口（IAgentContextMemoryService）

`contextMemoryService.ts` 暴露：`get()`（读全量）、`append(...)`、`appendLoopEvent(...)`、`clear()`、`undo(count)`、`applyCompaction(input)`。每次 splice 型变更发布 `context.spliced` 事件（供 contextInjector 校正注入位置、toolSelect 清理待加载工具）。

### 3.4 两条写入路径

1. **整条消息追加**：`contextMemoryService.append()` → `wire.dispatch(contextAppendMessage)`。
2. **循环事件流式折叠**：loop 在 step 执行过程中把 `step.begin` / `content.part` / `tool.call` / `tool.result` / `step.end` 逐个 `appendLoopEvent`，`loopEventFold` 在**实时 dispatch 和重放时都执行相同折叠**，保证 v1/v2 写入的会话还原一致。

### 3.5 裁剪/长度控制机制（明确回答"有没有滑动窗口"）

**没有滑动窗口**，长度控制是两级：

- **undo**：用户级回滚，`context.undo` 按 `isUndoAnchor` 锚点从尾部切掉 N 个用户消息（连同其拥有的注入），到压缩边界停止。
- **fullCompaction**（`compactionHandoff.ts`）：触发时把历史折叠为——最旧 head（`COMPACT_USER_MESSAGE_HEAD_TOKENS = 2000` tokens）+ 最新 tail（`COMPACT_USER_MESSAGE_MAX_TOKENS = 20000` tokens）之间的用户消息省略，插入一条 elision 提醒（origin `injection`，内容为 `<system-reminder>` 包裹的省略说明），末尾追加压缩摘要消息（origin `compaction_summary`）。省略中间不保留（head+tail+elision+summary，共 4 段）。

### 3.6 messageProjection 与 contextTranscript

- `messageProjection.ts`：`ContextMessage → 协议 Message`（`toProtocolMessage`），为 REST 的 `messages` / `snapshot` / `:undo` 边界面产出字节兼容对象。工具结果投影成单个 `tool_result` part（带媒体时透传原始 content part 数组，便于恢复后渲染）；`kimi-file://` 视频引用投影为结构化 `video` part（剥离内部路径）。**只影响外部消费面，不进 LLM 请求**。
- `contextTranscript.ts`：从 wire journal 重建"显示历史"（供 UI/转录消费），保留压缩前完整历史并折叠循环事件，未结束的工具调用合成"被中断"tool 结果消息。
- `toolResultRender.ts`：工具结果的事实（output / isError / note）在**模型投影时**（contextProjector）才渲染成 `<system>ERROR: Tool execution failed.</system>` 等状态文本，存储层只存原始事实。

## 4. systemReminder：运行时系统提示注入

目录：`src/agent/systemReminder/`（systemReminder.ts / systemReminderService.ts）

### 4.1 机制

`IAgentSystemReminderService.appendSystemReminder(content, origin)` 把内容包成：

```
<system-reminder>
{content}
</system-reminder>
```

构造 `role: 'user'` 的 `ContextMessage`（`toolCalls: []`，带 origin）追加进 contextMemory。**它是历史里的一条 user 消息，不是 system prompt**。

### 4.2 注入来源（grep `appendSystemReminder` 全量调用点）

| 调用方 | 内容 | origin.variant |
|--------|------|----------------|
| `prompt/promptService.ts` + `promptStepRequests.ts` | 图片压缩 caption（用户消息里的压缩图说明拆出来单独提醒） | `injection` + `image_compression` |
| `contextInjector/contextInjectorService.ts` | 注册的注入 provider 返回字符串时走此路径 | `injection` + provider name |
| `toolSelect/toolSelectAnnouncementsService.ts` | 可加载工具集合变化公告 | `injection` |
| `goal/goalService.ts` | goal 取消 / 预算停止 / fork 清除提醒 | `injection` |
| `swarm/swarmService.ts` | swarm 模式进入/退出提醒 | `injection` |
| `plugin/agentPluginService.ts` | 插件 session-start 注入 | `injection` + `session_start` |
| `session/sessionInit/sessionInitService.ts` | 会话初始化完成提醒（含 AGENTS.md 摘要） | `injection` |
| `session/btw/btwService.ts` | 子 agent 侧问题提醒 | `injection` |

skill 激活**不走** system reminder：`skill/skillService.ts` 把渲染后的 skill prompt 作为 `role: 'user'` 消息（origin `skill_activation`）直接 `prompt.enqueue`。

## 5. loop + llmRequester：LLM 请求的组装

目录：`src/agent/loop/`（loop.ts / loopService.ts / stepRequest.ts / stepRequestQueue.ts）+ `src/agent/llmRequester/`（llmRequester.ts / llmRequesterService.ts / llmRequestOps.ts）

### 5.1 loop：step 队列与执行

- `StepRequest`（stepRequest.ts）：一次队列工作单元，携带 `turnSeed`（input + origin）和 `resolveContextMessages()`（**pop 时才惰性计算**要追加的消息——被 abort 的请求根本不会碰上下文）。四种子类：`PromptStepRequest`（用户消息，admission `newTurn`）、`SteerStepRequest`（注入/转向，`activeOrNewTurn` + mergeable）、`ContinuationStepRequest`（无消息，仅驱动下一步）、`RetryStepRequest`。
- `AgentLoopService`（loopService.ts）持有 Turn 的 FIFO 与每个 Turn 的 `StepRequestQueue`。`run()` 循环：`beginLoopStep` 取一批（driver + mergeable 合并），**`materializeBatch` 把每条的 `resolveContextMessages()` 结果 `context.append` 进 contextMemory**（`loopService.ts:784-799`），然后 `executeLoopStep` 调 `llmRequester.start`。
- 每一步：`beginStep`（`step.begin` 事件）→ 流式响应（`onPart` 转 `assistant.delta` 事件）→ `appendResponseContent`（content part 逐个 `context.appendLoopEvent({content.part})` 回填）→ `executeStepTools`（`tool.call` / `tool.result` 回填；`finishReason` 由有无工具调用决定）→ `finishStep`（`step.end`，带 usage/耗时）→ `runAfterStep`（onDidFinishStep hook，可置 `stopTurn`）。
- **下一步谁驱动**：loop 自身从不入队。`loopContinuation` 方面在 step 执行过工具后入队 `ContinuationStepRequest`；纯文本 assistant 消息不驱动，队列空则交互循环结束。

### 5.2 llmRequester：一次请求的拼装点

`AgentLLMRequesterService.resolveRequest()`（llmRequesterService.ts:572-604）是**唯一的组装点**：

| 输入 | 来源 | 说明 |
|------|------|------|
| `systemPrompt` | `overrides.systemPrompt ?? turnConfig.systemPrompt ?? profile.getSystemPrompt()` | 在交互循环边界（prepareTurnConfig）快照，同一次交互循环内所有请求共享一份配置 |
| `messages` | `overrides.messages ?? context.get()` | **contextMemory 全量历史** |
| `tools` | `overrides.tools ?? toolSelect.shapeTools(toolRegistry.list())` | 经渐进披露整形（deferred 标记） |

`runRequest()`（llmRequesterService.ts:327-506）：

1. `toolSelect.shapeHistory(messages)` 整形成历史（去掉已失效的动态工具 schema 注入）；
2. 按投影档位选 `projector.project()` / `projectStrict()` / `projectMediaDegraded()` / `projectMediaStripped()`（后三者是 provider 拒绝 413 / 图片格式错误时的自动降级重试路径）；
3. `videoResolver.resolve()` 把 `kimi-file://` 视频引用改写为 provider 可接受 part；
4. `requester.request({ systemPrompt, tools, messages }, ...)` —— **system prompt 作为独立顶层参数**传给协议层（`modelRequesterImpl.ts:144` `generate(provider, input.systemPrompt, [...tools], [...messages])`），而不是拼进 messages（与 v1 的 `buildMessagesWithSystem` 不同）；
5. 发送前记录 wire op `llm.request`（含 systemPromptHash / toolsHash / messageCount / projection）与 `llm.tools_snapshot`（工具指纹去重）。

**组装时机**：每步（每轮循环）都重新组装一次——system prompt 每次都会带上（同一交互循环内相同），历史每次全量重发（靠 provider 侧 prompt cache 优化成本），工具定义每次重发。

## 6. contextInjector：外部信息注入

目录：`src/agent/contextInjector/`（contextInjector.ts / contextInjectorService.ts）

- **接口**：`register(name, provider)`，provider 接收 `{ injectedPositions, lastInjectedAt, isNewTurn }`，返回 `string | ContentPart[] | undefined`。
- **时机**：通过 `loop.hooks.onWillBeginStep` 注册，**每个 step 开始前注入一次**；`isNewTurn` 标志在 `turn.started` 事件时置真，让 provider 区分"新交互循环"与"同一交互循环的后续 step"（如 AGENTS.md 提示只在交互循环首步注入）。
- **落点**：字符串 → `appendSystemReminder`（system reminder）；`ContentPart[]` → `context.append` 一条 `role:'user'` 注入消息（origin `injection` + variant = provider name）。
- **位置追踪**：订阅 `context.spliced` 校正每个注入消息在历史中的下标（compaction/undo 后移动），wire restore 后 `resyncPositions()` 重扫。

v1 的等价物是 `InjectionManager`（agent-core/src/agent/injection/manager.ts）：PluginSessionStart / TodoList / PlanMode / PermissionMode / Goal / ToolsDiff / background-task 注入器，其中 goal 与 tools-diff 走"边界节律"（交互循环开始 + 压缩后）而非每步注入，以保住 prompt cache。

## 7. contextProjector：历史投影与修复

目录：`src/agent/contextProjector/`（contextProjector.ts / contextProjectorService.ts）

- `project(messages)`：把 `ContextMessage[]` 投影成发给模型的 `Message[]`。投影过程会**修复**会让请求失活的历史异常，每种修复都记 anomaly 并去重上报（warning + `context_projection_repaired` 遥测）：
  - 孤儿 tool result（没有对应调用）丢弃；工具结果错位移回所属调用；缺失结果合成"被中断"占位结果（`TOOL_RESULT_SLOT`）；
  - 重复 tool call / 重复 tool result 去重；连续 assistant 消息合并；开头的非 user 消息丢弃；空白文本丢弃；全空消息（如只有空 thinking part 的 assistant step）整体丢弃；
  - 相邻的 `origin.kind === 'user'` 消息合并（多个用户消息合为一条）。
- `projectStrict`：额外的去重 + 合并 + 丢头部，用于 provider 拒绝请求结构时的重试。
- `projectMediaDegraded` / `projectMediaStripped`：HTTP 413 过大 / 图片格式被拒时，把旧媒体替换为文本占位（`[image omitted: …]`），历史本身不动——**只影响读侧投影**。
- **不是预算控制**。token 预算在 `contextSize`（记录每次请求的 measured tokens）+ `fullCompaction`（超预算触发压缩），投影只管"发出的消息形状合法"。

## 8. replayBuilder + wire：持久化与重放

### 8.1 wire（v2 的事实源）

目录：`src/wire/`（wire.ts / wireService.ts / op.ts / model.ts / record.ts / migration/）

- `IWireService`：`dispatch(...ops)` / `seal()` / `restore()` / `flush()` / `getModel(model)`。日志 key 为 `wire.jsonl`（record.ts:14）。
- `dispatch`：apply 每个 Op 的纯 reducer 到 model 状态（`Object.freeze`），非静默时把 `opToWireRecord` 追加进 journal，可选 `toEvent` 发布领域事件，并跑跨模型 reducer。
- `restore`（wireService.ts:135-206）：读 journal → 校验/跳过坏记录 → 按协议版本迁移（`migration/`）→ 逐条 `replayRecord`（`silent: true`，不发事件）→ blob `rehydrateModels` → 跑 `onDidRestore` hook（contextInjector 在这里 `resyncPositions`）。
- 生命周期：`agentLifecycleService.doCreate` 里 `wire.seal()` → `registerAgent` → `wire.restore()`（agentLifecycleService.ts:178-189）。

**重放 = wire journal 逐条重跑 reducer**：`context.append_message` / `context.append_loop_event` / `context.apply_compaction` / `context.undo` 按时间顺序 apply，最终得到与关机前一致的 `ContextModel` 状态。系统提示与注入在重放后的行为：system prompt 由 profile 重新构建（AGENTS.md 变更会 `refreshSystemPrompt`）；system reminder 与注入消息**已持久化在历史里**，直接还原。

### 8.2 replayBuilder（v1 的恢复记录器）

- v2 中 `src/agent/replayBuilder/` 只有 `types.ts`——定义 `AgentReplayRecord`（message / compaction / goal_updated / plan_updated / config_updated / permission_updated / approval_result）与 `ResumedAgentState`（config / context / replay / permission / plan / usage / tools / tasks），供 RPC 的 `resumeSession` 返回。
- v1 的 `ReplayBuilder`（agent-core/src/agent/replay/index.ts）是 Agent 的挂件：`push()` 在 `captureLiveRecords` / `restoring` 阶段把 live 事件攒进 `records[]`；`finishRestoringRecord` 在 undo 边界（`context.clear` / `context.apply_compaction`）冻结/分段；`buildResult()` 按 `range`（replayTurnLimit）切片。RPC 层 `resumeSessionResult`（core-impl.ts:1639）取 `agent.replayBuilder.buildResult()` 组装 `ResumedAgentState.replay`。

**v2 与 v1 的关系**：v2 以 wire journal 为唯一事实源，UI/边界面从 `ContextModel` 读历史（经 messageProjection）；replayBuilder 退化为类型定义，重建逻辑由 wire 的 `restore` 承担。

## 9. 完整数据流（mermaid）

### 9.1 信息进上下文的来源总览（graph LR）

```mermaid
graph LR
    SP["systemPrompt 来源<br/>profile + AGENTS.md 层级<br/>src/agent/profile/profileService.ts"] --> RE["llmRequester 组装<br/>src/agent/llmRequester/llmRequesterService.ts"]
    HI["历史消息 ContextMessage[]<br/>src/agent/contextMemory/contextMemoryService.ts"] --> PR["contextProjector 投影<br/>src/agent/contextProjector/contextProjectorService.ts"]
    TS["工具定义<br/>toolRegistry + toolSelect<br/>src/agent/toolSelect/toolSelectService.ts"] --> RE
    RE --> PR
    PR --> MR["ModelRequester 发 LLM<br/>src/kosong/model/modelRequesterImpl.ts"]
    IN["运行时注入<br/>systemReminder + contextInjector<br/>作为 user 消息写入历史"] --> HI
    RE --> WR["wire.jsonl 持久化<br/>src/wire/wireService.ts"]
    HI --> WR
```

### 9.2 一次用户消息从进入到 LLM 请求的完整链路（sequenceDiagram）

```mermaid
sequenceDiagram
    participant U as 用户或 ACP
    participant P as AgentPromptService<br/>src/agent/prompt/promptService.ts
    participant L as AgentLoopService<br/>src/agent/loop/loopService.ts
    participant M as AgentContextMemoryService<br/>src/agent/contextMemory/contextMemoryService.ts
    participant R as AgentLLMRequesterService<br/>src/agent/llmRequester/llmRequesterService.ts
    participant W as WireService<br/>src/wire/wireService.ts
    U->>P: 提交用户消息 prompt.enqueue
    P->>L: PromptStepRequest 入队 newTurn
    L->>M: materializeBatch 调用 resolveContextMessages 追加用户消息
    M->>W: dispatch context.append_message
    Note over L: step 开始前 onWillBeginStep hook<br/>触发 contextInjector 注入与 systemReminder
    L->>M: 注入内容以 user 消息追加
    L->>R: llmRequester.start 组装请求
    R->>M: context.get 读取全部历史
    Note over R: 组装 systemPrompt + tools<br/>toolSelect 整形 + contextProjector 投影<br/>记录 llm.request wire op
    R-->>L: 流式响应 part
    L->>M: content.part 回填 appendLoopEvent
    L->>M: tool.call 与 tool.result 回填
    M->>W: dispatch context.append_loop_event
    L->>R: 有工具调用则 continuation 驱动下一步
    Note over L,U: 纯文本响应则队列清空 交互循环结束<br/>tool 结果已随 append_loop_event 落盘
```

## 10. 与 v1（agent-core）的差异

| 维度 | v1（agent-core） | v2（agent-core-v2） |
|------|------------------|---------------------|
| 历史存储 | Agent.context 内存数组 + records 日志 | wire Model（ContextModel）+ wire.jsonl journal，同源可重放 |
| 组装 | `buildMessagesWithSystem(systemPrompt, history)` 把 system 拼进 messages（turn/kosong-llm.ts:293） | systemPrompt 作为 ModelRequestInput 顶层独立参数，协议层处理 |
| 注入 | InjectionManager 多实例注入器（每步 inject） | contextInjector 注册制 + systemReminder 统一（字符串/内容分流） |
| 恢复 | ReplayBuilder 攒 live 记录 + resume 时切片返回 | wire.restore 逐条重跑 Op；replayBuilder 只剩类型 |
| 事件折叠 | loop 直接写 assistant/tool 消息 | loop 写 append_loop_event，loopEventFold 折叠（实时与重放一致） |
| 媒体降级 | 能力探测降级（downgradeUnsupportedMedia） | provider 拒绝驱动的四档投影（strict / degraded / stripped） |

## 11. 对 mypi 的启示

1. **请求时组装 vs 存储时裁剪**：kimi 在存储层保留全量事实（消息 + origin），发送前才做整形/投影/省略。mypi 的上下文组织应同样"存事实、读时投影"，避免存储层过早丢失信息。
2. **origin 元数据是压缩/undo/注入定位的支点**：mypi 的 wire 重放若要支持压缩和撤销，消息必须带来源标记，否则无法区分"用户输入 vs 系统注入"。
3. **交互循环事件流式落盘**：loop 每个阶段（step 开始/内容/工具调用/结果）都写成 wire 事件，重放时折叠成消息——天然支持"恢复后继续工具执行"与"压缩后重建显示历史"。
4. **注入与提醒分流**：字符串型提示走 `<system-reminder>` user 消息、结构化注入走 user 消息，统一靠 origin 区分——mypi 的 skill/hook/环境提示可对齐此约定。
5. **system prompt 与历史分离**：system prompt 由 profile 维护（AGENTS.md 层级 + 动态刷新），不进历史——mypi 的 profile/instructions 机制可借鉴"静态层 + 事件驱动 refresh"。

## 附：关键源码位置索引

| 关注点 | 文件 |
|--------|------|
| 上下文服务契约 | `packages/agent-core-v2/src/agent/contextMemory/contextMemory.ts` |
| ContextModel + Op | `packages/agent-core-v2/src/agent/contextMemory/contextOps.ts` |
| 循环事件折叠 | `packages/agent-core-v2/src/agent/contextMemory/loopEventFold.ts` |
| 协议投影（REST） | `packages/agent-core-v2/src/agent/contextMemory/messageProjection.ts` |
| 显示历史重建 | `packages/agent-core-v2/src/agent/contextMemory/contextTranscript.ts` |
| 压缩 shape | `packages/agent-core-v2/src/agent/contextMemory/compactionHandoff.ts` |
| system reminder 注入 | `packages/agent-core-v2/src/agent/systemReminder/systemReminderService.ts` |
| loop 主循环 | `packages/agent-core-v2/src/agent/loop/loopService.ts`（materializeBatch:784 / executeLoopStep:801） |
| LLM 请求组装 | `packages/agent-core-v2/src/agent/llmRequester/llmRequesterService.ts`（resolveRequest:572 / runRequest:327） |
| 注入 provider | `packages/agent-core-v2/src/agent/contextInjector/contextInjectorService.ts` |
| 历史投影与修复 | `packages/agent-core-v2/src/agent/contextProjector/contextProjectorService.ts`（project:396） |
| wire 持久化 | `packages/agent-core-v2/src/wire/wireService.ts`（restore:135） |
| agent 生命周期 restore | `packages/agent-core-v2/src/session/agentLifecycle/agentLifecycleService.ts`（doCreate:154） |
| AGENTS.md 层级加载 | `packages/agent-core-v2/src/agent/profile/context.ts` |
| v1 恢复记录器 | `packages/agent-core/src/agent/replay/index.ts` |
| v1 注入管理器 | `packages/agent-core/src/agent/injection/manager.ts` |

---

## 📝 补充分析 2026-08-04 05:51：用"AI 的思维链怎么来的"做案例，大白话讲透上下文组装

> 起因：用户问"AI 的思维链是怎么来的、怎么获取对话历史的"——答完发现这正好是 kimi 上下文组装机制的**同构案例**，追加本节作为大白话教学。本节的"我"指使用 mypi 的 AI agent（本对话），不是 kimi。

### 案例：AI 怎么"记得"用户说过的话

用户让我回忆"为什么做兼容"，我列出了一串动机链（mypi 是 Agent 本身 / 工具生态双端复用 / 先外壳验证再内迁...）。这不来自"记忆"，而是我当前上下文里恰好保留着这些证据，我把它们**串成因果叙事**：

1. **compaction 交接摘要**——系统把早期对话浓缩成第一人称总结，里面**逐字保留了用户原话摘录**（"mypi 是 Agent 本身不是框架"、"我的目标是先对表 kimi code 做好 computer use 工具生态的兼容"）。这不是我记住的，是摘要里写着的。
2. **保留的早期用户消息**——对话最开头几句（研究 graph engineering / vercel ai sdk / eve）没被压缩，还在上下文里。
3. **文档证据**——spec D2/D3 的决策登记理由、temp 决策文件，这些是**我此前用 Read 工具拉进来、一直保留在上下文里的内容**（回忆时没有重新去读）。

所以"思维链" = **上下文里已有的碎片 + 我现场组织的推断**。我说"不是获取的"就是这个意思——信息没丢，只是以"浓缩摘要 + 保留原文 + 文档"三种形态存在；我做的只是把它们挑出来、连起来。

### 一一对应：kimi 的上下文机制就是同一件事

| 我（AI agent）的思维链来源 | kimi 的对应机制 | 大白话 |
|---|---|---|
| compaction 交接摘要（系统把旧对话浓缩成总结，保留原话摘录） | `compaction_summary` 消息（fullCompaction 生成的压缩摘要，插在历史末尾）+ elision 提醒 | 太长的对话不是删掉，是**浓缩成摘要**塞回历史，AI 还能看到"之前大概聊过什么" |
| 保留的早期用户消息（最老的和最新的保留，中间省略） | fullCompaction 的 **head（最旧 2000 tokens）+ tail（最新 20000 tokens）**保留，中间省略 | 留两头、丢中间——开头约定和最近进展最重要 |
| 上下文里已有的 spec/design 内容（**之前用 Read 工具拉进来，一直保留在上下文**——回忆时没有重新读） | contextMemory **历史消息**（已写入的消息，不删就在） | 读过的文档**不是"按需注入"**——它跟对话历史一样，写入过就在上下文里，回答时"本来就有" |
| 临时需要新信息时 Read 新文件（**真正的主动查**） | contextInjector 注入（AGENTS.md / skill / 环境信息每步前注入）+ 历史里的注入消息 | 需要什么才**主动去拿**（或系统按时机注入），不是一开始全塞 |
| 我把碎片串成"动机链"（现场组织推断） | llmRequester 组装链路（请求时从 contextMemory 全量历史投影 + systemPrompt + tools 拼装） | 每次发请求前**现场组装**：系统设定 + 全部历史 + 工具，按需挑、按需整形 |
| 我说"信息不是获取的，是上下文里有的" | 存储层保留全量事实（wire.jsonl journal），读时投影 | 底层**存全量事实**，发送时才挑——信息"一直在"，只是没被选中进当前请求 |

### 大白话总结（三句话）

1. **AI 不是"记忆"你说了什么，而是上下文里"恰好保留着"什么**——压缩摘要留原话、历史留关键段、文档是证据，这三样拼起来就是"我记得"。
2. **"组织动机链" = 组装链路**——我做的（挑碎片、串因果）和 kimi 的 `llmRequester` 每次请求时做的事（从全量历史投影、拼 systemPrompt + tools）是同一件事：**存事实，发请求时现场组装**。
3. **信息进上下文不是"全塞进去"，而是分层 + 分时机 + 按需投影**——system prompt 静态层（profile）+ 历史（contextMemory 全量）+ 运行时注入（system reminder / contextInjector 每步前），发送前再整形（contextProjector 修复异常）。

### 追问：有没有"这是对话历史"的显式 label？（2026-08-04 05:55 补充）

**有，且是"自述型"标签，不是抽象标签。** 两个来源（`compactionHandoff.ts` + `compaction-summary-prefix.md`）：

1. **Compaction 摘要前缀**（`src/agent/contextMemory/compaction-summary-prefix.md`）——摘要消息正文前固定加一段英文说明，**逐字就是本 AI 当前上下文里 compaction 交接总结的英文前缀**（"The conversation so far has been compacted to free up context. What follows is your own working summary of this task — use it to continue your train of thought rather than starting over. Treat it as notes, not proof..."）。它做的事：
   - label"这段是**压缩后的工作摘要**，不是新指令"
   - 标语义层级："**当 notes 用，不是 proof**"（可信度标注，指示模型验证而非盲信）
   - 说明位置关系："早期消息逐字保留、中间省略有 system-reminder 标记"
2. **Elision 省略提醒**（`buildCompactionElisionText`，compactionHandoff.ts:124-130）——压缩发生时在 head/tail 之间插一条 `<system-reminder>` 包裹的 user 消息：*"the messages above this note are the oldest user input, the messages below are the most recent, and roughly N tokens in between were dropped. The omitted content is covered by the compaction summary at the end of the conversation."*

**语义要点**：
- **自述位置 + 关系，不说抽象"历史"**——"上面=最旧、下面=最近、中间省略、末尾摘要覆盖"，模型读完知道上下文的空间结构
- **日常消息无历史标签**——普通历史靠**顺序 + role**（模型天然理解前面的都是历史）；只有**压缩发生时**才需要显式说明（中间被删，模型要知道"少了什么、去哪找"）
- 本 AI 的"交接笔记（第一人称总结）"= kimi 的 `compaction_summary` 消息（summary 正文 + 前缀模板），同构

### 追问 2：AI 怎么知道"摘要里的话是用户说的"？（2026-08-04 06:02 补充，可信度语义）

**前提**：AI **无法验证**摘要里摘录的原话是否逐字——只能"信标签"。引用时可能失真（这就是用户纠正"你把我的意图优化掉了"的根源：AI 拿摘要片段 + 文档登记当成用户完整意图，中间有浓缩和丢失）。AI 能确认的只是"摘要显示用户说过"，不是"用户确实逐字说过"。

**kimi 的双层区分机制**（代码层 + 模型层）：

1. **代码层——origin 元数据精确区分"谁生成的"**（`ContextMessage.origin`）：
   - `origin: user` → 用户原文（压缩时只有这种进 head 逐字保留，`compactionUserMessageDisposition` 只 keep 真实用户输入）
   - `origin: compaction_summary` → 系统生成的摘要
   - `origin: injection` → 系统注入（elision 省略提醒也是这种）
2. **模型层——自述 label 告诉模型"这段是什么、可信度几何"**：
   - 摘要消息带前缀：*"What follows is your own working summary of this task... **Treat it as notes, not proof**"* → 模型知道这段是**系统浓缩，不是用户指令**，可信度降级
   - elision 提醒：*"the messages above this note are the oldest user input"* → 模型知道上面是**原文**、下面是最近的

**可信度语义（关键）**：AI 引用用户原话的把握度 = **线索级（notes），不是证据级（proof）**。kimi 的设计就是让模型对压缩摘要保持"当笔记用、别当证据"的态度。把 notes 升级成 proof 的机制是**可验证的文档登记**——mypi 的 spec 决策登记铁律（"理由写用户原话/讨论结论，禁止转述走样"）正是这个：把"摘要里不可验证的原话"固化为"文档里可查证的证据"，后续 agent 引用时以 spec 登记为准，而不是依赖可能失真的压缩摘要。

**对 mypi 的启示**：① wire/engram 的消息必须带 origin（谁生成的：用户/系统/注入），否则无法区分原文与生成内容；② 压缩摘要要带显式 label + 可信度标注（"这是浓缩，notes not proof"）；③ 重要决策的用户原话以 spec 决策登记为唯一证据源，不依赖压缩摘要。

### 追问 3：kimi 如何从 elision 复原完整信息？（2026-08-04 06:05 补充）

**答案：elision 不是"可解压的压缩"，是"省略标记"——信息没丢，但也不会自动复原。** 三层设计：

1. **存储层全量保留（不丢）**：每条消息 append 时都写进 `wire.jsonl` journal；compaction 只更新**内存 ContextModel**（截断成 head+tail），wire journal 里的原始记录一条不删。
2. **复原路径只有"给人看"，没有"给模型看"**：
   - UI/转录侧：`contextTranscript` **从 wire journal 重建完整压缩前历史**（源码注释原文："rebuilds display history from the wire journal... full pre-compaction history"）——人/界面可查全量。
   - LLM 侧：**不复原**——被省略的中间消息不重新注入模型上下文；elision 文本自述 "The omitted content is **covered by the compaction summary** at the end of the conversation"——省略内容由摘要浓缩替代，不是解压。
3. **模型需要细节时主动重新获取**：媒体被省略时投影层提示 "[image omitted... **re-read the file to view it**]"——模型用工具重新读，不展开省略段。

**设计哲学 = 信息层级判据的实现**：省略不丢（wire 全量 → transcript 可重建，给人查）+ 不自动复原（LLM 拿 head+elision+tail+summary，中间细节靠摘要浓缩，真需要就用工具拿）——**高抽象层给 LLM，低抽象层留给人查**。mypi 的 engram/wire 体系要做的正是这件事（对齐 designs/memory/architecture.md 的信息层级判据）。

### 追问 4-6：elision 的 token 成本 / 实际内容 / "找回历史"通道（2026-08-04 06:10 补充）

**4. elision 占多少 token**：固定模板 346 字符 → 按 kimi 字符启发式（`ceil(ascii/4)`）约 **87 tokens** + 省略数字 1-2 → **约 90 tokens 固定开销**。相对压缩预算（head 2000 + tail 20000）占比极小——它不装内容，只装"导航说明"（解释断层 + 位置锚点 + 摘要指引）。

**5. elision 实际内容（本 AI 上下文的真实 label，与 kimi 模板逐字同源）**：

```
<system-reminder>
Some of this conversation's user messages were omitted here during compaction: the messages above this note are the oldest user input, the messages below are the most recent, and roughly 2227 tokens in between were dropped. The omitted content is covered by the compaction summary at the end of the conversation.
</system-reminder>
```

逐句语义：① 压缩时省略了部分用户消息（解释断层）；② 上面=最旧用户输入（位置锚点）；③ 下面=最近消息；④ 中间约 N tokens 被丢弃；⑤ 省略内容由对话末尾的压缩摘要覆盖（导航）。

**6. 系统信息有没有告诉 AI 去哪里找会话历史**：**没有**。上下文里无任何指引——系统提示不提日志路径；compaction 只说明"被压缩/摘要覆盖"；AI 仅凭后台任务 output-file 路径**偶然得知** session 目录存在，但读自己的会话日志**非设计意图**——会话日志给恢复/UI 用（`contextTranscript` 消费面），**agent 拿浓缩、完整历史留给人/UI 查，没有"agent 找回完整历史"的通道指引**。
