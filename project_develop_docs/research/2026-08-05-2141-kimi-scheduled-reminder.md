> 创建日期: 2026-08-05 21:41
> 场景: 研究 kimi code scheduled reminder 机制（异步 skill/子 agent 调用的时序保证），为 mypi computer-use 的"spawn 大脑子 agent + 心跳检查"SOP 提供机制理解

# kimi code scheduled reminder 机制源码研究

> 源码根：`D:/learn/agent/kimi-code/packages/agent-core/src/`
> 本文所有结论均带 `文件:行号` 证据，读者无需看过 kimi 源码。

## 0. 一句话结论

kimi code 的 "scheduled reminder" 不是单一机制，而是 **cron 定时调度 + turn steer 注入 + 后台任务自动通知** 三层拼起来的：

1. **定时层**（`CronScheduler`）：1 秒轮询，到点判定"现在是否空闲"，空闲才 fire；
2. **注入层**（`agent.turn.steer`）：fire 之后不直接改上下文，而是启动（或缓冲进）一个 LLM turn，把 `<cron-fire>` / `<notification>` 信封作为 **user-role 消息**塞进上下文；
3. **影响层**（LLM 看到信封）：模型读到 `<cron-fire jobId=... stale=...>` 或 `<notification type="task.completed">`，按其中携带的原始 prompt 继续 SOP。

大白话：**kimi code 通过"闹钟（cron）到点 → 把一段提醒文字假装成用户消息发给 LLM"来保证 agent 不会遗忘异步任务**。闹钟由模型自己用 `CronCreate` 工具设置（自我安排提醒），后台任务完成/超时则由系统自动发通知（事件驱动提醒）。

```mermaid
sequenceDiagram
    autonumber
    participant M as LLM(主agent)
    participant T as CronCreate工具
    participant CM as CronManager
    participant SCH as CronScheduler
    participant TF as TurnFlow(steer)
    participant CTX as ContextMemory
    participant BM as BackgroundManager
    participant SUB as 子agent(后台)

    Note over M,SUB: 【定时提醒路径】(模型自我安排的闹钟)
    M->>T: 调 CronCreate(cron, prompt, recurring)
    T->>CM: manager.addTask(...)
    CM->>CM: store.add + 写盘 <sessionDir>/cron/<id>.json
    CM-->>M: 返回 id + nextFireAt
    loop 每1秒 scheduler.tick()
        SCH->>SCH: isIdle()=无活动turn? 到期?(jitter后)
        alt 到点且空闲
            SCH->>CM: onFire(task, coalescedCount)
            CM->>CM: 组装 CronJobOrigin + <cron-fire>XML
            CM->>TF: agent.turn.steer(content, origin)
            alt 有活动turn
                TF->>TF: 入 steerBuffer(缓冲)
                Note over TF: beforeStep / shouldContinueAfterStop 时 flush
            else 空闲
                TF->>TF: launch 新turn
            end
            TF->>CTX: appendUserMessage(<cron-fire>信封)
            CTX-->>M: 下一轮LLM请求包含信封
        end
    end

    Note over M,SUB: 【后台任务通知路径】(事件驱动)
    M->>SUB: Agent(run_in_background=true) spawn
    SUB-->>BM: 完成/失败/超时 → settle(status)
    BM->>BM: fireTerminalEffects → 去重检查(scheduledNotificationKeys)
    BM->>TF: steer(<notification>XML)
    TF->>CTX: appendUserMessage → LLM看到"子agent完成了/超时了"
```

---

## 1. 研究问题一：scheduled reminder 的完整生命周期

### 1.1 创建：模型用 `CronCreate` 工具自我安排提醒

`CronCreateTool`（`tools/cron/cron-create.ts:116`）是一个 BuiltinTool，模型通过它安排"到点后把某段 prompt 重新注入会话"。核心校验：

- 5 字段 cron 表达式解析（`:143-159`）
- 5 年内必须有一次触发（`:168`）
- 会话级上限 50 个任务（`MAX_CRON_JOBS_PER_SESSION = 50`，`:53`）
- prompt 上限 8 KiB（`MAX_PROMPT_BYTES`，`:62`）
- one-shot 不得滚到明年（`ONE_SHOT_MAX_FUTURE_MS = 350 天`，`:78`，`:218-233`）

校验通过后调 `manager.addTask(...)`（`:274`）：

