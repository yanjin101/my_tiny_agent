# kimi code resume 恢复机制研究——事件日志重放如何重建状态机

> 创建日期: 2026-08-02 02:19
> 场景: 主研究报告《2026-08-01-2048-kimi-code-history-recall.md》§3.6 只给出"恢复 = 重放重建状态"的结论，用户要求深入展开——wire 日志如何逐条重放、ContextMemory 状态如何被重建、折叠如何重算、悬空工具如何收尾，配数据流图

> 来源: kimi code v1 源码静态分析（D:/learn/agent/kimi-code/packages/agent-core）——src/agent/records（types.ts/index.ts/persistence.ts）、src/agent/context（index.ts）、src/agent/compaction（handoff.ts/full.ts）、src/agent/replay（index.ts/build.ts）、src/agent/turn（index.ts）、src/agent/blobref.ts、src/services/message（messageService.ts）、src/transcript（transcript.ts）
> 调研日期: 2026-08-02

---

## 0. 白话导读（先读这个，术语多时回来看）

> 本节用比喻和日常语言解释报告的核心机制，供**人**阅读；后续章节是给 coding agent 的证据链。术语对应的正式定义见各节。

**先记住一个比喻：wire.jsonl 就像飞机的黑匣子**——它记录一切，但飞行员（LLM）不看黑匣子工作；黑匣子只在事故后用来"复原当时发生了什么"。

### 0.1 resume 是什么事

关掉程序再打开，它要"想起昨天聊到哪了"。kimi 的做法是：**不是把昨天的记录原样塞给 AI**（那样塞不下），而是**用记录把程序内部的状态"重新搭起来"**——就像照着乐高图纸把拆散的模型重新拼好。拼好之后 AI 看到的是"折叠后的摘要 + 最近消息"（高抽象层），不是全部流水账。

### 0.2 核心机制的白话解释

| 术语 | 白话解释 | 正式定义（章节） |
|------|---------|-----------------|
| **事件日志** | 每次发生一件事就记一行（你发了消息、AI 回了话、调了工具…），存在 wire.jsonl 文件里 | wire 记录（§4） |
| **重放（replay）** | 从头到尾把每一行**再执行一遍**，让程序内部状态回到"最后一行的时刻"。类比：看电影不是"记住电影内容"，是"把胶片从头放一遍" | replay()（§2） |
| **状态机** | 程序内部"现在的处境"：正在等你说话 / 正在调工具 / 正在压缩记忆…。resume 的目的就是恢复这个"处境" | ContextMemory 等（§5） |
| **调同一个写方法**（核心） | 写记录时用一个函数，恢复时**还调同一个函数**重放。好处：写和读用同一套逻辑，**永远不会对不上**（否则两套代码会打架 = 分叉） | 支柱①（§1） |
| **状态记录 vs 观察记录** | 状态记录 = 影响处境的事（你说了啥、压缩了）→ 恢复时重放；观察记录 = 只看一下的事（花了多少 token）→ 恢复时跳过，只记"上次记到哪"。类比：体检报告不会改变你的身体，吃药才会 | 支柱②（§1、§4） |
| **副作用门控** | 恢复期间程序"自我麻醉"：禁止调 LLM、跑工具等一切对外动作，只能安静地重建内部状态 | 支柱③（§1、§2.4） |
| **折叠（compaction）** | 上下文太长时，把中间老内容压缩成一段 AI 自己写的摘要，只留"最早 + 最近 + 摘要" | applyCompaction（§5.1） |
| **重折叠** | 恢复时不信"当时的压缩快照"，而是**把完整历史重建出来后重新算**该留哪些——因为快照可能与真实历史有偏差 | §5.1 |
| **计数 verbatim** | 折叠时记录的统计数字（如"留了 5 条用户消息"）恢复时**不重算、原样照搬**——因为 UI 要靠这些数字对齐"折叠后多长"，重算会对不上 | §5.1 |
| **悬空工具调用** | AI 说"我要执行工具 X"，然后程序在工具**没返回结果时崩了**。恢复时**不重跑工具**（工具可能有删文件等副作用），而是**补一条"工具失败了"的消息**——AI 下轮看到失败而非一头雾水 | §5.2、§2.5 |
| **reducer（纯函数归约）** | 一种"只读文件、算出结果、不改变任何东西"的函数。UI 显示历史用它读 wire 算视图，**不重建状态**。对比：恢复 = 拼模型（改内存）；reducer = 拍照（只看不动） | §3.4 |
| **blobref / rehydrate** | 大图片存 wire 太大，拆出来单独存（blob 文件），wire 里只留标签 `blobref:哈希`；**rehydrate（还原）** = 恢复时按标签把大文件拼回去。类比：大象塞不进冰箱，就拆开放仓库，要用时再拼 | §3.3 |

### 0.3 四张图一句话版

