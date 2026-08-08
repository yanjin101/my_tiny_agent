> 创建日期: 2026-08-06 22:07
> 场景: 研究 kimi code cron 定时机制的底层实现成本，回答"用独立 stdio MCP server 平替 kimi cron（主体 agent 定时监督/控制客体 agent 场景）是否性能打折"；为 mypi computer-use 的"watchdog 做成 MCP server"架构决策提供依据

# kimi cron vs stdio MCP 平替：性能对比研究报告

> 源码根：`D:/learn/agent/kimi-code/packages/`（`agent-core/` = 旧架构 v1，`agent-core-v2/` = 新架构 v2）
> 前置阅读：`2026-08-05-2141-kimi-scheduled-reminder.md`（cron 三层机制与生命周期）。本文只补"性能/成本对比"这一块，不复述机制本身。
> 所有结论带 `文件:行号` 证据；没有源码证据的推断明确标注"推断"。

## 0. 一句话结论

**MCP 平替不存在"性能打折"，但存在"能力不对称"——关键看主体 agent 空闲时要不要被定时唤醒：**

- cron 机制的**调度层**（1 秒轮询 + 到点计算）成本几乎为零，MCP server 自带的定时器完全能平替，且把"判停滞"从"让 LLM 每轮检查"变成"watchdog 确定性代码判断"反而更省（省 LLM token、省时延）；
- cron 机制的**真正成本**是"每次 fire = 唤醒一次 LLM turn"（空闲时 ≥1 次 LLM API 调用）——MCP 主动查询是本地 IPC 毫秒级、零 LLM 增量，**这一层 MCP 显著更便宜**；
- 但 cron 有一个 MCP **无法低成本复制**的特性：**空闲时强制唤醒模型 + 注入信封保证被响应**（turn steer）。MCP 协议下 server 无法主动给模型发消息（kimi 的 MCP client 也没有把 server 通知接进模型上下文）。

**因此**：如果监督要求"主体 agent 长时间空闲时也会被定时叫醒检查"，纯 MCP 平替是**能力缺失（不是性能打折，是做不到）**，必须保留一个唤醒源（低频 kimi cron 最小 fire，或壳层驱动主体 agent 周期 prompt）。如果主体 agent 本身保持活跃（每轮 workflow 都驱动它），MCP 平替**性能无损且更优**。推荐混合架构：watchdog/MCP server 承担全部判停滞（确定性、零 LLM 成本），kimi cron 只保留"到点唤醒 → 调用 MCP 查询工具"的最小 fire。

```mermaid
flowchart LR
    A[kimi cron 机制] --> B[调度层<br/>1s tick + 到期判断]
    A --> C[注入层<br/>fire → steer → 新 LLM turn]
    D[stdio MCP server 平替] --> E[watchdog 自带定时器<br/>等价于调度层]
    D --> F[查询型工具<br/>agent 主动 callTool]
    G[无法平替的能力] --> H[空闲唤醒 + 强制注入<br/>turn steer 上下文注入]

    style B fill:#2e7d32
    style E fill:#2e7d32
    style C fill:#b71c1c
    style F fill:#1565c0
    style G fill:#b71c1c
    style H fill:#b71c1c
```

---

## 1. cron 运行时成本分解

cron 的运行时成本分三层，逐层拆（本节只讲"花多少 CPU/内存/时间"，LLM 链路放第 2 节）：

| 层 | 做什么 | 成本量级 | 位置 |
|----|--------|---------|------|
| 调度层 | 每秒 tick 一次，判断"到点了没" | ≈0（微秒级） | v1 `tools/cron/scheduler.ts` / v2 `session/cron/sessionCronServiceImpl.ts` |
| fire 层 | 到点后组装 `<cron-fire>` 信封 + 调 steer | ≈0（同步、微秒级） | v1 `agent/cron/manager.ts:434` |
| 注入层 | 启动/合并一个 LLM turn | **秒级 + token 计费** | v1 `agent/turn/index.ts:182` / v2 `agent/prompt/promptService.ts:166` |

### 1.1 调度层：1 秒一次 `setInterval`，unref 不拖事件循环