```ts
// cron-create.ts:274-278
const task = this.manager.addTask({
  cron: normalizedCron,
  prompt: args.prompt,
  recurring,
});
```

`CronManager.addTask`（`agent/cron/manager.ts:215-221`）做两件事：**内存 store 登记** + **镜像写盘**（`<sessionDir>/cron/<id>.json`，会话恢复时 `loadFromDisk` 重新水合，`:275-282`）。

> 关键语义：cron 任务**绑定会话**（session），不跨新会话。退出后任务持久化，恢复同一会话时重新加载（`cron-create.md:67-77`）。

### 1.2 调度：`CronScheduler` 1 秒轮询 + 空闲门控

`createCronScheduler`（`tools/cron/scheduler.ts:158`）启动 `setInterval(tick, 1000)`（`:425-440`，`unref` 不拖住事件循环）。

每次 `tick()`（`:278-423`）按顺序：

1. **killswitch 与空闲门控**（`:279-280`）：`isKilled()`（`KIMI_DISABLE_CRON=1`）或 **`isIdle()`（= `!agent.turn.hasActiveTurn`，见 manager.ts:175）** 不满足直接返回——**fire 绝不插进正在进行的 turn 中间**；
2. 遍历任务（`:290`）：解析 cron → 计算 jitter 后的 nextFireAt（`computeJitteredNext`，`:216-227`）→ 未到期则 continue（`:328`）；
3. **到期 → `onFire(task, { coalescedCount })`**（`:349`），`coalescedCount` 是"睡过头合并了几次理想触发"（`:337-344`，上限 `MAX_COALESCE_ITERATIONS = 10000`）；
4. one-shot 触发后经 `removeOneShot` 回调删除（`:368-380`）；recurring 触发后 `onAdvanceCursor` 推进基线并持久化 `lastFiredAt`（`:381-407`），保证恢复会话不重放已投递的 fire。

### 1.3 fired：`CronManager.handleFire` 把 fire 翻译成 steer

`handleFire`（`agent/cron/manager.ts:434-476`）是"调度器→agent 世界"的翻译层：

```ts
// manager.ts:438-458
const stale = this.isStale(task);
const origin: CronJobOrigin = {
  kind: 'cron_job', jobId: task.id, cron: task.cron,
  recurring: task.recurring !== false,
  coalescedCount: ctx.coalescedCount, stale,
};
const content: ContentPart[] = [{
  type: 'text',
  text: renderCronFireXml(origin, task.prompt),   // <cron-fire> 信封
}];
this.agent.emitEvent({ type: 'cron.fired', origin, prompt: task.prompt });
const turnId = this.agent.turn.steer(content, origin);  // ← 关键：steer
```

`renderCronFireXml`（`tools/cron/cron-fire-xml.ts:19-36`）把原始 prompt 包进信封：

```
<cron-fire jobId="..." cron="..." recurring="true" coalescedCount="N" stale="true|false">
<prompt>
（模型当初设置的 prompt 原文）
</prompt>
</cron-fire>
```

### 1.4 注入：steer → user-role 消息 → LLM 请求

`steer`（`agent/turn/index.ts:182-199`）不是直接塞上下文，而是**启动或缓冲一个 turn**：

```ts
// turn/index.ts:194-198
if (this.activeTurn || this.agent.fullCompaction.isCompacting) {
  this.steerBuffer.push({ input: gated, origin });   // 缓冲，返回 null
  return null;
}
return this.launch(gated, origin);                    // 启动新 turn
```

- 空闲时：`launch` → `turnWorker` → `runOneTurn` → `appendUserMessage(resolvedInput, origin)`（`:599`），`<cron-fire>` 信封作为 **user-role 消息**进 history；
- 忙时：进 `steerBuffer`，在 `runStepLoop` 的 `beforeStep` hook（`:865-877`）或 `shouldContinueAfterStop`（`:885-901`）处 `flushSteerBuffer`（`:352-366`）排入上下文，模型**下一步就能看到**。

最终 `context.messages` 投影发给 LLM（`turn/index.ts:840` `buildMessages: () => this.agent.context.messages`）。

### 1.5 对 agent 行为的影响

模型在下一轮请求中看到 `<cron-fire>` 信封 + 自己的原始 prompt（如"检查后台子 agent 状态"），就会执行对应的 SOP 步骤。工具文档明确告诉模型如何解读（`cron-create.md:46`）：`coalescedCount > 1` = "错过了若干次检查，只看最新状态即可"；`stale="true"` = "这是最后一次投递"。