| 图 | 讲什么 | 给谁 |
|----|--------|------|
| 图 1 主链路 | wire 文件 → 逐行读 → 分发到各子系统 → 重建状态（拼模型） | AI（重建状态） |
| 图 2 观察链路 | 恢复时顺便收集"该给 UI 回放什么" | 界面 |
| 图 3 收尾链路 | 恢复完：迁移旧格式、拼回大文件、给悬空工具补失败结果 | 收尾 |
| 图 4 只读链路 | UI 显示历史走**另一条路**（reducer 只读不算状态） | 人 |

**图 1 和 图 4 的区别最重要**：图 1 给 AI 用（重建状态），图 4 给人看（只算视图）——**同一个 wire 文件，两个用途，互不干扰**。

### 0.4 最核心的一句话

**kimi 的恢复哲学：记录永远完整（低抽象层），状态永远可重建（从记录重放），AI 永远只看到高抽象层（摘要+最近）。**

这也正是 mypi 的方向：events 表（完整记录）→ 恢复时重算窗口/engram/state（高抽象层）→ AI 只看到注入的那部分。

---

## 1. 一句话结论

**resume 不是把 wire 记录原样喂给 LLM，而是用事件日志重放重建内存状态机**——`AgentRecords.replay()` 逐条读取 `wire.jsonl`，把每条记录分发到**写记录时同一个方法**（`context.appendMessage`、`turn.restorePrompt` 等）重放一遍，让 `ContextMemory`、turn 计数器、goal、permission 等内存状态与磁盘日志**逐条对齐**。观察类记录（`llm.request` 等）不参与状态重建。UI 视图由独立的 `ReplayBuilder` 并行捕获。

三个支柱：

1. **"调同一个写方法"原则**：恢复 = 把写入路径重放一遍，live 执行与 resume 共用一条状态变更代码——状态和日志**不可能分叉**
2. **两类记录分离**：状态记录（默认）必须显式重建语义；观察记录（`llm.tools_snapshot`/`llm.request`/`mcp.tools_discovered`）只恢复写去重游标，不喂状态
3. **副作用门控**：恢复期 `logRecord`/`emitEvent`/`emitStatusUpdated` 全部被 `records.restoring` gate——从机制上保证"不发 LLM 请求、不执行工具、不触发外部副作用"（`records/index.ts:22-31` 契约）

## 2. 完整 resume 时序（文字版，带行号）

```
触发：RPC resumeSession（core-impl.ts:493-494）→ session.resume()
  → resumePersistedAgent（session/index.ts:1285-1302）
  → instantiateAgent 构造 Agent（session/index.ts:1175-1233）：
      homedir 存在 → new BlobStore(homedir/blobs)（agent/index.ts:217-219）
      → new FileSystemAgentRecordPersistence(homedir/wire.jsonl, {blobStore})（:220-231）
      → new AgentRecords(agent, persistence)（:220）

入口：agent.resume()（agent/index.ts:533）→ records.replay()（:534）

replay() 内部（records/index.ts:255-317）：
  1. persistence.read() 先 flush 未落盘记录（persistence.ts:60-61），
     逐行 JSON.parse wire.jsonl（容忍末尾截断行，:201-218）
  2. 首条必须 metadata；版本解析（records/index.ts:266-281）：
     比当前新（1.4）→ 警告不迁移；更老 → resolveWireMigrations 组迁移链
  3. 逐条循环（:282-296）：
      migrateWireRecord 迁移 → restore(record)（:245-253，设 _restoring={time}）
      → restoreAgentRecord(agent, record) switch 分发（:32-150）
      → 每条后 replayBuilder.finishRestoringRecord（:249）
         （range 预览命中 clear/apply_compaction 且越过 start → 冻结返回 true → break）
  4. 收尾（完整重放）：迁移版本不一致 → 全量 rewrite + flush（:298-301）
     → 遍历 context.history 做 blob rehydrate（:302-306）→ markOpened（:313-315）

Agent 级收尾（agent/index.ts:535-546）：
  → goal.normalizeAfterReplay（active→paused，进程重启不可能还在跑）
  → background.loadFromDisk/reconcile → cron.loadFromDisk
  → context.finishResume()（合成尾部悬空工具错误结果，context/index.ts:599-610）
  → turn.finishResume()（'resuming'→null，清 steerBuffer，turn/index.ts:387-392）

终态：内存状态机与 wire 完全对齐，等待用户输入；
      下一条 prompt() 以 turnId = max+1 开新轮次。全程无 LLM 请求、无工具执行。
```

## 3. 数据流图

### 3.1 主链路：wire → 状态机（图 1）