**轮询间隔 = 1000ms（1 秒），两代架构一致**：

```ts
// v1 tools/cron/scheduler.ts:148
const DEFAULT_POLL_INTERVAL_MS = 1_000;
// v1 tools/cron/scheduler.ts:433-438 —— 定时器本体 + unref
const handle = setInterval(tick, interval);
if (typeof handle === 'object' && handle !== null && 'unref' in handle) {
  (handle as { unref: () => void }).unref();   // 不拖住事件循环（进程退出不被它拦住）
}
```
```ts
// v2 session/cron/sessionCronServiceImpl.ts:74, 294 —— 同样 1s，同样 unref
const DEFAULT_POLL_INTERVAL_MS = 1_000;
this.timer.cancelAndSet(() => { void this.tick(); }, interval);
// v2 _base/utils/timer.ts:25-31 —— IntervalTimer 内部同样对 handle unref
```

**每次 tick 干什么**（v1 `scheduler.ts:278-423`）：
1. 先查两个闸门：`isKilled()`（环境变量关 cron）和 `isIdle()`（会话是否有活动 turn）——不满足直接 return（`:279-280`）；
2. 取任务列表 `source()`（就是内存里的 store，v1 `manager.ts:174` 接的是 `() => this.store.list()`）；
3. 逐个任务：cron 表达式**有缓存**（`parsedCache`，`scheduler.ts:172`，同一表达式只解析一次）→ 算下次触发时间（含 jitter 抖动，`computeJitteredNext`）→ 未到点 continue；
4. 到点才 `onFire`（`:349`，同步调用）。

tick 本身的 CPU 成本：一个 1 秒定时器回调 + 遍历几十个对象 + 一次加法级运算——**可以忽略不计**，这就是"轮询"的全部开销。每秒一次的空转对 CPU 的影响趋近于零。

**常驻内存**（一个 cron job 占多少）：
- 任务对象本身：`{ id, cron 表达式字符串, prompt 字符串(≤8KiB), createdAt, lastFiredAt, recurring }`（v1 `tools/cron/types.ts`），几百字节到 ~1KB；
- `parsedCache`：每个唯一表达式一个解析结果（一次解析完缓存，`scheduler.ts:172,197-203`）——表达式通常就一行，几十字节；
- `lastSeenAt` 游标 map：每个任务一个数字。

**会话级上限 50 个任务**（v1 `tools/cron/cron-create.ts:53`，`MAX_CRON_JOBS_PER_SESSION`），所以调度层全部内存合计算百 KB 顶天，而且**只存在于主 agent 进程内**——subagent 根本没有 cron（v1 `agent/index.ts:248`：`this.cron = this.type === 'sub' ? null : new CronManager(this)`）。

### 1.2 fire 层：同步组装 + 调用，微秒级

到点后（v1 `manager.ts:434-476`）：
- 判断 stale（7 天过期）、组 `CronJobOrigin`、把模型当初设置的 prompt 包进 `<cron-fire>` XML 信封（`renderCronFireXml`）；
- 发一个 `cron.fired` 事件给前端显示；
- 调 `agent.turn.steer(content, origin)`（`:458`）——**同步返回，fire-and-forget**（scheduler 注释 `scheduler.ts:35`："onFire is synchronous (the manager's steer is fire-and-forget)"）。

这一层没有任何 I/O 等待，纯对象组装 + 函数调用，微秒级。**真正的成本不在调度也不在 fire，而在 fire 之后的 LLM turn**。

### 1.3 小结：cron 机制本身（不含 LLM）≈ 免费

"定时轮询 + 到点判定"这套东西在 kimi code 里的实现就是**一个 unref 的 1 秒 setInterval + 每 tick 一次几十个对象的遍历**。如果有人说"MCP 平替 cron 是为了省掉 1 秒轮询的 CPU"，那是误解——轮询本身就几乎没有成本。MCP 平替省的不是这个。

---

## 2. cron fire → LLM turn 链路成本

### 2.1 fire 后必然进 LLM turn（空闲时 = 新 turn = ≥1 次 LLM API 调用）

