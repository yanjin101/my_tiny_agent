# matt pocock wayfinder skill 研究报告

> 创建日期: 2026-08-02 20:00
> 场景: 用户要求研究 GitHub 上 matt pocock 的 wayfinder skill——一种"超大任务多会话规划"范式，评估对 mypi 的借鉴价值

> 来源: matt pocock/skills 仓库（本地 clone D:/learn/agent/mattpocock-skills）——skills/engineering/wayfinder/SKILL.md（128 行）、docs/engineering/wayfinder.md、.changeset/wayfinder-decision-tickets.md、.changeset/wayfinder-research-subagents.md
> 调研日期: 2026-08-02

## 一句话总结

**wayfinder 处理"超过一个 agent 会话容量 + 被迷雾包裹"的大任务：不冲向目标，而是把路绘制成 issue tracker 上的共享地图（决策 ticket），一次解决一个 ticket，直到通向目标的路线清晰——它规划（plan），不执行（do）。**

## 白话导读

**解决什么问题**：你有个大想法，太大、一个会话装不下，而且"从这里到目标的路"看不清（被迷雾包裹）。wayfinder 的哲学：**先找路，不是冲目标**。

**怎么做**：把任务画成一张"地图"（issue tracker 上的一个 issue），地图上挂一组"决策 ticket"（每个 ticket 是一个要**决策**的问题，不是要**执行**的活）。一次解决一个 ticket（通过人机对话/原型/调研），解决完地图前沿推进一格，迷雾清开一段，直到路清晰——然后交接给别人去做。

**核心比喻**：像航海图——地图画的是"已知的海域 + 未知的迷雾"；每解决一个 ticket 就探索一段迷雾，把能看清的新海域画进地图，直到整条航线清晰。

## 核心机制

### 1. 地图（The Map）= 索引，不是存储

- 地图是**一个** `wayfinder:map` issue，ticket 是它的**子 issue**
- **索引不是存储**：每个决策只存在于它的 ticket 一处，地图只"一句话概括 + 链接"，从不复述——单一事实源
- 地图主体：`Destination`（目的地）/ `Notes`（领域+技能）/ `Decisions so far`（已做决策索引）/ `Not yet specified`（迷雾）/ `Out of scope`（排除）

### 2. 决策 ticket（Decision Ticket）——核心概念

> "questions whose resolution is a decision, not slices of a build to execute"

- **每个 ticket 解决一个"决策"，不是执行一段构建**——这是与普通"实现 ticket"的本质区别
- ticket body 只有一个 `## Question`，大小 = 一个 100K token 会话
- 答案不写在 body——解决时作为**resolution comment** 记录 + 关闭 + 地图 Decisions-so-far 加一行指针

### 3. Ticket 类型（HITL 人参与 / AFK agent 独立）

| 类型 | 模式 | 内容 | 解决方式 |
|------|------|------|---------|
| **Research** | AFK | 读文档/API/知识库，浮出决策等待的事实 | `/research` **子 agent** 并行烧掉（唯一可一次解决多个的例外） |
| **Prototype** | HITL | 做便宜粗糙的原型给人反应（"应该长什么样/怎么表现"） | `/prototype`，原型作为 asset 链接 |
| **Grilling** | HITL | 人机对话，一次一个问题（默认类型） | `/grilling` + `/domain-modeling` |
| **Task** | HITL/AFK | 决策前的必需手工活（注册服务/配置权限/搬数据）——**只做不决策**，靠解锁决策立足 | agent 独立或给人精确 checklist |

### 4. Fog of war（战争迷雾）——地图故意不完整

- 看不清的决策写进地图 `Not yet specified`，**不预切**成 ticket
- **判断标准**："现在能不能精确陈述这个问题"——能 → ticket；不能 → 迷雾
- 解决一个 ticket → 清开前方的迷雾 → **毕业（graduate）**成新 ticket，从 Not yet specified 移除

### 5. Frontier（前沿）+ Claim（认领）+ Blocking（阻塞）

- **前沿** = 开放 + 未阻塞 + 未认领的 ticket——已知的边缘，谁都能拿
- **认领** = 会话先把 ticket assign 给自己（**任何工作之前**）——并发会话跳过已认领的
- **阻塞** = tracker 原生依赖关系——在 tracker UI 里**可视化渲染前沿**，人不开地图就能看到"现在能拿哪个"

### 6. 会话纪律

- **每次会话最多解决一个 ticket**（research 例外）——防止会话贪多
- **Plan, don't do**：地图完成 = 路线清晰（无可决策的），然后交接执行——pull to just do the work 是"到地图边缘了，该交接"的信号
- 建图（Chart）是一个会话的事：命名目的地 → 广度优先 grill → 建地图 → 建 ticket → 布线阻塞 → 发 research 子 agent——**不手工解决任何 ticket**

## 与 mypi 的映射（借鉴点）

| wayfinder 概念 | mypi 现有/可借鉴 |
|----------------|-----------------|
| 决策 ticket（非实现 ticket） | mypi 的 **design 决策点**——"一个问题的解决 = 一个决策"，mypi 的 design 核心决策表同理 |
| Map = 索引不是存储，决策单一事实源 | mypi `project_develop_docs` 索引 + design 单一事实源（决策只在 design 一处） |
| Fog of war → 毕业成 ticket | mypi Roadmap 的"未细化项"（如 engram 效果度量）——清晰后"毕业"成 spec/design/plan |
| Frontier + Claim + Blocking（并发协作） | mypi 多 agent/多会话协作可借鉴——当前无并发认领机制 |
| HITL / AFK 分类 | mypi 已有雏形：**grill-me**（= grilling HITL）、**explore 子 agent**（= research AFK）、prototype 缺失 |
| Plan, don't do（规划与执行分离） | mypi spec→design→plan→implement 流程——wayfinder 是"plan 之前的 plan"（超大任务的规划范式） |
| 会话纪律（一次一个 ticket） | mypi plan 分步实施 + 每步验证——大 plan 可借鉴"一次解决一个决策" |

**mypi 最值得借鉴的三点**：
1. **超大任务的多会话规划范式**——mypi 的 plan 是单会话的；wayfinder 提供"跨会话的大任务地图"模型（对应 mypi 的"长期 Roadmap"可升级为"决策地图"）
2. **Fog of war 明确管理**——"Not yet specified"（看不清但知道要来）+ "Out of scope"（明确排除）两个显式区——mypi Roadmap 只有"待做"清单，没有"迷雾"和"排除"的显式区分
3. **决策 ticket 的 HITL/AFK 分类**——哪些决策必须人参与、哪些 agent 独立研究——mypi 的 grill-me 与 explore 子 agent 已经暗合，可显式化为"决策类型"

## 不照搬的部分

- **依赖 issue tracker**：wayfinder 强依赖 GitHub/GitLab issue（地图/ticket/阻塞/认领全在 tracker）——mypi 的文档体系在项目内（project_develop_docs），不引外部 tracker
- **HITL 会话机制**：wayfinder 的 grilling 是"一次一个问题"的人机对话——mypi 的 grill-me 已有，无需引入
- **research 子 agent 烧票**：mypi 的 explore 子 agent 已在用（本次研究就是），无需新机制