```mermaid
flowchart TD
    A["wire.jsonl<br/>磁盘（agent 目录）"] --> B["FileSystemAgentRecordPersistence.read()<br/>先 flush 内存 pending<br/>逐行 JSON.parse（容错尾部截断）"]
    B --> C["AgentRecord 流"]
    C --> D["AgentRecords.replay()<br/>metadata 校验 + 版本迁移<br/>migrateWireRecord"]
    D --> E["restore(record)<br/>设 _restoring={time}"]
    E --> F["restoreAgentRecord(agent, record)<br/>switch 分发到 8 个子系统"]

    F --> G1["ContextMemory<br/>appendMessage / appendLoopEvent<br/>updateTokenCount / clear<br/>applyCompaction / undo"]
    F --> G2["TurnFlow<br/>restorePrompt / restoreSteer / cancel<br/>+ loop 事件携带 turnId 抬升计数器"]
    F --> G3["GoalMode / ConfigState<br/>PermissionManager / PlanMode<br/>SwarmMode / ToolManager<br/>UsageRecorder / Full&MicroCompaction"]
    F --> G4["LlmRequestRecorder<br/>仅 llm.tools_snapshot 的 hash<br/>恢复去重游标"]
    G1 --> H["_history / _tokenCount<br/>openSteps / pendingToolResultIds<br/>deferredMessages"]
    G2 --> I["turnId 计数器 = max(observed)<br/>activeTurn='resuming' 占位"]
```

### 3.2 并行观察链路：UI/SDK 回放（图 2）

```mermaid
flowchart TD
    A["各子系统恢复方法内部"] --> B["replayBuilder.push / patchLast<br/>message / compaction / goal_updated<br/>plan_updated / config_updated<br/>permission_updated / approval_result"]
    B --> C["ReplayBuilder.records[]<br/>（含 time 戳）"]
    C --> D{"range 预览？"}
    D -- "否" --> E["buildResult()<br/>完整回放数据"]
    D -- "是（命中 clear/apply_compaction 且越过 start）" --> F["finishRestoringRecord 冻结<br/>返回 true → 中断 replay 主循环"]
    F --> G["SDK 冻结回放<br/>rpc/resumed.ts:18-31 replay 数组"]
```

### 3.3 收尾链路：悬空工具合成 + blob 还原（图 3）

```mermaid
flowchart TD
    A["replay() 完成（completed=true）"] --> B["persistence.rewrite<br/>迁移重写 wire 文件"]
    B --> C["BlobStore.rehydrateParts<br/>context.history 里 blobref: URL<br/>→ data URI（找不到则 [media missing]）"]
    C --> D["markOpened 放行观察类写入"]
    D --> E["context.finishResume()<br/>closePendingToolResults<br/>为每个 pendingToolResultIds 合成错误结果"]
    E --> F["turn.finishResume()<br/>activeTurn 'resuming' → null<br/>清 steerBuffer"]
    F --> G["终态：等待用户输入<br/>（悬空工具调用不重跑，<br/>模型下轮看到的是工具失败）"]
```

### 3.4 独立只读链路：REST 视图（图 4，与 replay 并行）

```mermaid
flowchart LR
    A["MessageService._getTranscriptEntries<br/>先 resumeSession 保证迁移完成"] --> B["readWireTranscript<br/>→ readWireRecords（JSONL 解析）"]
    B --> C["reduceWireRecords（纯 reducer）<br/>append_message/loop_event 语义同 ContextMemory<br/>apply_compaction 不折叠：<br/>插入 summary、保留全量、按 keptUserMessageCount 推算 foldedLength"]
    C --> D["rehydrateBlobRefs"]
    D --> E["entries + foldedLength<br/>与 live context.history 超长部分合并"]
    E --> F["GET /messages 分页（人看）"]
```

> **replay 重建 vs transcript 读取是两条独立路径**：replay 走"调原方法改内存"，transcript 走"纯 reducer 产出视图"。它们共享同一 wire 格式与同一套 ContextMemory 语义镜像（transcript.ts:19-46 注释列出 5 条镜像规则）。MessageService 要求"先 resume 再读"是因为 replay 会**原地迁移重写** wire 文件——先重写后读取，才保证读到当前协议形状。

## 4. 记录类型清单（重放目标全表）