v1 的完整链路：

```
handleFire (manager.ts:434)
  → agent.turn.steer(content, origin) (manager.ts:458)
    → 空闲：launch() (turn/index.ts:198,205)
    → 忙：steerBuffer.push() (turn/index.ts:195)，返回 null（被缓冲）
  launch → turnWorker (turn/index.ts:400) → runOneTurn (turn/index.ts:567)
    → appendUserMessage(<cron-fire>信封) (turn/index.ts:599)
    → runStepLoop (turn/index.ts:808) → while(true) runTurn(...) (turn/index.ts:836)
      → runTurn 内调用 this.agent.llm —— 一次真实的 LLM API 请求
```

关键证据：

- **空闲时 fire = 启动一个全新 turn**：`steer`（`turn/index.ts:182-199`）在无活动 turn 时直接 `return this.launch(gated, origin)`；`launch` 创建 `turnWorker` promise（`:233-247`）；`turnWorker` → `runOneTurn` → `runStepLoop` 的 `while (true)` 循环里每次迭代 `runTurn(...)`（`:836`），`runTurn` 的入参就有 `llm: this.agent.llm`——**跑 turn 就是发 LLM 请求**。所以空闲 fire 的最低成本 = **1 次完整 LLM API 往返**（可能多步，如果模型决定调工具）。

- **忙时 fire = 缓冲后并入现有 turn，不新增独立调用，但 turn 会被续一轮保证响应**：
  - `steer` 在有活动 turn / 正在压缩时进 `steerBuffer`（`turn/index.ts:194-197`）；
  - 冲刷点：每步开始前 `beforeStep`（`:874`）和 turn 要结束时 `shouldContinueAfterStop`（`:887`）；
  - `shouldContinueAfterStop` 里：**如果冲刷了 steered 消息，就 `return { continue: true }`**（`turn/index.ts:901`）——模型必须再多跑一轮来响应这个信封，turn 不会在注入后立刻结束。

- **忙碌门控在调度器层**：`isIdle()` = `!agent.turn.hasActiveTurn`（v1 `manager.ts:175`），不空闲连 fire 都不发，等空闲的下一个 tick 再发，`coalescedCount` 记录"睡过头合并了几次理想触发"（`scheduler.ts:337-344`）。

v2 的链路等价（注意一个差异——v2 忙时直接跳过 fire，不是缓冲）：

```
deliverFire (sessionCronServiceImpl.ts:455)
  → promptService.inject(<cron-fire> 信封) (sessionCronServiceImpl.ts:487)
    → loop.enqueue(SteerStepRequest) (promptService.ts:166-171)
      → admission='activeOrNewTurn' (promptStepRequests.ts:89-93)
        → 无活动 turn：createAndQueueTurn() → 新 turn → LLM 调用
        → 有活动 turn：assignStep() → merge 进现有 turn（不新增 LLM 调用）
        (loopService.ts:210-213)
```

v2 的 tick 门控是 `if (loop.status().state === 'running') return;`（`sessionCronServiceImpl.ts:319`）——**loop 正在跑时整个 tick 直接返回，不 fire**，等空闲后的下一次 tick 再 fire（coalescedCount 照常累计）。v1 是"忙时也 fire 但缓冲"，v2 是"忙时干脆不 fire"——对成本结论没有影响，两种都是"不插进正在跑的 turn 中间"。

### 2.2 结论：cron 每分钟 fire = 每分钟一次 LLM 调用，这是 cron 的"监督税"

把上面的证据翻译成大白话：

> kimi 的 cron 到点后，**不是**"悄悄记一笔，等模型下次有空再看"，而是**主动把 `<cron-fire>` 信封塞进 LLM 上下文并（必要时）启动一个新 turn，且保证模型至少响应一轮**。所以一个"每分钟检查一次"的 cron，就是**每分钟烧一次 LLM API 调用**——即使这次检查结果"一切正常，没有停滞"，这次唤醒的 turn 也已经花掉了输入 token 和秒级时延。

这正是"主动 fire 注入"的本质：**唤醒是强制的、消耗 LLM 的**。它是 cron 的能力（空闲也会被叫醒），也是 cron 的成本（每次唤醒都要付 LLM 的钱和时延）。

