# wayfinder → trace 模块借鉴研究报告

> 创建日期: 2026-08-02 20:55
> 场景: 用户计划研究 wayfinder（matt pocock 的超大任务规划 skill）哪些能借鉴到 mypi 的 trace 模块——trace 是决策链路记录/回放，wayfinder 是决策规划地图，共同语言是"决策"

> 来源: matt pocock/skills 仓库（D:/learn/agent/mattpocock-skills）skills/engineering/wayfinder/SKILL.md（128 行）、docs/engineering/wayfinder.md；mypi trace 现状（.agents/skills/mypi-hooks/trace/handler.mjs、built-in-cli/trace/src/reader.ts/html.ts/index.ts、designs/trace.md）
> 调研日期: 2026-08-02

## 0. 一句话总结

**wayfinder 把"决策"当作一等公民：地图（索引）+ 决策 ticket（问题即决策）+ 迷雾（未决/排除显式区）+ 按需 zoom（低分辨率加载）。trace 模块可借鉴其中四点：未决/失败 span 的"迷雾清单"视图、span 的决策类型标签、多级视图的按需 zoom、名字优先的引用。**

## 1. wayfinder 核心机制速览（决策视角）

| wayfinder 概念 | 核心语义 | 面向 |
|---------------|---------|------|
| 地图（Map） | 索引不是存储；决策单一事实源，只一句话概括 + 链接 | 未来（规划） |
| 决策 ticket | 一个 ticket 解决一个**决策**，不是一段构建；body 只有 Question | 未来（规划） |
| Fog of war | Not yet specified（迷雾：知道要来但看不清）+ Out of scope（排除：明确不做） | 未来（规划） |
| Frontier/Claim/Blocking | 前沿 = 开放未阻塞未认领的 ticket，并发会话跳过已认领 | 协作 |
| Ticket 类型 | research(AFK)/prototype(HITL)/grilling(HITL)/task(HITL+AFK) | 决策归属 |
| Refer by name | 用名字引用 ticket，不用裸 id/数字 | 可读性 |
| 低分辨率加载 | 地图一次加载低分辨率，ticket 详情按需 fetch（zoom） | 效率 |
| Plan, don't do | 地图完成 = 路线清晰，然后交接执行 | 哲学 |

**共同点**：wayfinder 是"面向未来的决策地图"（规划），trace 是"面向过去的决策回放"（记录）。两者都在处理"决策"——wayfinder 提前画好决策树，trace 事后记录决策树。这个对称关系是借鉴的立足点。

## 2. trace 模块现状（决策回放视角）

```
记录端（hook）：AgentEvent → 栈重建 run/tool span 树 → .mypi/traces/<traceId>.jsonl（单 JSONL）
消费端（CLI）：ls（摘要索引）/ show（文本树 + --json 嵌套树）/ html（自包含 HTML 视图）
```

| trace 能力 | 现状 |
|-----------|------|
| span 树 | run（交互级）→ tool（工具级）嵌套，parentSpanId 连线 |
| span 载荷 | attrs：toolName/resultPreview/isError/toolCount/tokens——决策输入输出 |
| 状态 | ok / error（❌ 红标）/ pending（⏳） |
| 视图 | 文本树（缩进）、嵌套 JSON（agent 读）、HTML（折叠展开 + 详情） |
| 对齐 langsmith | RunTree 嵌套模型（child_runs ≈ children） |

**trace 已有**：决策链路的嵌套结构 + 载荷回放（对齐 langsmith RunTree）——"决策树事后怎么画"已经解决。

## 3. 交叉分析：wayfinder 能借鉴到 trace 的四个点

### 借鉴 1：Fog of war → trace 的"迷雾清单"视图（最有价值）

**wayfinder 做法**：地图显式区分 **Not yet specified**（迷雾：知道要来但看不清）和 **Out of scope**（排除：明确不做）。迷雾随前沿推进"毕业"成 ticket。

**trace 映射**：span 的 **pending（悬挂/未决）与 error（失败）** 就是 trace 的"迷雾"——异常中断留下的未决决策点。当前 HTML 只有逐节点的 ⏳/❌ 标记，没有聚合视图。

**借鉴**：`mypi-trace` 增加"迷雾清单"——聚合展示一个 trace 里所有 `status=pending` 和 `status=error` 的 span：

```
$ mypi-trace fog <traceId>
⚠️ 迷雾点: 3 个（1 未决 + 2 失败）
  ⏳ run 0001 — 异常中断（无 endedAt）
  ❌ tool.exec 0003 Bash → command not found: foo
  ❌ tool.exec 0005 Read → ENOENT: /tmp/x
```