| 记录类型 | 重放目标 | 恢复行为 | 证据位置 |
|---------|---------|---------|---------|
| `metadata` | — | no-op（日志头） | records/index.ts:34-35 |
| `forked` | GoalMode | restoreForked：清 goal + 注入提醒 | :36-38; goal/index.ts:327-334 |
| `turn.prompt` | TurnFlow | turnId++，activeTurn='resuming'（输入不重建） | :39-41; turn/index.ts:256-262 |
| `turn.steer` | TurnFlow | restoreSteer：activeTurn 存在则缓冲 | :42-44 |
| `turn.cancel` | TurnFlow | cancel（恢复期清态） | :45-47 |
| `config.update` | ConfigState | 全量替换（含 systemPrompt 全文） | :48-50 |
| `permission.set_mode` | PermissionManager | setMode + push permission_updated | :51-53 |
| `permission.record_approval_result` | PermissionManager | 恢复 session 级规则 | :54-56 |
| `full_compaction.begin/.cancel/.complete` | FullCompaction | begin（恢复期只 push 指令）/cancel/markCompleted | :60-68; full.ts:174-180 |
| `micro_compaction.apply` | MicroCompaction | apply(cutoff) | :69-71 |
| `plan_mode.enter/.cancel/.exit` | PlanMode | restoreEnter + push plan_updated | :72-80 |
| `swarm_mode.enter/.exit` | SwarmMode | restoreEnter/exit | :81-86 |
| `tools.*`（register/unregister/set_active/update_store） | ToolManager | 恢复激活集 + denylist；v2 wire 无 names 跳过 | :114-128 |
| `usage.record` | UsageRecorder | 按 session 累计 | :57-59 |
| `context.append_message` | **ContextMemory** | appendMessage（交换未闭则 deferred） | :87-89; context/index.ts:764-774 |
| `context.append_loop_event` | **ContextMemory + turn** | 重建 openSteps/pending/deferred/history/tokenCount + observeRestoredTurnId | :90-100; context/index.ts:651-762 |
| `context.update_token_count` | ContextMemory | 设 _tokenCount | :102-104 |
| `context.clear` | ContextMemory | 全清 + 级联 reset | :105-107 |
| `context.apply_compaction` | ContextMemory | **重折叠**（head/tail 重算 + 记录值 verbatim + 两档兼容） | :108-110; context/index.ts:314-430 |
| `context.undo` | ContextMemory | undo(count)，恢复期不抛错 | :111-113 |
| `goal.create/.update/.clear` | GoalMode | restoreCreate/Update/Clear | :129-137 |
| `llm.tools_snapshot` | LlmRequestRecorder | 只加回 seen hash（去重游标） | :141-143 |
| `llm.request` | — | no-op（纯观察） | :144-145 |
| `mcp.tools_discovered` | ToolManager | 只恢复 per-server 去重 hash | :146-148 |

## 5. 两个关键机制详解

### 5.1 apply_compaction 重放 = 基于真实历史重算折叠（context/index.ts:314-430）

重放时 `_history` 已由前面所有 append_message/append_loop_event 重建为**未压缩的全量历史**（因为 compaction 丢弃的中间段记录仍留在 wire 里）。重放 `apply_compaction` 记录时：

```ts
const compactableUserMessages = collectCompactableUserMessages(this._history);  // :324
const restoreTailOnly =
  this.agent.records.restoring !== null && input.keptHeadUserMessageCount === undefined;  // :331
const selection = restoreTailOnly
  ? { head: [], tail: selectRecentUserMessages(...), elided: false }
  : selectCompactionUserMessages(compactableUserMessages);  // :333-340 head/tail 重算
...
this._history = [...keptMessages, summaryMessage];  // :415-417（替换语义）
```

- **summary 文本**：`input.contextSummary ?? input.summary`（:357）——优先用带 `<system>` 前缀的模型上下文文本
- **计数 verbatim**：`tokensAfter`/`keptUserMessageCount`/`keptHeadUserMessageCount` 用 `input.X ?? 重算值`（:358-364）——历史值原样保留（:353-356 注释：transcript reducer 依赖这些计数推算 `foldedLength`，重放历史可能与被折叠时的真实历史有细微偏差如截断/clear，不能重推）
- **选择算法**（handoff.ts）：总量 ≤20k 全保留；超预算 → head 从最旧往前取 2k + tail 从最新往前取剩余，边界消息截断，中间省略段插 elision 标记（`selectCompactionUserMessages` :257-326）
- **三个向后兼容分支**：新记录（带 keptHeadUserMessageCount）→ head/tail 选择；老记录（只有 keptUserMessageCount）→ tail-only 复刻旧算法（精确复现写记录时行为，防分叉）；更老 → legacy 形态 `[summary, ...history.slice(compactedCount)]`（:411-417）

> **核心**：折叠结果**不靠记录重演**，而是**基于重放后的真实历史重算选择 + 记录计数 verbatim**——后者给纯 reducer（transcript）提供不依赖内存的对齐锚点（foldedLength）。

> **重折叠全程零 LLM 调用**（重要）：恢复时只重算"head/tail 选哪些消息"（纯算法），摘要文本**复用记录里存好的** `input.contextSummary`（那是 live 压缩时 LLM 生成一次并持久化的），不重新生成。唯一需要 LLM 的环节（写摘要）只在 live 压缩发生一次，之后高抽象层永远可从低抽象层用算法重建——不花第二次 LLM 钱。

#### 白话补充：摘要存在哪里（两个"家"）

摘要**持久化在 wire 的 `apply_compaction` 记录里**，恢复时取出来包成 `_history` 里的一条消息——内存形态是"消息"，磁盘形态是"记录字段"。

**live 压缩时（双写）**：