---

## 2. 研究问题二：fired 的两种形态（fresh turn vs steer buffer）

证据在 `turn/index.ts:194-198`（steer 的缓冲分支）和 `manager.ts:458-464`（telemetry 区分两者）：

```ts
// manager.ts:458-464
const turnId = this.agent.turn.steer(content, origin);
this.agent.telemetry.track(CRON_FIRED, {
  ...
  buffered: turnId === null,   // ← null 即"被缓冲"
});
```

| 形态 | 触发条件 | 路径 | 结果 |
|------|---------|------|------|
| **fired into a fresh turn** | 会话空闲（无 active turn） | `steer` → `launch`（turn/index.ts:205）→ `turnWorker` → `runOneTurn` | 立即启动新 turn，`turnId` 非 null，`buffered: false` |
| **fired into a steer buffer** | 有 active turn / 正在手动压缩 | `steerBuffer.push`（turn/index.ts:195）→ 返回 null | 提醒排队，`buffered: true`；等当前 turn 的 `beforeStep` 或 `shouldContinueAfterStop` 时 flush（`:874`、`:887`） |

**为什么要有两种**：LLM 请求是一次性的——如果 fire 发生在请求已发出、turn 在跑的时候，直接塞上下文没有意义（模型看不到中间变化）。所以要么等 turn 结束/步骤边界再注入，要么启动一个新 turn。缓冲语义让"提醒不丢、不错位"。

**steer 是什么**：`agent.turn.steer(...)` 是 agent 运行时的"程序化注入输入"入口（区别于用户的 `prompt()`）。除了 cron，后台任务通知（background/index.ts:795）、用户中断、子 agent 完成都走它。`PromptOrigin` 标签（见 Q6）让 UI/重放层知道这条消息是"系统注入"而非真实用户输入。`steer` 对模型的呈现和 `prompt` 完全一样——都是 user-role 消息。

---

## 3. 研究问题三：scheduledNotificationKeys 去重机制

### 3.1 两个 Set

`agent/background/index.ts:270-271`：

```ts
private readonly scheduledNotificationKeys = new Set<string>();
private readonly deliveredNotificationKeys = new Set<string>();
```

key 的构成（`:1062-1064`）：

```ts
function notificationKey(origin: BackgroundTaskOrigin): string {
  return `${origin.taskId}\0${origin.status}\0${origin.notificationId}`;
}
```

即 `taskId + 状态 + notificationId`（notificationId = `task:<taskId>:<status>`，`:815`）——**同一个任务同一种状态只允许一个通知**。

### 3.2 去重流程

`buildBackgroundTaskNotificationContext`（`:806-846`）在构造通知前检查：

```ts
// background/index.ts:817-821
const key = notificationKey(origin);
if (this.scheduledNotificationKeys.has(key)) return;   // 已排期过 → 不发
if (this.deliveredNotificationKeys.has(key)) return;   // 已进过上下文 → 不发
this.scheduledNotificationKeys.add(key);               // 登记后继续
```

而 `deliveredNotificationKeys` 的填充点在 `ContextMemory.pushHistory`（`agent/context/index.ts:794-796`）：

```ts
if (message.origin?.kind === 'background_task') {
  this.agent.background.markDeliveredNotification(message.origin);
}
```

即**通知消息真正落进上下文历史的那一刻**，才标记为 delivered（`:863-865`）。

### 3.3 为什么需要去重

同一任务的同一终态通知有多个触发来源：

1. `fireTerminalEffects`（`:278-283`）——任务正常结束时的实时通知；
2. `restoreBa
ckgroundTaskNotifications` / `restoreBackgroundTaskNotification`（`:785-804`）——会话恢复时对已终态任务补发通知；
3. `markLoadedTasksLost`（`:665-683`）——进程崩溃后重启，把 running 重分类为 lost 也会通知。

没有去重，恢复会话时同一个"任务完成/失败"提醒会被注入多次，模型会重复接管/重复检查。去重保证 **"子 agent 完成 → 主 agent 被提醒"恰好一次**。

### 3.4 与"心跳检查"SOP 的关系