---

## 3. MCP 平替对比

### 3.1 先厘清：MCP server 是什么，能做什么

- **MCP（Model Context Protocol）**：模型和工具之间的标准协议。stdio 形态 = client 侧 `spawn` 一个子进程，用 stdin/stdout 传 JSON-RPC 消息。kimi code 内置了完整客户端：`agent-core/src/mcp/client-stdio.ts`（官方 `@modelcontextprotocol/sdk` 的 `StdioClientTransport` + `Client`，`client-stdio.ts:5-6,65-71`），工具调用 = `client.callTool(...)`（`client-stdio.ts:155-163`）。
- **关键协议事实**：MCP 是**请求-响应式**（client 问、server 答）。server → client 只有 logging / progress 这类**通知**（不进模型上下文）。我全量搜了 kimi 的 MCP client 实现（`agent-core/src/mcp/`），**没有任何"把 server 通知转成 steer / 塞进模型上下文"的代码**——MCP 在 kimi 里就是纯工具调用面。
- 大白话推论：**MCP server 只能"被问"，不能"主动给模型递小纸条"**。主体 agent 不在 turn 里（空闲）时，MCP server 说不了话；就算它说了，kimi 也没有把话转给模型的路。

### 3.2 三维度对比表

对比对象：A = kimi cron（"到点 fire → steer → 新 turn"），B = stdio MCP server 平替（watchdog 自带定时器判停滞 + 主体 agent 经 MCP 工具查询）。

| 维度 | A：kimi cron | B：stdio MCP server | 谁优 |
|------|-------------|--------------------|------|
| **调度成本** | 1s setInterval + 遍历任务，微秒级，进程内 | watchdog 自带定时器（独立进程，本来就要常驻） | 平手（都 ≈0） |
| **判停滞成本** | 每次 fire 唤醒 LLM，让**模型**看状态判断 | watchdog **确定性代码**判断（不进 LLM） | **B 优**：省 token + 判断可验证 |
| **唤醒时延** | fire → steer → 新 turn → LLM 请求 → 模型响应 ≈ **秒级**（LLM API 往返） | 主体 agent 在 turn 内调工具 → 本地 IPC 往返 ≈ **毫秒级** | **B 优**（但仅限 agent 在 turn 内时） |
| **每次检查的 LLM 成本** | 每次 fire = ≥1 次 LLM 调用（即使"一切正常"） | 查询本身 0 LLM 增量（信封已在请求里，工具结果随下次请求带回） | **B 优** |
| **空闲唤醒能力** | **有**：空闲 fire = 强制新 turn，模型被叫醒 | **无**：agent 空闲时没有 turn，MCP 工具不会被调用 | **A 独有** |
| **注入保证** | 注入后 `shouldContinueAfterStop → continue: true`，模型**必须**响应 | 查询结果是普通 tool result，模型**可以选择忽略** | **A 独有** |
| **可靠性（进程崩溃/掉电）** | 任务落盘 `<sessionDir>/cron/<id>.json`（v1 `tools/cron/persist.ts`，原子写 + shape guard），会话恢复时 `loadFromDisk()` 重新水合（v1 `agent/index.ts:541`）；`lastFiredAt` 游标防重放（v1 `scheduler.ts:306-315`） | watchdog 进程独立于 kimi 会话：进程活着就持续判停滞；但"把发现通知给模型"依赖唤醒源，进程本身不依赖 kimi 生命周期 | 判停滞：**B 优**（独立进程天然隔离）；唤醒：**A 优**（随会话恢复自动重载） |
| **会话恢复语义** | cron 绑定会话，恢复同一会话自动继续调度 | MCP server 由 kimi 配置拉起（config 里声明），随主进程生命周期管理 | 平手 |
| **常驻内存** | 任务级：每个 job 几百字节~1KB，进程内 | 独立 Node 进程：基线 ~30-100MB（Node 运行时） | **A 优**（但 watchdog 本来就是独立进程，mypi 场景下该成本已存在，非新增） |