```
compactionRound 生成摘要文本
  → ① 写内存：_history 塞一条 summaryMessage
       { role: 'user', content: [contextSummary],
         origin: {kind:'compaction_summary'} }                  // context/index.ts:391-396
  → ② 写磁盘：作为 context.apply_compaction wire 记录落盘
       { type:'context.apply_compaction', summary, contextSummary, ... }  // records/index.ts:108-110
```

wire 记录里摘要存**两个字段**：

| 字段 | 内容 | 恢复时用哪个 |
|------|------|------------|
| `summary` | 纯摘要正文 | 备用 |
| `contextSummary` | `COMPACTION_SUMMARY_PREFIX + summary`（带 `<system>` 引导语，真正进 LLM 上下文的完整文本） | **优先**（`input.contextSummary ?? input.summary`，:357） |

**恢复时（取回）**：

```
重放读到 context.apply_compaction 记录
  → 取出 input.contextSummary（或 summary）
  → 包成新的 summaryMessage（origin: compaction_summary）
  → _history = [...keptMessages, summaryMessage]                // context/index.ts:415-417
  （不重新生成，直接复用存好的文本）
```

**两个存储位置总结**：

```
磁盘 wire.jsonl：context.apply_compaction 记录里的 contextSummary 字段
  └── 持久化形态，永不删（wire append-only）
内存 _history：数组最后一条 summaryMessage（role: user, origin: compaction_summary）
  └── 运行形态，LLM 每次请求投影时看到；进程退出即销毁，下次从 wire 重放重建
```

> **澄清"重建"的歧义**：恢复时的"重折叠"**只重算 head/tail 选哪些消息**（纯算法），**摘要文本零加工直接复用**——`input.contextSummary ?? input.summary` 取出后包成 summaryMessage 放进 `_history`，不做任何修改（最多 `.trim()`）。**不存在"基于 summary 重建摘要"这回事**。`summary` 不是"不能用的东西"，是降级备选：老记录没有 `contextSummary` 时直接用 `summary` 也完全可用，只是少了引导语（见下节"引导语"）。优先用 `contextSummary` 是为了**一致性**——live 时模型读到的 summaryMessage.content 就是"引导语 + 正文"（`buildCompactionSummaryText`），恢复用同一形态，模型看到的样子与 live 完全一致。

#### 白话补充：引导语（COMPACTION_SUMMARY_PREFIX）是什么、有多重要

**引导语 = 拼在摘要前面的一段固定文本**（`compaction-summary-prefix.md`，v1/v2 逐字节相同）。它**不改变摘要内容，只改变模型如何对待摘要**——本质是"给模型的高抽象层元信息"，声明三件事：**信源身份**（这是谁的产物）、**信任等级**（notes 非 proof）、**使用方式**（继续 + 验证 + 结构说明）。

**全文 + 逐句解读**：

> The conversation so far has been compacted to free up context. What follows is your own working summary of this task — use it to continue your train of thought rather than starting over. Treat it as notes, not proof: where it says a step was done, tests passed, or a fix worked, verify that yourself before relying on it. Any user messages earlier in this context are preserved verbatim from the compacted conversation; where a system-reminder note among them marks an omitted middle section, the user messages it replaced are covered by this summary.

| # | 原文 | 作用 |
|---|------|------|
| 1 | "conversation has been compacted to free up context" | **机制事件声明**：告知"发生了压缩"，防止模型把缺失误判为"对话本来就短" |
| 2 | "your own working summary… continue your train of thought rather than starting over" | **身份 + 用法**：第一人称"你自己的笔记"（非第三方报告）+ 继续思路别从头开始 |
| 3 | "Treat it as notes, not proof… verify that yourself before relying on it" | **信任等级 + 验证义务**（核心）：给摘要降权，强制"用前先验证"——专防 LLM 摘要失真/幻觉被当铁证 |
| 4 | "user messages… preserved verbatim… elision covered by this summary" | **结构说明**：告知 head/tail 保留机制、elision 标记含义、省略段由摘要覆盖（防时间线错乱） |

**没有引导语的后果**（哪些是证据、哪些是推断）：

| 后果 | 性质 |
|------|------|
| 模型分不清摘要与真实消息（摘要以 user role 注入，裸摘要会被当成"用户说过的话"） | **证据**（代码用 `origin.compaction_summary` 标记身份，测试专门防"用户消息以摘要开头被误判"） |
| 摘要被当铁证（"测试通过/修复完成"被直接依赖、跳过验证） | **证据**（git commit faf0df2c2 明言旧版 "trusting it"，重构目标改为 "flags claimed-but-unverified work"） |
| 模型从零开始、重复劳动（不知道是同一任务延续） | 推断（旧版引导语写 "avoid duplicating work"，新版写 "continue your train of thought"） |
| 时间线错乱（head/tail 省略中间段后不知道相对时序） | 推断（第 4 句结构说明 + elision 标记是专门防此） |

**为什么"Treat it as notes, not proof"是关键**：摘要（LLM 生成的高抽象概况）注入时，模型默认给过高权重（权威陈述 + user role）。引导语显式降权 + 附加验证义务，形成**三层协同**：