去重是事件驱动的单次保证：**完成通知只来一次**。这意味着 SOP 里"等子 agent 结果"这一步不会被重复提醒打断。但注意：去重**不阻止模型自己用 CronCreate 安排周期检查**——那是时间驱动的、模型自主的轮询节奏，两者互补（事件驱动负责终态，时间驱动负责"没终态时定期看一眼"）。

---

## 4. 研究问题四：后台任务与 scheduled reminder 的关系

### 4.1 后台任务生命周期 → 通知送达主 agent

`Agent` 工具 `run_in_background=true` spawn 的子 agent 走 `BackgroundManager.registerTask`（`tools/builtin/collaboration/agent.ts:249-256`）：

```ts
taskId = this.backgroundManager.registerTask(
  new AgentBackgroundTask(handle, args.description, this.subagentHost, controller),
  {
    detached: runInBackground,                       // true=后台
    timeoutMs: this.subagentTimeoutMs ?? DEFAULT_SUBAGENT_TIMEOUT_MS,  // 默认2小时
    signal: runInBackground ? undefined : signal,
  },
);
```

`AgentBackgroundTask.start`（`agent/background/agent-task.ts:33-56`）等 `handle.completion`：子 agent 正常结束 → `settle({ status: 'completed' })`；异常 → `failed`；被 abort → `killed`。

随后 `runTaskLifecycle` → `finalizeTask`（background/index.ts:993-1015）→ `fireTerminalEffects`（`:278-283`）→ `notifyBackgroundTask`（`:792-797`）：

```ts
private async notifyBackgroundTask(info: BackgroundTaskInfo): Promise<void> {
  const context = await this.buildBackgroundTaskNotificationContext(info);
  if (context === undefined) return;                // 去重/抑制命中则不发
  this.agent.turn.steer(context.content, context.origin);   // ← 送达主 agent
  this.fireNotificationHook(context.notification);
}
```

通知体是 `<notification>` XML（`renderNotificationXml`，`agent/context/notification-xml.ts:26-49`），其中对 agent 类任务附带 `agent_id` 属性和恢复指引（background/index.ts:1080-1086）：

```
To recover or continue this subagent, call Agent(resume="<agentId>", prompt="Pick up where you left off; ...").
Use agent_id, NOT source_id / task_id ...
```

### 4.2 超时路径

超时不是 cron，是 `BackgroundManager` 的**每任务 deadline 定时器**：`timeoutOutcome(timeoutMs, ...)`（`:899`）+ `Promise.race`（`:904-909`）→ `settlementForOutcome` 返回 `timed_out`（`:946-991`）→ 同样走 `finalizeTask` → 通知（status=`timed_out`）。默认值 `DEFAULT_SUBAGENT_TIMEOUT_MS = 2 * 60 * 60 * 1000`（2 小时，`session/subagent-host.ts:38`），可用 `KIMI_SUBAGENT_TIMEOUT_MS` 或配置覆盖（`:50-60`）。

### 4.3 suppressNotifications 字段何时用

字段是 `terminalNotificationSuppressed`（`agent/background/task.ts:41-42`，ManagedTask 上见 index.ts:106-107）。核心消费点 `isTerminalNotificationSuppressed`（background/index.ts:867-872）在 `buildBackgroundTaskNotificationContext` 开头检查（`:810`）——命中则**整个通知构造直接返回 undefined**。

最典型的使用场景：`drainChildBackgroundTasks`（`session/subagent-host.ts:515-533`）——子 agent 收尾时把所有子任务的终态通知全部抑制：

```ts
private async suppressChildTaskNotifications(child: Agent): Promise<void> {
  for (const task of child.background.list(false)) {
    await child.background.suppressTerminalNotification(task.taskId);
  }
}
```

注释解释了原因（`:505-513`）：子 agent 自己完成后，若它的内部后台任务再发通知，会 `steer` 出一个新 turn 到**已经结束的子 agent 上**（steer 降级为 launch），跑一个没人看的孤儿 turn。抑制让"子任务的终态通知"不打扰已收尾的父链。**这正是"通知该发给谁"的边界控制**：后台任务的通知发向它注册时的 agent，而非其子任务。

---

## 5. 研究问题五：stale 语义（7 天过期）

### 5.1 阈值与判断

`agent/cron/manager.ts:77`：

```ts
const STALE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;
```

`isStale`（`:410-415`）：