**价值**：
- **人/审计**：一眼看到"这个会话哪里出问题/中断在哪"，不用扫全树
- **hook 异常分析（overseer）**：分析时只读迷雾清单，不扫全树——省 token、聚焦
- **对齐 wayfinder 语义**：迷雾 = 决策链路的"Not yet specified"（未决）+ 失败（排除出正常路径）

### 借鉴 2：Ticket 类型 → span 的决策类型标签

**wayfinder 做法**：每个 ticket 标 `wayfinder:<type>`——research(AFK)/prototype(HITL)/grilling(HITL)/task。回答"这个决策谁来做"。

**trace 映射**：span.kind 已有 run/tool/llm/subagent/internal（结构角色）。**缺"决策归属"维度**——这个决策是 agent 独立做的（AFK），还是需要人参与（HITL，如 grill-me）？

**借鉴**：span attrs 增加可选 `decision: "afk" | "hitl"`（或复用 kind 语义）。对 mypi 的启示：
- **grill-me 会话**（人参与的决策）→ 对应 wayfinder 的 grilling 类型，trace 记录时应标注"人参与过"
- **explore 子 agent 研究**（AFK）→ research 类型
- 未来 subagent span 天然有 `subagentType`（explore/coder），可扩展为决策类型

**价值**：trace 能回答"这条决策链路里，哪些决策是人参与/确认的，哪些是 agent 独立做的"——审计（overseer 纠正记录）的天然维度。

### 借鉴 3：低分辨率加载 + 按需 zoom → trace 多级视图

**wayfinder 做法**：地图"低分辨率加载一次"（只读地图 body，不读所有 ticket）；ticket 详情按需 fetch。

**trace 现状**：`show` 全量重建整棵树；HTML 已用 `<details>` 折叠但**渲染了全部节点**。对超大 trace（长会话几百 span），全量渲染/输出消耗无谓资源。

**借鉴**：
- `show --depth N`：只展开到第 N 层（如 `--depth 1` 只看 run 层，tool 层折叠）
- `show --fog-only`：只输出迷雾点（配合借鉴 1）
- HTML 初始只渲染 run 层，tool 层惰性渲染（点击展开再 fetch/渲染）

**价值**：对齐 wayfinder"低分辨率 + 按需 zoom"的效率哲学——**人/agent 先看地图（概览），需要细节才 zoom**。

### 借鉴 4：Refer by name → trace 用名字而非裸 id

**wayfinder 做法**：引用 ticket 用名字（title），不用裸 `#42`——"一墙的数字无法阅读，名字一眼可读"。

**trace 现状**：`renderTree` 文本树每行是 `spanId name ...`——spanId 优先，名字次之；HTML 摘要行也是 spanId 开头。

**借鉴**：**名字优先**——工具 span 的摘要行用 `toolName`（如 `Bash`）为主，spanId 降为次要（hover/详情里显示）：

```
文本树：Bash → ok 1000ms        （工具名优先）
       （spanId 0002 只在 --json 或详情里）
```

**价值**：人读决策链路时"一眼看到做了什么工具调用"，不用把 spanId 映射回名字——wayfinder 的"Refer by name"直接可迁移。

## 4. 不借鉴的部分（明确排除）

| wayfinder 概念 | 不借鉴原因 |
|---------------|-----------|
| 地图/决策 ticket 的 issue tracker 载体 | trace 是回放记录不是规划工具；mypi 不引外部 tracker（已有研究报告 2026-08-02-2000 结论） |
| Frontier/Claim/Blocking 并发协作 | 当前 mypi 单 agent 串行；subagent 并发是未来场景，trace 的分布式 traceId 预留已够（roadmap） |
| Plan, don't do | trace 是 observe-only 记录端，本来就"不干预"——已对齐，无需借鉴 |
| 决策单一事实源（地图不存详情） | trace 的 span 本身就要完整载荷（回放需要），不能学"地图只存指针" |

## 5. 结论与落地优先级

**建议落地顺序（由易到难）**：

1. **`mypi-trace fog <traceId>` 迷雾清单命令**（借鉴 1）——价值最高（异常分析直接受益）+ 实现最简（reader.ts 已能 filter status，index.ts 加命令即可）
2. **`show --depth N` 多级视图**（借鉴 3）——一行参数解析 + renderTree 加 depth 剪枝
3. **名字优先的文本树**（借鉴 4）——改 renderTree 的摘要行格式，一行改动
4. **span 决策类型标签**（借鉴 2）——需要 hook 端 attrs 扩展 + 语义定案，依赖 grill-me/explore 的记录需求，放最后

**一句话给用户**：wayfinder 对 trace 的最大启示是"**把迷雾（未决/失败）变成一等视图**"——trace 目前记录了全部决策，但没有"哪里看不清/哪里失败了"的聚合出口；迷雾清单 + 多级 zoom + 名字优先，三者都是低成本高价值的小改造。