```
生成侧  compaction-instruction.md:61-64   摘要里必须诚实标注"声称但未验证"的事
注入侧  compaction-summary-prefix.md      注入时声明"notes not proof, verify yourself"
消费侧  system.md:158                    常驻约束："Treat any 'done' it reports as unverified until you re-check"
```

**演化历史（git 实证，引导语是后来"加重的"）**：

```
40b3d7aaf  feat: rework compaction to keep only user prompts and summary  (2026-06-30)
  └─ 原始版：第三人称"Another language model started to solve this problem…avoid duplicating work"
     （纯交接说明，无信任等级约束）
faf0df2c2  refactor: rewrite compaction summary as first-person handoff  (2026-06-30)
  └─ 改为第一人称 + 加 "Treat it as notes, not proof"——从"第三方协作报告"改为
     "你自己的怀疑式工作笔记"，动机文档化（commit message）
329846c56  feat: keep head and tail of user messages during compaction  (2026-07-02)
  └─ 追加第 4 句（verbatim + elision 说明），配合 head/tail 保留机制上线
```

**一个关键设计细节**：摘要用 **user role** 承载 + `origin.kind === 'compaction_summary'` 标记身份（而非 system role 或文本前缀）——"身份判定"完全交给 origin 元数据，且 `isCompactionSummaryMessage` 保证**下次压缩时摘要消息被丢弃**（防止摘要嵌套堆叠）。

**对 mypi engram 的迁移建议**（engram 概况注入与 compaction 摘要高度同构：都是 LLM 生成的高抽象概况、都可能被当铁证）：

| # | kimi 做法 | mypi engram 建议 |
|---|----------|-----------------|
| 1 | 注入带 "notes, not proof" | engram 注入块带引导："以下为从过往会话凝合的记忆痕，非当前事实，引用前需验证" |
| 2 | 第一人称"你自己的笔记" | engram 概况用 agent 自身第一人称撰写，避免"报告式"口吻的权威感 |
| 3 | 消费侧常驻约束（system.md:158） | mypi system prompt 常驻："看到概况声称'已完成'的事，先复核再依赖" |
| 4 | 生成侧诚实标注 | engram 生成/更新指令要求：对"声称但未验证"的项显式标注 |
| 5 | 结构说明（什么保留/省略/覆盖范围） | engram 注入说明覆盖时间范围、与当前会话关系——防旧记忆被当当前事实 |

> ⚠️ 反直觉但关键：kimi 用 **user role + origin 元数据**标记摘要身份，不是 system role 也不是文本前缀。mypi 若把 engram 概况与 system prompt 拼接（无独立消息身份），应保证引导语**紧贴概况开头** + 概况块有清晰边界——否则模型无法区分"系统规则"与"历史凝合信息"的信任等级。

#### 白话分解：head/tail 重挑算法（无 LLM 的机械过程）

用例子理解（10 条用户消息共 30k tokens，预算 20k）：

```
第 1 步 tail 从最新往回装（预算 18k）：
  第 10/9/8/7/6 条 整条装 → 累计 13k
  第 5 条 (6k) 装不下剩余 5k → 截断保尾（砍头留尾 5k）→ 累计 18k ✓

第 2 步 head 从最旧往前装（预算 2k）：
  第 1 条 (1k) 整条装 → 累计 1k
  第 2 条 (2k) 装不下剩余 1k → 截断保头（只留开头 1k）→ 累计 2k ✓

第 3 步 算省略量 + 插 elision 标记：
  省略 = 30k - 20k = 10k → omittedTokens
  elision 标记 = 固定模板填空数字：
  "<system-reminder> ... roughly 10000 tokens in between were dropped.
   The omitted content is covered by the compaction summary ..."

最终形状：
[第1条开头] + [elision:省略10k] + [第5条结尾+第6-10条] + [摘要(LLM之前写的)]
   head 2k       标记               tail 18k
```

- **"按 token 预算挑消息"** = 贪心：最新优先装 tail、最早给一点 head，装得下整条留、装不下截断边界消息，差值 = 省略量
- **token 估算不调 LLM**：字符启发式 `ceil(asciiCount/4) + nonAsciiCount`（`utils/tokens.ts:27-38`）——只用于"砍哪条"的决策，砍完的真实消耗由 step.end 的 provider usage 精确覆盖；估错只影响砍得略多略少，不影响正确性
- **elision 标记是固定模板**：只填数字，无理解需求

### 5.2 append_loop_event 重放 = 逐事件重建交换状态（context/index.ts:651-762）

`appendLoopEvent` 是 **live 与 replay 共用的单一路径**，恢复时逐事件重建 `openSteps`/`pendingToolResultIds`/`deferredMessages`：