```ts
if (process.env['KIMI_CRON_NO_STALE'] === '1') return false;  // bench 开关
if (task.recurring === false) return false;   // one-shot 永不 stale
const age = this.clocks.wallNow() - task.createdAt;
return Number.isFinite(age) && age >= STALE_THRESHOLD_MS;
```

判断基准是 **`createdAt`**（创建时刻），与最近一次 fire 无关——注释（`:67-76`）说"7 天 = '这个任务被遗忘'的墙钟窗口，希望 LLM 注意到；数字与用户文档中的自动过期节奏一致"。

### 5.2 stale fire 的完整行为

`handleFire`（`:434-476`）中：

1. `stale = this.isStale(task)` → 放进 `CronJobOrigin.stale` → 渲染成 `<cron-fire ... stale="true">` 信封属性；
2. **照常 fire 一次**（这是最后一次投递）；
3. 若 recurring 且 stale：`this.removeTasks([task.id])` + `emitDeleted`（`:472-475`）——**投递完立刻删除任务**，下一个 tick 经 `source()` 取列表时已不存在，不再触发。

工具文档对模型的承诺（`cron-create.md:48-55`）：stale 是"最后一次投递"的信号；若还要，重新调 `CronCreate` 重置 `createdAt` 开启新 7 天窗口。

### 5.3 与 reminder fired 的关系

stale 不是独立机制，是 **recurring fire 的终止条件**：防止"一个长会话里每个 multi-day cron prompt 被无限期反复注入"。7 天窗口 + coalescedCount 组合：离线多天 → 恢复时一次 fire 带 `coalescedCount=N` + `stale=true`，模型一眼看出"错过 N 次且这是最后一次"。`handleMissed`（`:497-511`，origin kind=`cron_missed`）是预留的"离线错过横幅"入口，目前**框架未接线**（注释 `:478-495` 明说）。

---

## 6. 研究问题六：system-reminder 注入机制

### 6.1 两条注入路径（重要区分）

**路径 A：`appendSystemReminder`**（`agent/context/index.ts:97-105`）——显式 `<system-reminder>` 包装：

```ts
appendSystemReminder(content: string, origin: PromptOrigin): void {
  const text = `<system-reminder>\n${content.trim()}\n</system-reminder>`;
  this.appendMessage({ role: 'user', content: [{ type: 'text', text }], toolCalls: [], origin });
}
```

使用者：压缩省略标记（`agent/compaction/handoff.ts:333-339`，`<system-reminder>` 告知模型"中间消息被省略"）、图片压缩说明（context/index.ts:86）、压缩后后台任务状态重注入（`agent/injection/manager.ts:78-85`，origin=`{kind:'injection', variant:'background_task_status'}`）。

**路径 B：steer → appendUserMessage**（cron fire / 后台通知）——不加 `<system-reminder>` 包装，直接塞 `<cron-fire>` / `<notification>` 信封作为 user-role 消息（turn/index.ts:599 → appendUserMessage）。

两条路径殊途同归：**都是 user-role 消息进入 history，最终出现在发给 LLM 的请求里**。区别在于信封标签（`<system-reminder>` vs `<cron-fire>` vs `<notification>`）和 origin 标签——模型通过标签区分"系统提示"和"闹钟触发"和"后台事件"。

### 6.2 PromptOrigin 全集

`agent/context/types.ts:90-102`：

```ts
export type PromptOrigin =
  | UserPromptOrigin            // {kind:'user'}
  | SkillActivationOrigin       // {kind:'skill_activation', activationId, skillName, trigger:'user-slash'|'model-tool'|'nested-skill', ...}
  | PluginCommandOrigin         // {kind:'plugin_command', ...}
  | InjectionOrigin             // {kind:'injection', variant:string} —— 用户不可见，重放跳过
  | ShellCommandOrigin          // {kind:'shell_command', phase:'input'|'output'}
  | CompactionSummaryOrigin     // {kind:'compaction_summary'}
  | SystemTriggerOrigin         // {kind:'system_trigger', name:string} —— goal_continuation / subagent / stop_hook / btw
  | BackgroundTaskOrigin        // {kind:'background_task', taskId, status, notificationId}
  | CronJobOrigin               // {kind:'cron_job', jobId, cron, recurring, coalescedCount, stale}
  | CronMissedOrigin            // {kind:'cron_missed', count}
  | HookResultOrigin            // {kind:'hook_result', event, blocked?}
  | RetryOrigin;                // {kind:'retry', trigger?}
```