### 3.3 时延细账（大白话）

- **cron 的 fire → LLM 感知延迟**：到点（≤1s 精度）→ steer → 新 turn 发起 LLM 请求 → 模型收到信封。这一段是 **LLM API 网络往返**，秒级起步（模型响应速度决定，重模型可能 5-30 秒）。
- **MCP 的查询往返延迟**：主体 agent 在一次已进行的 turn 内调工具 → stdin 写 JSON-RPC → watchdog 处理 → stdout 回结果。本地进程间通信，**毫秒级**（<10ms 量级）。
- 但注意：MCP 的毫秒级是"从调用到返回"，而**调用发生的时机**由主体 agent 决定——如果 agent 这轮 turn 压根没查，查询延迟就是无限大。cron 是"到点必查"，MCP 是"想查才查"。**时延对比不能只看单次往返，要看监督节奏由谁定**。

### 3.4 可靠性细账（大白话）

- **cron**：任务持久化在会话目录，会话恢复自动重载，掉电/崩溃后恢复同一会话，cron 照跑（`loadFromDisk`，v1 `manager.ts:275-282`）；`lastFiredAt` 游标保证恢复不重放已投递的 fire（v1 `scheduler.ts:306-315`）。缺点：cron 随会话生命周期，会话没了 cron 就没了；subagent 无 cron（v1 `agent/index.ts:248`）。
- **MCP server**：进程生命周期由 kimi 的 MCP connection manager 管（spawn/connect/close，`client-stdio.ts:87-118`），与 kimi 会话解耦——watchdog 自己活着就能持续判停滞、落盘状态。**但**：它判出了停滞，怎么让主体 agent 知道？只有两条路：① 主体 agent 下次查询读到；② 外部唤醒源（kimi cron 或壳层 prompt）让主体 agent 来查。**"判出停滞"和"通知到模型"在 MCP 方案里是两件事，后者必须有外部唤醒源**。

---

## 4. 最小实现子集判断 + 建议

### 4.1 子集拆解：你要平替的到底是哪一层？

"定时轮询 + 判停滞 + 信号通知"这个子集，拆开看：

| 子集能力 | cron 里的实现 | MCP server 能否平替 | 平替成本 |
|---------|-------------|--------------------|---------|
| 定时轮询（到点检查） | 1s tick + 到期判定 | watchdog 自带定时器 | **零成本**（且更直观：想要什么节奏就设什么间隔，cron 表达式是"分钟级向上"的约束） |
| 判停滞 | 让 LLM 每轮看状态自己判断（**每次 fire 一次 LLM 调用**） | 确定性代码判断（**零 LLM 调用**） | **平替后反而更便宜**：判断规则可测试、可审计，不烧 token |
| 信号通知（把"停滞了"送达模型） | steer 注入 + 强制响应 | **MCP 协议下做不到主动推送** | **这是唯一平替不掉的**，必须有唤醒源 |

**结论：就"定时轮询 + 判停滞"本身，MCP 方案是完全等价且性能更优的实现子集**——watchdog 本来就是独立进程、本来就有定时器，把它从"独立进程 + 手动查状态"升级成"独立进程 + MCP 工具面"，零新增运行时开销。真正的分水岭在第三行"信号通知"。

### 4.2 分场景判断

**场景一：主体 agent 保持活跃（每轮 workflow 都驱动大脑决策）**
→ **MCP 平替性能无损且更优**。监督 = 主体 agent 每轮调 `get_stall_status` 工具，毫秒级往返、零 LLM 增量、判停滞逻辑确定性。cron 在这个场景是纯浪费（每分钟唤醒一个 turn 就为了"一切正常"）。

**场景二：主体 agent 会长时间空闲（如挂机等小脑执行完，壳不驱动它）**
→ **纯 MCP 平替能力缺失**。agent 空闲时没有任何 turn，MCP 工具永远不会被调用，watchdog 判出停滞也送达不了模型。这不是"慢一点"的性能打折，是"叫不醒"的功能缺失。cron 的"空闲 fire → 强制新 turn"在这里是不可替代的。