| 事件 | 重放行为 |
|------|---------|
| `step.begin` | 先 `closePendingToolResults()`（把上一步遗留的未决工具调用**就地合成错误结果**，:657-671）→ pushHistory 空 assistant 消息 → openSteps.set |
| `step.end` | openSteps.delete；带 usage 则更新 token 计数（真实值覆盖，否则补估算）；flush deferred |
| `content.part` | openSteps.get(stepUuid).content.push(part)；stepUuid 未知则 throw |
| `tool.call` | 推 toolCalls；**pendingToolResultIds.add** |
| `tool.result` | id 不在 pending → 静默丢弃（处理历史遗留重复）；否则 pushHistory(createToolMessage) + pending.delete + flush deferred |

**不完整 wire 的处理**：
- `tool.call` 无配对 `tool.result` → 留在 pending；被后续 `step.begin` 跨过 → 那个边界被合成错误结果；在**尾部** → `finishResume` 收尾（:599-610）
- **合成结果不落 wire**（`logRecord` 被 `records.restoring` gate；transcript.ts:128-130 注释明确：reducer 必须重建它保持 foldedLength 对齐）

#### 白话分解：逐事件重建"进行到一半的现场"

**背景**：AI 处理一条消息在 wire 里是碎成事件记的——`step.begin`（开始写）/ `content.part`（写一段字）/ `tool.call`（喊调工具）/ `tool.result`（工具结果回来）/ `step.end`（写完）。恢复就是把这些碎片重新拼起来，难点在"拼到一半崩溃了"的现场。

**三个"进行中状态"术语**（独立于 `_history` 消息数组，由事件重放逐个重建，不从折叠结果反推）：

| 术语 | 白话 | 类比 |
|------|------|------|
| `openSteps` | 正在写但还没写完的 AI 消息 | 写到一半的作文本 |
| `pendingToolResultIds` | 喊了调、但结果还没回来的工具 | 点了外卖还没送到 |
| `deferredMessages` | 因为工具结果没回、先压着不发的内容 | 前面没办好、排队等待 |

**恢复时五种情况的处理**：

| 情况 | 处理 | 效果 |
|------|------|------|
| 一切正常 | 逐事件重放，现场重建 | 与原来一致 |
| AI 写到一半崩了（step.begin 无 step.end） | 半成品消息留在历史，`openSteps.clear()` 不再当它在写 | AI 下轮能看到半成品 |
| **AI 喊了工具没结果就崩了**（tool.call 无 tool.result） | **不重跑工具**（可能有删文件等副作用），**补一条"工具失败了"的消息** | AI 下轮看到失败而非不知情 |
| 重放撞到上一步遗留的工具（新 step.begin 前） | 先把遗留未决工具就地补成失败结果，再开新步 | 现场干净不卡死 |
| 来了条 tool.result 但没有对应的 tool.call（历史遗留重复） | 静默丢弃，不报错 | 容忍脏数据 |

**关键点①：为什么补"失败结果"不重跑工具？** 工具可能已产生副作用（删了文件、发了消息），乱重跑会出事——补标记是安全的收尾方式。

**关键点②：补的失败结果写不写回 wire？** **不写。** 恢复期一切记录被 gate（`records.restoring`）。理由：wire 是"发生过的事实"，这个失败结果是恢复编出来的、实际没发生过，写回去污染事实。但 UI 视图需要完整显示，所以 UI 的 reducer **也自己补一份**——两边各补各的，但语义一致（对齐）。

**关键点③：这个"现场"基于什么？** 是"**重放到 wire 最后一条记录时的现场**"（= 程序最后停止那一刻），由两部分组成：折叠后的 `_history`（head+elision+tail+summary）+ 逐事件重建的进行中状态（openSteps/pending/deferred）。补失败结果作用在这个最新组合上，且只写内存。

> **为什么不是"基于全量历史反推"**：准确说法是"基于**最新**历史"，但不是"基于**全量**历史"——重放结束时内存里的 `_history` **可能已被重折叠成摘要+头尾**（不是全量）。而进行中状态（openSteps/pending/deferred）**不能从折叠结果反推**，因为折叠本身会**清空**它们（`apply_compaction` 时 `openSteps.clear(); pendingToolResultIds.clear(); deferredMessages = []`，:418-422）——折叠后的世界是"干净状态"，不存在"写到一半"的现场。所以现场只能靠**逐事件重放 append_loop_event** 一个个重建出来：重放到哪一条，现场就停在那一刻；重放到最后一条，现场就是崩溃/关闭那一刻。

#### 白话补充：全量历史（wire）vs 内存历史（_history）放哪里

**逐事件重放读的是 wire（磁盘文件）**：`replay()` 就是 `for await (const record of persistence.read())` 逐行读 `wire.jsonl`，每读一条调对应的重建方法——重放的源头就是 wire 文件。

**wire 是全量历史**：append-only、永不删——压缩时丢弃的中间段记录**照样留在 wire 里**（压缩只改内存，不删日志）。这就是为什么恢复时能"基于完整历史重新算折叠"：被砍掉的中间段在 wire 里还在。