origin 的消费者主要是 **UI/重放/记录层**（决定一条消息是否显示、可否撤销），不是模型——模型只见消息文本。例如 `injection` 在 undo 时被跳过（context/index.ts:266）、重放/转录时隐藏（injectAndNotify 注释 `:107-114`）。

### 6.3 注入时序保障（deferredMessages）

`appendMessage`（context/index.ts:764-786）有个关键保护：**若存在未闭合的工具调用交换（open tool exchange），新消息先进 `deferredMessages`**，等最后一个 tool result 回来（`flushDeferredMessagesIfToolExchangeClosed`，`:776-782`）才落 history。这保证提醒永远不会插进"assistant 工具调用 → tool 结果"中间——LLM 请求里不会出现悬空提醒。

### 6.4 LLM 怎么"看到"

每 step 构建请求 `buildMessages: () => this.agent.context.messages`（turn/index.ts:840）→ `ContextMemory.project`（context/index.ts:452-473）→ 投影为 wire 消息发给 provider。所以提醒在**下一个 LLM 请求**里必然可见，配合 `shouldContinueAfterStop` 的 `continue: true`（`:901`）确保模型有机会对这个提醒做出反应后才结束 turn。

---

## 7. 研究问题七：与 Agent 工具（spawn 子 agent）的联动

### 7.1 spawn 全链路

`AgentTool`（`tools/builtin/collaboration/agent.ts:113`）：

1. `subagentHost.spawn(...)`（`session/subagent-host.ts:166-191`）创建子 agent 实例；
2. `backgroundManager.registerTask(new AgentBackgroundTask(...), { detached: runInBackground, timeoutMs })`（agent.ts:249-256）；
3. 后台模式立即返回（agent.ts:274-283），返回文本明确告知模型（`:340-353`）：

```
automatic_notification: true
next_step: The completion arrives automatically in a later turn — do NOT wait, poll, or call TaskOutput on it; continue with other work or hand back to the user.
resume_hint: To continue or recover this same subagent later, call Agent(resume="<agentId>", ...)
```

即**spawn 返回的那一刻，系统就告诉模型"不用轮询，完成会自动通知你"**——这是"心跳替代"的声明：模型被教育成"别自己循环查，等事件"。

### 7.2 完成/超时怎么提醒主 agent

子 agent 完成 → `AgentBackgroundTask.start` settle（agent-task.ts:44-46）→ `finalizeTask` → `notifyBackgroundTask` → **steer `<notification>` 给主 agent**（见第 4 节）。通知 body 带 `agent_id` 与 `Agent(resume=...)` 恢复指引（background/index.ts:1080-1086），主 agent 看到即可决定：继续、resume、还是接管。

### 7.3 诚实结论：kimi code **没有内置"spawn 后 60 秒心跳"**

全仓 grep `heartbeat` 只命中 cron clock 的锁心跳注释（`tools/cron/clock.ts:14-25`），**没有 agent 级心跳定时器**。kimi code 提供的时序保证是：

- **事件驱动**：后台子 agent 完成/失败/超时 → 自动通知（恰好一次，去重保证）——"终态必达"；
- **时间驱动（可自组装）**：模型用 `CronCreate` 给自己安排周期/一次性提醒（如 `*/1 * * * *` 每分钟或 one-shot N 分钟后检查子 agent 状态）——"没终态也要定期看一眼"；
- **超时兜底**：子 agent 默认 2 小时强制超时（`DEFAULT_SUBAGENT_TIMEOUT_MS`，subagent-host.ts:38）→ `timed_out` 通知。

所以用户观察到的"spawn 大脑子 agent 后 60s 心跳检查"，在 kimi code 机制坐标系里的实现方式应当是：**主 agent 用 `CronCreate` 安排一个约 60 秒后的 one-shot（或周期）提醒，到点 `<cron-fire>` 注入，模型醒来执行 `TaskList`/`TaskOutput` 检查后台子 agent**。60 秒这个数字来自 SOP 文档（mypi 侧），不是 kimi code 常量——源码里没有任何 60s 心跳常量（grep `60_000`/`60 * 1000` 只命中 cron 分钟换算和 approval TTL，见第 9 节）。

---

## 8. 对 mypi 的启示

mypi computer-use 的 SOP"spawn 大脑子 agent → 60s 心跳 → 超时接管"与 kimi code 机制的对照：