**场景三（推荐）：混合架构**
```
┌─────────────────────────────────────────────────────┐
│  watchdog = stdio MCP server（独立进程，确定性）       │
│  · 自带定时器：定时轮询小脑状态                        │
│  · 判停滞：确定性代码（非 LLM），停滞状态落盘          │
│  · 暴露查询工具：get_stall_status / get_workflow_state │
└─────────────────────────────────────────────────────┘
              ▲ 查询（agent 在 turn 内时）
┌─────────────┴───────────────────────────────────────┐
│  主体 agent（kimi 会话）                              │
│  · 保留一个低频 kimi cron（最小 fire 子集）            │
│    cron prompt = "调用 watchdog 的查询工具检查小脑，   │
│                   若停滞按 SOP 接管"                  │
│    —— cron 不再负责"判停滞"，只负责"到点叫醒去查"       │
│  · 每轮 turn 内也主动查一次（若活跃）                  │
└─────────────────────────────────────────────────────┘
```

这个混合架构下：
- **判停滞从 LLM 移到 watchdog**：cron 的每个 fire 从"完整检查 turn"降为"轻量查询 turn"——prompt 只引导模型调一个工具，判断是确定性的；即使每个 fire 仍付一次 LLM 调用的钱（唤醒税），它的"含金量"高多了（只在停滞时才消耗决策 token，正常时模型看一眼工具结果说"正常"即可，可配一个极简 prompt 让它少跑步骤）；
- **唤醒保证保留**：cron 的空闲唤醒 + 强制响应（`continue: true`）兜住了"agent 空闲时停滞无人管"；
- **后续可替换**：如果未来壳层（mypi 的 `infra/service-manager.mts` / `brain-watchdog.mts`）能自己驱动主体 agent 周期 prompt，cron 可以整体摘掉——那时就是纯 MCP 方案，且已验证（MCP 侧能力已就位，只是唤醒源换成了壳）。

### 4.3 给 mypi 落地时的具体建议

1. **watchdog 工具面**：MCP server 暴露状态查询工具（如 `get_stall_status`）即可，不要设计"server 推事件给模型"——MCP 协议下做不到，会绕进死胡同。判停滞、落盘、查询，全在 watchdog 进程内闭环。
2. **cron 兜底的最小 fire**：保留一个 60s~120s 的低频 cron，prompt 写清楚"调用 `get_stall_status` 检查小脑，若 `stalled=true` 按 SOP 接管，若正常简短确认即可"。利用 kimi 的 `coalescedCount` 语义（睡过头会合并计数，`v1 scheduler.ts:337-344`），模型看到 `coalescedCount > 1` 时"只看最新状态"。
3. **别复制 cron 的调度层**：1 秒轮询本身没有成本（§1），MCP server 里照抄"1s tick + 到期判断"没问题，但别为了"省轮询"做复杂的事——真正省钱的是把判停滞搬出 LLM。
4. **会话恢复**：cron 任务随会话持久化（v1 `loadFromDisk`），MCP server 由 kimi config 声明、随主进程拉起——两套恢复机制并存时注意：会话恢复后 cron 兜底会自动重载，watchdog 状态也应从磁盘恢复，两者的"状态基准"要一致（都读 watchdog 的落盘状态，别各记各的）。
5. **验证口径**：验收时别用"有没有省掉 1 秒轮询"当指标（那是伪指标），用 **"正常时段 LLM 唤醒次数"**（cron 每分钟 1 次 vs 混合方案只在异常时消耗决策 token）和 **"停滞检出到模型响应的时间"**（cron：秒级 LLM 往返；混合：查询毫秒级 + 唤醒源时延）。

### 4.4 一句话收尾

> **cron 的调度层 MCP 平替零成本，cron 的注入层（空闲唤醒 + 强制响应）MCP 平替不掉；性能不是打折的问题，是"唤醒权"在谁手里的问题——把判停滞交给 watchdog（MCP），把唤醒权留在 cron 的最小 fire（或未来的壳层），是性能最优且能力完整的组合。**

---

## 5. 证据索引（关键文件:行号）