**内存里的历史放哪**：`ContextMemory` 类的 `_history` 字段——一个 JavaScript 数组，存在**进程内存（堆）**里（`context/index.ts:55`），挂在 Agent 实例的 `this.context` 上。它**不直接落盘**——变化靠旁路写 wire 记录；进程退出即销毁，下次启动靠从 wire 重放重建一个全新的 `_history`。

**"全量历史"有两个副本，一个在磁盘一个在内存**：

| | wire.jsonl（磁盘） | 内存 `_history` |
|---|---|---|
| 是什么 | **全量事件日志**（低抽象层，事实源） | 从 wire **重放重建的当前状态**（高抽象层，当前工作集） |
| 全量吗 | ✅ **永远全量**（append-only 永不删，含被压缩砍掉的段） | ❌ 可能已被折叠成 head+elision+tail+summary |
| 生命周期 | 持久，永不删 | 进程退出即销毁，靠 wire 再生 |
| 谁读它 | 恢复重放 / UI 视图 / 搜索索引 | LLM 每次请求 `project()` 投影 |
| 大内容 | 脱水成 `blobref:哈希` 引用，实体存 `blobs/`（wire+blobs 才是全量） | rehydrate 后是完整 data URI |

**一句话**：wire = 全量历史（什么都留着），`_history` = wire 重放出来的"此刻状态"（可能折叠）；恢复 = 从**低抽象层（wire 全量）**重建**高抽象层（_history 折叠）**——这就是信息层级话语在恢复机制上的落地。

对应 mypi：`session-db`（events 表）= 磁盘全量，恢复时 `getWindow` 从它重建内存窗口 = 同一个思想。

## 6. 对 mypi 的启示

### 6.1 可吸收的设计（按重要性）

1. **"调同一个写方法"原则**：恢复 = 重放写入路径，live 与 resume 共用一条状态变更代码——这是状态和日志不可能分叉的根源。mypi 的 session-db 恢复（getWindow/getState）若走"与写入同一条路径"重建（而非独立重建逻辑），可避免双份实现漂移
2. **观察记录与状态记录分离**：可观测性数据不参与状态重建，只恢复去重游标。mypi 的 trace（span）数据与 events 表同理——trace 是观察类，不进状态重建
3. **副作用门控**：`records.restoring` 标志 gate 所有外部副作用（logRecord/emitEvent/emitStatusUpdated）——从机制上保证恢复期"不发 LLM、不跑工具"契约。mypi 恢复入口应加类似的 restoring 门控
4. **折叠 = 重算 + 计数 verbatim**：折叠结果基于重放后真实历史重算，计数保留历史值供视图层对齐。mypi 的窗口重建（getWindow 从 events 还原最近 15 轮）同理——窗口形状从全量 events 重算，与 kimi 的 compaction 重折叠同一原则
5. **悬空工具不重跑，合成错误结果**：进程死在工具执行中 → resume 不重跑工具，补一条错误结果关闭交换，模型看到"工具失败"而非静默吞掉。mypi 的窗口还原（记录多 tool_calls 未完成）可借鉴——中断的工具调用在恢复时标记为失败而非省略

### 6.2 mypi 对照

| kimi 机制 | mypi 现状 | 差距 |
|----------|----------|------|
| 事件日志（wire）逐条重放重建状态 | wire.jsonl（src/session.ts）+ events 表双写 | mypi 恢复走 session-db 查询（getWindow/getState），非逐条重放——架构不同但目标一致（重建高抽象层注入） |
| 状态记录 vs 观察记录分离 | wire 逐事件（含 llm 用量等观察数据） | mypi 未显式区分；可引入"状态记录"概念防恢复时误用观察数据 |
| restoring 门控（无副作用） | 恢复入口（src/index.ts findResumeTarget）无显式门控 | 可加 restoring 标志，gate 工具执行/事件派发 |
| apply_compaction 重折叠 | getWindow 从 events 重算最近 15 轮 | 同原则 ✓ |
| finishResume 合成悬空工具错误 | Roadmap「并行工具轮次还原」未做 | 实现窗口还原时借鉴"标记失败不省略" |

## 7. 结论

1. **resume 的本质 = 事件日志重放重建状态机**，不是"加载 wire 进 LLM"——LLM 输入是重放后 `context.messages` 的投影（见主报告 §3.6 图 3）
2. **"调同一个写方法" + 副作用门控 + 状态/观察记录分离** 三支柱保证：恢复安全、状态与日志不分叉、观察数据不污染状态
3. **折叠 = 基于真实历史重算 + 计数 verbatim**——高抽象层永远可从低抽象层（wire 全量）重建，这是信息层级话语体系的又一处实证
4. **mypi 可借鉴**：restoring 门控、状态/观察记录分离、悬空工具"标记失败不省略"——已列入 §6.2 对照表，可在记忆模块实现时吸收