| mypi SOP 步骤 | kimi code 对应机制 | 可借鉴 |
|--------------|-------------------|--------|
| 第 2 步 spawn 大脑子 agent | `Agent` 工具 `run_in_background=true` + `AgentBackgroundTask` | spawn 返回值里应包含 `automatic_notification: true` + `resume_hint`，教育调用方"不要轮询，等通知" |
| 第 3 步 60s 心跳 | 无内置；用 `CronCreate` 自我安排 one-shot/recurring 提醒，`<cron-fire>` 到点注入 | mypi 的 SOP 文档应写明心跳由 **CronCreate 自安排** 而非轮询；提示模型 `coalescedCount>1` 时"只看最新状态" |
| 超时接管 | `timeoutMs`（默认 2h）→ `timed_out` 通知 + `Agent(resume=agentId)` 恢复指引 | 通知 body 附 `agent_id`（非 task_id）+ 明确 resume 参数，是"接管"的操作面；mypi 接管提示可照搬此格式 |

**具体可借鉴点**：

1. **去重防重**：mypi 若自己实现心跳提醒，抄 `scheduledNotificationKeys`（scheduled + delivered 双 Set）模式——同一 taskId+status 只发一次，且**消息真正落上下文才标记 delivered**，防恢复会话重复注入。
2. **信封化注入**：提醒以结构化 XML 信封（`<cron-fire>`/`<notification>`）进上下文，属性携带元数据（jobId/coalescedCount/stale、taskId/status/agent_id），LLM 可解析；mypi 的 SOP 提醒也应结构化而非纯文本。
3. **空闲门控**：fire 只在无活动 turn 时注入，有 turn 则缓冲到步骤边界——mypi 的 `goal_runtime` 若要注入外部事件，也应等 turn 空闲/边界，绝不插进工具交换中间。
4. **缓冲 + 继续信号**：steer 缓冲 + `shouldContinueAfterStop` 返回 `continue: true` 的组合，保证提醒注入后模型**必须有一轮机会响应**才结束 turn——mypi 的"心跳检查"触发后应确保不是"注入完就停"，而是"注入 → 模型执行检查 → 结果回传"。
5. **子 agent 无 cron**（`agent/index.ts:248`：`this.cron = this.type === 'sub' ? null : new CronManager(this)`）：**cron 只有主 agent 有**。mypi 若让"大脑子 agent"也做定时检查，需注意大脑子 agent 作为 subagent 类型时**拿不到 CronCreate**——心跳应由主 agent 层安排，或给大脑子 agent 单独开主 agent 类型的会话。
6. **7 天 stale**：提醒任务要有自过期（stale + 最后投递 + 自动删除），mypi 的周期 SOP 提醒应设置过期窗口，防止会话长期挂机后任务无限堆积。

---

## 9b. 前端显示："Scheduled reminder fired"是什么（2026-08-05 补充）

> 用户实测：TUI 前端确实显示 **"Scheduled reminder fired"** 文本，问这是不是某个 skill。**不是 skill——是 cron 机制的 TUI 前端显示组件**（`apps/kimi-code/src/tui/components/messages/cron-message.ts`），本文补充该层的源码证据（原存疑点 2 已解决）。

### 组件定义

`apps/kimi-code/src/tui/components/messages/cron-message.ts`（`CronMessageComponent`）：

```ts
// cron-message.ts:21-27
const missed = data.missedCount !== undefined;
this.title = missed ? 'Missed scheduled reminders' : 'Scheduled reminder fired';
this.detail = cronDetail(data);
```

- **标题**：正常触发 = "Scheduled reminder fired"；有遗漏 = "Missed scheduled reminders"
- **颜色**：`stale === true || missed` → warning（黄）；否则 accent（主题色）（`:39`）
- **详情**（`cronDetail`，`:71-84`）拼接：`cron 表达式 | job <id> | one-shot | N fires coalesced | N missed | final delivery`

### 前端消息来源

TUI 消费 agent-core 发出的 `cron.fired` 事件（`agent/cron/manager.ts:454`）→ 渲染成 `CronMessageComponent`。数据流：

```
CronScheduler 到点 → CronManager.handleFire → steer(<cron-fire> 信封)
    → agent-core emitEvent({type:'cron.fired'}) → TUI CronMessageComponent 渲染
    → 同时信封进 LLM 上下文（user-role 消息）→ 模型按 prompt 继续 SOP
```