| 事实 | 证据 |
|------|------|
| 轮询间隔 1s + unref | v1 `tools/cron/scheduler.ts:148,433-438`；v2 `session/cron/sessionCronServiceImpl.ts:74,294`、`_base/utils/timer.ts:25-31` |
| tick 内成本（缓存解析、遍历、到期判断） | v1 `tools/cron/scheduler.ts:278-423`（parsedCache `:172,197-203`；onFire `:349`） |
| 空闲门控 isIdle = 无活动 turn | v1 `agent/cron/manager.ts:175`；v2 `session/cron/sessionCronServiceImpl.ts:319`（loop running 直接 return） |
| fire→steer 翻译 | v1 `agent/cron/manager.ts:434-476`（steer 调用 `:458`） |
| steer 缓冲/启动分支 | v1 `agent/turn/index.ts:182-199`（缓冲 `:194-197`，launch `:198`） |
| launch→turnWorker→runOneTurn→runStepLoop→LLM | v1 `agent/turn/index.ts:205,400,567,808`（runTurn 含 `llm: this.agent.llm` `:836-839`） |
| 注入后强制响应 continue:true | v1 `agent/turn/index.ts:885-901` |
| 忙时 flush 点 | v1 `agent/turn/index.ts:874`（beforeStep）、`:887`（shouldContinueAfterStop） |
| v2 inject→loop.enqueue(SteerStepRequest) | v2 `session/cron/sessionCronServiceImpl.ts:455-517`（inject `:487`）；`agent/prompt/promptService.ts:166-171`；`agent/prompt/promptStepRequests.ts:78-104`（mergeable + admission `activeOrNewTurn`） |
| admission 分发（空闲=新 turn，active=merge） | v2 `agent/loop/loopService.ts:206-227`（`activeOrNewTurn` `:210-213`） |
| subagent 无 cron | v1 `agent/index.ts:248` |
| cron 持久化与恢复 | v1 `tools/cron/persist.ts`（`<sessionDir>/cron/<id>.json` 原子写）；`agent/cron/manager.ts:275-282`（loadFromDisk）；`agent/index.ts:541`；lastFiredAt 防重放 v1 `tools/cron/scheduler.ts:306-315` |
| kimi 内置 MCP stdio client | v1 `agent-core/src/mcp/client-stdio.ts`（SDK `StdioClientTransport`+`Client` `:5-6,65-71`；callTool `:155-163`） |
| MCP client 无 notification→模型上下文路径 | 全量搜 `agent-core/src/mcp/`，仅 client-http 提到 SDK 通知噪音，无任何转 steer/上下文逻辑 |
| cron 会话上限 50 / prompt ≤8KiB | v1 `tools/cron/cron-create.ts:53,62` |

## 6. 存疑点（诚实标注）

1. **MCP server→client 通知的协议层能力**：MCP 规范里 server 可发 logging（`notifications/message`）/ progress 通知，但**kimi 的 client 没有消费它们进模型上下文**（已搜源码确认无此路径）。如果未来 kimi 加了这个能力（比如把 server logging 转成 steer），本文"无法主动推送"的结论需要重估——但这属于"等 kimi 给能力"，mypi 不应按它设计。
2. **v1/v2 的 LLM 调用次数未实测**："空闲 fire = 至少 1 次 LLM 调用"是源码链路的确定结论；但"fire 后模型实际跑几步"取决于模型行为（可能一步就停，也可能连环调工具），未做端到端抓包实测。对"每次 fire 至少付一次 LLM 往返"的结论无影响。
3. **agent-core-v2 的 MCP client 未细读**：v2 是新架构，其 mcp 模块路径未展开（本文 MCP 客户端事实以 v1 `agent-core/src/mcp/client-stdio.ts` 为准）；v2 与 v1 的 MCP 能力面应一致（同为纯工具调用面），但未逐一验证 v2 的 mcp 目录。
4. **时延数值**：MCP 本地 IPC "毫秒级"、LLM 往返"秒级"是量级估计（本地 IPC 实测 <10ms 是常见值，LLM 秒级是常识），未在 mypi 环境实测。落地后可用 4.3 第 5 条的验证口径补实测数据。