### 与 mypi 的关系

**前端出现 "Scheduled reminder fired" = 有 CronCreate 任务到点触发了**。它和"spawn 大脑子 agent"无绑定关系——谁用 `CronCreate` 安排了任务，谁到点就会看到这条显示。mypi 的心跳设计（2026-08-05 用户拍板）：**主路径 = 事件驱动通知（子 agent 终态 `<notification>` 即达，零延迟）**，cron one-shot 60s 只作**兜底探测静默失效**（cron 5 字段无秒，60s 即分钟级下限）——**这条显示 = 兜底心跳被唤醒的可见证据**。

---

## 9. 未解决 / 存疑点（诚实标注）

1. **60s 心跳无源码证据**：kimi code 源码中不存在"spawn 后 60 秒心跳"的内置常量或定时器（grep `heartbeat`/`60_000` 无相关命中）。该节奏只存在于 mypi SOP 文档层，实现需依赖 CronCreate 或自定义。若用户观察到的是其他路径（如 CLI 宿主层的轮询），需在 `packages/cli`（agent-core 之外）进一步排查——本文未展开。
2. **cron.fired 事件的宿主消费方**：已确认 TUI 前端 `CronMessageComponent`（`apps/kimi-code/src/tui/components/messages/cron-message.ts`）消费 `cron.fired` 渲染 "Scheduled reminder fired" 显示（见 §9b）。web 端 `agentEventProjector.ts:1358` 也有投影。CLI 非 TUI 形态的消费方未逐一验证。
3. **steerBuffer 的完整冲刷点**：`flushSteerBuffer` 在 `beforeStep`、`shouldContinueAfterStop`、`onCompactionFinished`（turn/index.ts:377-385）三处调用，`beforeStep` 与 `shouldContinueAfterStop` 在同一 turn 内是否有重复冲刷风险未深究（代码注释表明设计上允许，但边界场景未逐一验证）。
4. **background 通知的去重与恢复竞态**：`scheduledNotificationKeys` 与 `deliveredNotificationKeys` 在"恢复会话 + 实时通知同时到达"的竞态下，理论上有重复注入窗口（`markDeliveredNotification` 在 pushHistory 之后才标记），源码注释未明确说明该竞态，本文按代码现状描述。
5. **`KIMI_CRON_MANUAL_TICK` / SIGUSR1 手动 tick**（manager.ts:567-585）：bench/测试专用，Windows 平台跳过（`process.platform === 'win32'` return），生产路径不涉及。

---

## 附：研究过程关键文件清单

| 文件 | 作用 |
|------|------|
| `agent/cron/manager.ts` | fire→steer 翻译、stale 判断、持久化镜像 |
| `tools/cron/scheduler.ts` | 1s 轮询、空闲门控、coalescedCount、jitter 后投递 |
| `tools/cron/cron-create.ts` + `cron-create.md` | CronCreate 工具 + 面向模型的机制文档 |
| `tools/cron/cron-fire-xml.ts` | `<cron-fire>` 信封渲染 |
| `tools/cron/jitter.ts` | 防羊群抖动（recurring 前移 ≤10% 周期/15min；one-shot 仅 :00/:30 提前 ≤90s） |
| `agent/background/index.ts` | 后台任务生命周期、通知去重、suppress |
| `agent/background/task.ts` + `agent-task.ts` | 任务类型定义、subagent 任务 |
| `agent/turn/index.ts` | steer/launch/buffer、flush 时机 |
| `agent/context/index.ts` + `types.ts` | appendSystemReminder、PromptOrigin 全集 |
| `agent/injection/manager.ts` | 压缩后后台任务重注入 |
| `session/subagent-host.ts` | subagent spawn/resume、2h 默认超时、drain 抑制 |
| `tools/builtin/collaboration/agent.ts` | Agent 工具（run_in_background、通知声明） |
| `agent/compaction/handoff.ts` | `<system-reminder>` 省略标记包装 |
| `agent/context/notification-xml.ts` | `<notification>` 信封渲染 |
| `apps/kimi-code/src/tui/components/messages/cron-message.ts` | TUI "Scheduled reminder fired" 显示组件（§9b） |
| `apps/kimi-web/src/api/daemon/agentEventProjector.ts` | web 端 cron.fired 事件投影（:1358） |
