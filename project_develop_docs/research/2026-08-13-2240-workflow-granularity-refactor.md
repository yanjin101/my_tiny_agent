> 创建日期: 2026-08-13 22:40
> 场景: 用户反馈开发工作流粒度太粗（"在我上下文占用过大时经常性出现遗忘不遵循的现象"），需细化粒度 + 防止工作流文档腐化；用户指定参考 kimi-code 的 agent-core-dev skill 体系重构。本篇为前置调研（只读，不含重构实施）。

# 工作流粒度重构调研：agent-core-dev 体系 vs 本项目 develop-workflow

- 来源：kimi-code 仓库 `.agents/skills/agent-core-dev/`（20 个文件，全读/扫）、本项目 `.agents/skills/`（develop-workflow 全文 + 其余 skill 结构）、kimi-code 官方文档 `docs/en/customization/skills.md`、本项目 `project_develop_docs/specs/project/check.config.json`
- 调研日期：2026-08-13
- 核心发现：agent-core-dev 防遗忘的第一机制不是"规则更细"，而是**消费模式**（入口 70 行 + 阶段文件按需跳读，上下文占用 O(当前阶段) 而非 O(全部规则)）；其 red lines 三层分层 + 提交前扫全局红线是低成本兜底；防腐化靠生成式 manifest + CI 保鲜，可低成本移植到本项目 check 引擎
- 与 mypi（本项目）的相关性：本项目已具备一半基础（模板→实例机制、check 程序化引擎、四种 md 定位、Resolve SUT 已对齐），缺的是"阶段化拆分 + 红线分层 + skill 内容级防腐化"三块

> **参考源位置**：kimi-code 仓库位于本项目同级目录（下文统一以相对路径 `../agent/kimi-code/` 表述，实际位于 `D:/learn/agent/` 下）。

## 1. 摘要：最值得借鉴的 3 个机制

1. **入口 + 阶段文件的消费模式**（防遗忘的核心）：SKILL.md 只有 70 行——生命周期图 + 3 个 workflow 索引 + 12 条全局红线；细则全部下沉到 orient/design/implement/test/verify 五个阶段文件。使用方式一句话（SKILL.md:53）："Jump to the stage you are in and read that one file"。上下文占用从"加载全部规则"变成"加载当前阶段规则"。
2. **red lines 三层分层 + 提交前兜底扫描**：全局 12 条（跨阶段不变量，SKILL.md:55-70）+ 阶段级（每个阶段文件末尾 "Red lines (this stage)"）+ 主题级（每个主题文档末尾 "Red lines (this topic)"）。verify.md:26 把"提交前重扫一遍全局红线"固化为最后一道动作——这是防"做完了忘了某条规则"的机械兜底。
3. **防腐化 = 生成式对齐，不靠"记得改文档"**：config.md:285-291 的 ownership map 由代码生成（`gen:config-manifest --check` + CI 测试强制新鲜度）。skill 与源码的"source of truth"关系（SKILL.md:53）+ 生成式清单 = 文档不会悄悄腐化。

## 2. agent-core-dev 粒度设计剖析

### 2.1 粒度怎么拆的（A-1）

**拆分维度 = 任务推进时序**，不是主题。20 个文件分四层：

| 层 | 文件 | 数量 | 标识 |
|---|---|---|---|
| 入口 | SKILL.md | 1 | 生命周期图 + 阶段列表 + 全局红线 + workflow 索引 |
| 阶段 | orient / design / implement / test / verify | 5 | `# Stage N — 名称` |
| 主题 | domain-boundaries / persistence / edge-exposure（design 主题）；service-authoring / config / errors / flags / permission / telemetry（implement 主题）；close-vs-dispose | 10 | `# Topic — 名称` |
| 端到端 workflow | align / commit-align / server-align | 3 | `# Subskill — 名称` |

**阶段文件的内部结构**（每个 stage 文件同构）：

```text
# Stage N — 名称
一句话定位（本阶段要回答什么问题）
## 主题节（按任务内步骤编号，如 implement.md 的 §1-§9 按"先写接口→再写实现→再注册"的构件顺序）
## Red lines (this stage)     ← 末尾固定节，3-12 条当步不变量
```

证据：
- orient.md:1-3（定位："Understand the DI black box… before touching business code"）→ :106 "## Red lines (this stage)"
- design.md:3-6（定位：两个问题决定 scope 与 calling style）→ :276 "## Red lines (this stage)"
- implement.md:5-11（标准 recipe 4 步）→ §1-§9 按 DI 构件递进 → :289 "## Red lines (this stage)"
- verify.md:1-3 → :17 pre-submit checklist → :28 "## Red lines (this stage)"

**为什么这样拆能"防遗忘"**（对应本项目用户诉求）：
1. **单文件容量受限**：每个阶段文件 32-295 行，一屏内读完；规则用命令式短句（"Do not `new` a class with `@IService` deps"），每条 1-2 行，无长篇论述。
2. **当步加载**：做 design 只读 design.md，test 只读 test.md——上下文里只有当前阶段规则，不承载"别的阶段"的干扰项。
3. **每文件自带收尾扫描**：阶段文件末尾的 red lines 是"本阶段结束前逐条过一遍"的清单，与文件内容同屏，不需要回翻。
4. **回路显式化**：SKILL.md:24 "Stages are ordered but not strictly linear: a test failure (stage 4) that reveals a wrong scope sends you back to design (stage 2)"——阶段间不是单向，跳转点标注在入口图里。

### 2.2 自包含机制（A-2）

**自包含定义**（SKILL.md:8）："every rule, recipe, and red line lives in the stage files below — it does not delegate to `packages/agent-core-v2/docs/`"；SKILL.md:10 "The stage files restate the rules in imperative form so you can work without reading the source docs"。

为什么 self-contained 不委托仓库 docs：
- **文体职责分离**：仓库 docs 是描述性（机制怎么工作），skill 是命令式（现在该做什么）；agent 开发时只需要命令式规则，读完即能动手（"work without reading the source docs"）。
- **零跳转摩擦**：跳转 = 放弃。agent 读 skill 时若还要去翻 docs，规则就形同虚设；自包含保证"读这个文件 = 拿到做这一步的全部所需"。
- **源码仍是事实源**：自包含不是复制源码，而是"restate the rules"——命令式重述同一套规则，源码（`packages/agent-core-v2/src/`）仍是 source of truth（SKILL.md:53），skill 只是省去"重新推导"。

**stage 文件与主题文档的分工**：
- stage = 时序轴（该阶段做什么，决策树 + 主规则）；topic = 深度轴（某个决策点的完整方法论 + 边界案例 + 拆分结论）。
- 典型链接：design.md:64 "Use the data-ownership test and the `session` / `agent` / `turn` split conclusions in [domain-boundaries.md] before naming a Service"；design.md:167 "see [edge-exposure.md] for the per-scope `resource:action` map"。
- 规则是**引用不复制**（与本项目 spec 的"引用而非复制"同构）：stage 文件给结论 + 指向，topic 文件给展开；topic 文件也以 "Topic —" 自标识且有自己的 red lines（如 domain-boundaries.md:196 "## Red lines (this topic)"）。
- SKILL.md:34-49 的 Stages 节逐阶段列出所属 topic（"Stage 2 — Design… Topic: Domain boundaries vs Scope / Persistence layering / Edge exposure"），关系在入口可见。

### 2.3 red lines 机制（A-3）

**三层分层**：

| 层 | 位置 | 内容 | 数量 |
|---|---|---|---|
| 全局 | SKILL.md:55-70 | 跨阶段不变量（如"Scope follows state identity"） | 12 |
| 阶段级 | 各 stage 文件末尾 | 本阶段全部红线（含全局红线在当步的展开） | 3-12 |
| 主题级 | 各 topic 文件末尾 | 该主题的专属红线（如 edge-exposure.md:174-183 的 8 条 wire 约束） | 3-8 |

**分层逻辑**：
- 全局红线是"交集/精华"——从阶段红线提炼出的跨阶段不变量，每条标注展开处（`(implement.md)` 等，SKILL.md:59-70），与阶段文件双向链接。
- 阶段红线是"全集"——含本阶段特有规则（如 test.md:264-270 的 5 条测试专属红线）。
- 主题红线是"条件专属"——只在碰到该主题时生效（如 edge-exposure 的 "Never expose an internal domain token as a URL segment"）。

**提交前兜底扫描**（机械化的最后一道）：
- SKILL.md:53 "Skim the global red lines below before submitting — they catch most mistakes across every stage."
- verify.md:17-26 pre-submit checklist 先按阶段走（Design/Implement/Test/Files 四组勾选），然后 :26 "Then re-read the [global red lines] once — they catch most cross-stage mistakes in a single scan."
- 即：**12 条全局红线 = 可一次扫描的跨阶段兜底清单**，防止"各阶段都做对了但漏了某条贯穿性不变量"。

### 2.4 防腐化机制（A-4）

**skill 与源码事实怎么对齐**：
1. **source of truth 声明**：SKILL.md:53 "The repo's source of truth remains the code in `packages/agent-core-v2/src/`; this skill codifies the same rules so you do not have to re-derive them"——skill 是"同一套规则的命令式重述"，不是独立事实源。
2. **路径锚点**：skill 正文引用具体源码路径（如 orient.md:27 `src/app/scopes.ts`、orient.md:52 `src/_base/lifecycle/`、implement.md:3 `src/_base/di/`）——源码变动会让 skill 中对应描述失效，形成"开发时对照"的锚。
3. **开发 = 校正**：kimi-code 根 AGENTS.md:22 规定"use the `agent-core-dev` skill when developing here"——用 skill 开发的人就是改代码的人，改代码时发现 skill 描述过时即顺手校正（同一动作）。skill 与源码耦合在"使用者"身上。
4. **生成式保鲜（最硬的一环）**：config.md:285-291——ownership map "rendered from the live registry"，`docs/config-manifest.toml` 标注 "checked in; do not edit by hand"，用 `gen:config-manifest --check` 做新鲜度检查，`configManifest.test.ts` 在 CI 强制。**文档清单由代码生成 + CI 保鲜 = 不靠任何人记得**。
5. **limitation**：agent-core-dev 本身没有"改代码必须更新 skill"的程序化 hook（第 3 点是靠自觉耦合）；真正程序化的只有生成式 manifest 那一处。

### 2.5 workflow vs stage 分离（A-5）

- **workflow = 端到端流程**（跨多个 stage 的编排视图），以 "Subskill —" 标识（align.md:1、commit-align.md:1、server-align.md:1）；**stage = 单点任务的原子规则库**。
- **何时走 workflow**：任务类型命中 workflow 场景描述即走（SKILL.md:27-32）：
  - align：任务 = "move feature X from v1 to v2" / "port `IXxxService` to v2"（SKILL.md:30）
  - commit-align：任务 = "triage a `main` commit against v2"（SKILL.md:31）
  - server-align：任务 = "expose the new v2 Service on the server"（SKILL.md:32）
  - 入口指示 "Reach for these before reading the stage files individually"（SKILL.md:27）——**workflow 优先于 stage**：命中 workflow 场景就别按 stage 顺序走。
- **何时走 stage**：任务不属于任何 workflow 场景（普通的新增/修改）→ 按 Orient → Design → Implement → Test → Verify 顺序走。
- **两者关系**：workflow 文件内部引用 stage 文件（align.md:33 "Each step… then points to the stage file that goes deeper"；align.md:5 "It complements the stage files: orient / design / implement / test explain the *target* architecture; this file explains how to get there *from v1*"）——workflow 是"迁移路径的步骤编排"，stage 是"目标架构的规则库"，组合使用不重复。
- 这对应本项目已有的"模板 → 实例"机制（integration-test-workflow → instance_workflow/），只是维度不同：本项目模板按"任务类型"（测试/bug 修复）拆，agent-core-dev workflow 按"迁移场景"拆；共同点是**把跨阶段的完整流程固化成独立文件，避免使用者从 stage 文件拼装**。

### 2.6 test.md 的 Resolve SUT 原则（A-6）

- 核心句（test.md:3）："Exercise the **same path production uses**: a service is reached by its interface through the container, its `@IService` dependencies are resolved from the container, and — where the scope layer matters — through the scope tree."
- 一字规则（test.md:9）："**Resolve the system under test by its interface, through the container. Never call `new` on a production service whose constructor carries `@IService` dependencies.**"
- 为什么（test.md:3）："Tests that `new` a service and paper over its constructor with hand-rolled objects bypass that path and let the `registerScopedService(IX → Impl)` binding rot untested"——绕过生产路径的测试让**接线（binding）烂掉而测不出来**。
- 例外（test.md:22-24）：纯函数 / 无 `@IService` 依赖的 value object 可直接构造；确实需要两个独立实例时 `ix.createInstance(Impl)` 可接受但必须注释理由。
- 本项目已对齐（develop-workflow §测试—Resolve SUT，2026-08-13 已写入）：生产入口工厂（`startBrainLinkServer` / `handleCall`）替代 `new`，构造参数/env 作为注入点，纯函数判定可直接构造——证据 `src/openhands-tools/brain-link.test.ts:62`。

### 2.7 使用方式（A-7）

- SKILL.md:51-53 "How to use this skill"：**"Jump to the stage you are in and read that one file; each is self-contained and ends with its own red lines."** + 提交前扫全局红线 + 源码是事实源。
- 生命周期图（SKILL.md:13-22）标注每步读哪个文件（`└─ orient.md` / `└─ design.md` / `└─ implement.md (+ errors.md · flags.md · permission.md)` / `└─ test.md` / `└─ verify.md`）——入口即路由表。
- 消费模型：**入口注入（小）+ 阶段文件按需 Read（大）**。SKILL.md 是 prompt 型（kimi 官方默认 `type: prompt`，见 `../agent/kimi-code/docs/en/customization/skills.md:44`），加载时只注入 70 行入口；阶段文件是 agent 在对应阶段主动 Read 的（Read 工具调用，读完当步即用）。
- 嵌套限制：官方文档（skills.md:95）"Skill invocations allow up to 3 levels of nesting"——入口 → 阶段文件 → 主题文件为 2 级，在限制内。

## 3. 本项目现状诊断

### 3.1 develop-workflow 当前粒度结构（B-1）

- **单文件 281 行**，`type: prompt`（frontmatter），12 个 `##` 大节：核心流程 / 文档写作纪律（7 小节）/ 工具选型三方案 / 代码审查 / 对抗式审查 / 闭环验证 / 对话纪律 / CLI Harness / Hook 系统规范 / AI 输出行为约束 / 检查 / 完整文档。
- **核心流程节的规则密度**：约 40+ 条，覆盖从"Step 0 任务实例化"到"坑讨论即时落盘"的全程——含委托决策表（5 行）、子模块开发顺序（3 步）、coder 边界条款（4 条）、git diff 验收（4 步）、取证委托判定表（3 行）。
- **无红线机制**：全文无 "red line / 红线" 概念；规则优先级仅体现在 AGENTS.md 的 🔒/📖 分层（check 强制 vs AI 自觉），skill 内部规则平铺。
- **文档写作纪律小节**每节 4-6 条 Do/Don't（Spec/Design/Plan/模块 README/测试/命名/禁用词/移动重构）。

### 3.2 "粒度粗"的具体表现（B-2）

对照 agent-core-dev，本项目 develop-workflow 的问题不是"规则不够"而是**组织方式**：

1. **无阶段划分，单文件全量承载**：Spec/Design/Plan/Implement/Review/Verify 六个阶段被压进一个 281 行文件——核心流程只有一张总表 + 散落各节的补充规则（如"委托验收 git diff"在核心流程里，"检查时机三连"在文件后部的检查节）。agent 做 Implement 时无法"只读 Implement 相关"——文件是整体注入的（prompt 型），全量 281 行规则进上下文。
2. **上下文占用 = O(全部规则)**：与 agent-core-dev "O(当前阶段)"相反。这是用户"上下文占用过大时经常遗忘"的直接机制原因：规则越多、离当前动作越远的规则越容易在执行中被遗忘。
3. **无红线兜底**：没有"全局红线 + 提交前扫描"这道最后防线；规则平铺，遵守与否全凭当步是否恰好想起。
4. **半自包含**：SKILL.md:101 明确"细则以各目录 README 为单一事实源，不在此复制"——设计上是刻意引用外部（specs/README.md、designs/README.md、plans/README.md、audits/README.md、模块开发规范.md、复利工程方法论.md），但代价是 agent 读完 SKILL.md 仍需跳转，跳转 = 上下文再耗散 + 摩擦。
5. **无优先级/易变分层**：架构性不变量（如"依赖红线"）与高频易变的坑教训（如 2026-08-13 刚拍的"模块 README 三节"）同层混放；规则越堆越厚，新规则直接 append。

**已有的好底子**（不重复建设）：模板→实例机制（integration-test-workflow Step 0 实例化到 `project_develop_docs/instance_workflow/`；bug-fix-workflow 明确"不实例化"），与 agent-core-dev 的 workflow/stage 分离是同构的；实例文件 = "任务级执行依据"（防长会话丢失），这是本项目已跑通的防遗忘机制。

### 3.3 本项目防腐化机制现状（B-3）

有，但覆盖不到"skill 内容"：

| 机制 | 现状 | 覆盖 |
|---|---|---|
| 四种 md 定位（AGENTS.md） | README=外部认知 / agent.md=内部自我认知 / devlog=过程记忆 / SKILL=方法论 | 文档职责边界（有 agentMdRules check：≤60 行/≤15 条纪律） |
| check 引擎（27 项） | docCompleteness / workflowCompleteness / planTicketClosure / treeConsistency / docReferenceFreshness / termConsistency / pitfallPreventionSplit / docFlowDiagram / enumDocCoverage / cliContract 等 | **文档的存在性/格式/引用真实性**（docReferenceFreshness 只扫 AGENTS.md + README.md，不扫 `.agents/skills/`） |
| 坑分流闭环 | pit{N} 落盘 → 预防分流 🔒 check / 📖 agent.md / 📖 workflow / 案例 | 坑不复发（但"预防进 workflow"靠自觉） |
| Resolve SUT 对齐 | 2026-08-13 已写入 develop-workflow | 测试防腐化 |

**缺口**：skill 内容与代码事实的一致性没有程序化兜底——skill 引用的路径/命令/工具名失效（如 plan 命令数过时、坑 4）只能靠"改代码时记得改 skill"。kimi-code 的"生成式 manifest + CI 保鲜"在本项目不存在；"改完代码同步更新 AGENTS.md/skill"（AGENTS.md 书写原则 8）是自觉约束。
## 4. 差距对照表

| 机制 | agent-core-dev | 本项目现状 | 差距 |
|---|---|---|---|
| 阶段化 | 5 阶段文件，按任务时序拆，每文件 32-295 行 | develop-workflow 单文件 281 行，六阶段混放 | **缺阶段文件划分**（核心差距） |
| 消费模式 | 入口 70 行注入 + 阶段文件按需 Read，O(当前阶段) | prompt 型全量注入 281 行，O(全部规则) | **缺入口化拆分**（上下文占用大的直接原因） |
| 自包含 | 每文件 self-contained，"work without reading docs" | 引用 6+ 外部 README，需跳转（刻意为之） | 半自包含（部分可保留——项目规范声明放 check.config.json 是本项目正解） |
| red lines | 全局 12 + 阶段 + 主题三层，提交前扫全局红线 | 无红线概念 | **缺红线分层** |
| 防腐化 | 生成式 manifest + `--check` + CI 保鲜；开发即校正 | check 管文档格式/引用，不扫 skill 内容 | **缺 skill 内容级保鲜**（可低成本移植） |
| workflow 独立 | align/commit-align/server-align（迁移场景） | 模板→实例（integration-test/bug-fix/e2e-*，任务类型场景） | ✅ 同构已具备（维度不同，无需改） |
| Resolve SUT | test.md 一字规则 + 例外 | 2026-08-13 已对齐（生产入口工厂 + 注入点） | ✅ 已吸收 |
| 结构可机检 | 无（skill 本身无 check） | agentMdRules 先例（≤60 行/≤15 条） | 可借鉴到 skill：阶段文件必须有 ## Red lines 节 |

## 5. 重构建议（可直接进 plan 的粒度）

### 5.1 目标：develop-workflow 拆成"入口 + 阶段 + 主题"三层（保留模板→实例与 check）

```mermaid
flowchart LR
    subgraph 入口
        SKILL["SKILL.md 生命周期图 + 全局红线 + 路由表 ≤70 行"]
    end
    subgraph "阶段（按需 Read）"
        O["orient.md Stage1 任务开始 实例化+进模块读agent.md+委托决策"]
        D["design.md Stage2 Spec+Design 写作纪律+决策登记+README三节"]
        I["implement.md Stage3 实现 委托边界+git diff验收+代码规范"]
        T["test.md Stage4 测试 Resolve SUT+测试面+熔断分流"]
        V["verify.md Stage5 验证 闭环验证+提交前checklist+扫全局红线"]
    end
    subgraph "主题（条件加载）"
        DW["doc-writing.md 文档写作全集（命名/移动/禁用词）"]
        RC["review-check.md 代码审查+对抗式审查+检查时机"]
    end
    SKILL --> O --> D --> I --> T --> V
    D -.设计决策点.-> DW
    V -.提交前.-> SKILL
    I -.审查时.-> RC
```

**拆 8 个文件**（现 3 个：SKILL/cli-harness-spec/hook-spec → 8 个，cli-harness-spec.md、hook-spec.md 保持不动）：

| 文件 | 管什么（内容来源） | 行数预算 |
|---|---|---|
| `SKILL.md` | 入口：生命周期图（Spec→Design→Plan→Implement→Review→Verify 每步标注读哪个文件）+ 阶段列表 + 全局 red lines 10 条 + workflow 索引（integration-test/bug-fix/e2e-*）+ "How to use"（跳读 + 提交前扫全局红线） | ≤70 |
| `orient.md` | Stage 1 任务开始：Step 0 任务实例化（instance_workflow/develop/）+ 进模块先读 agent.md（四种 md 定位）+ 委托决策表（5 行）+ 新模块开发顺序（先写 agent.md→委托 coder→主 agent 验收）+ 取证委托判定表 | ≤80 |
| `design.md` | Stage 2 Spec+Design：Spec 写作纪律（结论非讨论/核心决策登记/测试接缝/单一主题）+ Design 写作纪律（终态无噪音/mermaid 硬性/类型先行）+ 模块 README 三节（领域设计 placement tree/端点白名单/接线）+ 引用而非复制 | ≤100 |
| `implement.md` | Stage 3 实现：coder 委托边界条款（4 条）+ 委托验收 git diff 检查（4 步）+ 代码规范（依赖红线→check/错误码 ERR_XXX/避免硬编码路径）+ 工具选型三方案 | ≤90 |
| `test.md` | Stage 4 测试：Resolve SUT 原则（生产入口工厂 + 注入点 + 纯函数例外）+ 测试面（单元/协议层/双端等价）+ 单测抓"真实形态失效"+ 测试中发现 bug → 退出走 bug-fix-workflow | ≤60 |
| `verify.md` | Stage 5 验证：闭环验证（自测试检查所有原始目标 + `--strict` 判绿）+ 检查时机五连（写完文档立即 check/grep 参考源特征词/checklist 逐项核对/三件套对照代码写/改动后全量同步）+ 提交前 checklist（walk 各阶段红线 → 重扫全局红线一次） | ≤50 |
| `doc-writing.md`（主题） | 文档写作纪律全集：命名与放置 + 移动/重构纪律 + 文档引用禁用词豁免用法（现 SKILL 的散节归拢） | ≤70 |
| `review-check.md`（主题） | 代码审查（5 支柱/分级处置）+ 对抗式审查（维度/每次 new 不 resume/结果处置）+ Agent 职责路由（模块级 reviewer 文件） | ≤90 |

**迁移路径（单 plan 完成）**：① 按上表拆文件（内容为物理搬移 + 少量重写）；② SKILL.md 重写为入口（生命周期图 + 全局红线）；③ 新增 check 项（见 5.3）同批上线——**拆文件和保鲜 check 必须同批**，否则文件变多腐化面变大；④ `npm run check -- --strict` 判绿；⑤ 对照本报告逐条自测（拆后每个阶段文件能独立读通）。

### 5.2 red lines 分层草案（可直接抄进 SKILL.md 的全局 10 条）

全局红线 = 从 AGENTS.md 硬规则 + develop-workflow 高频坑提炼的跨阶段不变量，每条 ≤25 字 + 标注展开处：

```text
1. 开工前先认领 plan（待实施→进行中，一次一个），干完改已完成。(orient.md)
2. 进模块先读 agent.md；无 agent.md 先补再开发。(orient.md)
3. 新模块/独立子模块必须委托（决策表命中即定）；主 agent 下场须在 plan 记录理由。(orient.md)
4. coder 只改代码文件，不碰 .md；文档唯一修改方 = 主 agent。(implement.md)
5. 验收第一步 git diff --stat 核对改动范围 vs plan 变更范围。(implement.md)
6. spec 必须含用户拍板引用；design 必须含 mermaid 图；写完文档立即 check --strict。(design.md)
7. 测试不 new 生产服务绕过接线——经生产入口解析 SUT，注入点给替身。(test.md)
8. 测试中发现被测代码 bug → 退出测试流程走 bug-fix-workflow，禁止顺手修。(test.md)
9. 自测试检查所有原始目标；验证不过不提交；check 必须 --strict 判绿。(verify.md)
10. 坑讨论即时落盘 devlogs，预防分流 🔒/📖/案例；交付必须终端展示。(verify.md)
```

分层原则：**稳定不变量进全局红线（少改），易变细节进主题文档（可频繁改）**——本项目规则是坑驱动（时效性强），架构性不变量（3/4/7/9）与坑教训（6/8/10）分开，坑教训升级为稳定规则时才上提。

### 5.3 防腐化三件套（回应"防止工作流文档腐化"）

1. **check 新增 `skill-freshness` 检查项（🔒，同批上线）**：借鉴 agentMdRules（`project_develop_docs/specs/project/check.config.json` 已有 `agentMdRules` 配置项先例）——对 `.agents/skills/` 下 SKILL.md（或 develop-workflow 目录全部 md）检查：
   - 引用的路径/命令/工具名真实存在（复用 docReferenceFreshness 的 rootPrefixes 判定逻辑，扩展 files 到 `.agents/skills/`）
   - 结构规范：阶段文件必须含 `## Red lines (this stage)` 节；SKILL.md 必须含全局红线节——结构可静态检查，防拆完的文件夹又长回"无红线"形态
   - 规则条数上限（阶段文件 ≤ 15 条红线，防止拆完每个文件又膨胀回单文件状态）
2. **委托验收 git diff 加一步**（develop-workflow 现有 4 步验收 → 5 步）：`git diff` 后检查 develop-workflow/check.config 引用的路径/命令是否被本次改动影响（skill 引用新鲜度核对）——kimi-code"开发即校正"的机械化版本。
3. **实例经验回流模板**：integration-test-workflow 已有实例清单，补充"实例执行中发现模板缺失 → 回流模板"的显式动作（模板防膨胀的正面机制：实例场景专属细节进实例文件，模板只留方法论——现状 integration-test-workflow 已有此表述，落地为强制节）。

### 5.4 保留不动的东西

- 模板→实例机制（integration-test-workflow / bug-fix-workflow / e2e-*）——已与 agent-core-dev workflow 同构，不动
- 四种 md 定位 + 模块三件套（agent.md/README/devlog）——不动
- cli-harness-spec.md / hook-spec.md——已独立，不动
- check 引擎配置的其余 26 项——不动（仅新增 skill-freshness）
- `type: prompt` 不变（kimi 官方默认类型，本项目的按需加载靠 whenToUse 触发，与 agent-core-dev 一致）
## 6. 风险与取舍

1. **过重风险（参考 kimi-code 会不会过度工程）**：agent-core-dev 20 文件服务于一个大型 monorepo 包（`packages/agent-core-v2` 数百源文件）；本项目规模小得多，拆到 8 文件已是上限。缓解：只拆 develop-workflow（主流程），其余 skill 不动；行数预算卡死（stage ≤100 行）；拆后"规则只减不增"（搬移为主，不新增规则——本报告只做组织重构，不做规则增补）。
2. **文件变多 = 腐化面变大**：8 个文件比 1 个文件的引用失效概率高一个量级——所以 5.3 的 skill-freshness check 必须与拆分同批上线，否则拆分加速腐化（本重构最大的执行纪律：**拆文件与加 check 是同一笔 plan，不允许先拆后补**）。
3. **消费模式技术前提**：拆分的效果取决于"入口注入 + 阶段文件按需 Read"真实发生——SKILL.md 只剩入口后，主 agent 是否会在对应阶段主动 Read 阶段文件？风险是"入口太小被忽略，阶段文件没人读"。缓解：入口生命周期图每步明确"读 X.md"（agent-core-dev 同款路由表）；SKILL.md 保留足够触发信息（不拆到"入口无法独立执行"）；官方 3 级嵌套限制内（入口→阶段→主题 = 2 级）。
4. **规则时效性差异**：kimi-code 的红线是架构性不变量（DI 约束，稳定）；本项目规则高度依赖坑教训（2026-08-13 刚拍"模块 README 三节"）——红线频繁变动会让"全局红线"失去权威感。缓解：分层策略（5.2）——只有稳定不变量上提全局，坑教训先留主题文档，多个 plan 周期稳定后才上提。
5. **与现有文档体系的兼容**：AGENTS.md 的「按需加载的规范知识」节引用了 develop-workflow 的 skill 路径——拆分后该节描述（"开发流程（spec→design→plan→review→verify、文档写作与整理纪律、CLI Harness 标准、Hook 开发规范、工具选型、闭环验证）→ develop-workflow skill"）仍指向目录级，无需改；但 AGENTS.md 结构树中 develop-workflow 的展开描述需同步（tree-consistency check 兜底）。
6. **取舍声明**：本报告不解决"规则本身是否正确"（如委托决策表的边界是否合理），只解决"规则的组织与保鲜"——粒度细化是用户诉求，规则内容调整是后续迭代，避免 scope creep。

## 结论

**核心发现（3 条）**：
1. agent-core-dev 防遗忘的第一机制不是"规则更细"，而是**消费模式**：入口 70 行（生命周期图 + 12 条全局红线）注入，细则在阶段文件按需 Read——上下文占用 O(当前阶段) 而非 O(全部规则)。本项目 develop-workflow 281 行单文件 prompt 型全量注入，是"上下文占用过大时遗忘"的直接机制原因。
2. **red lines 三层分层 + verify.md 提交前"重扫全局红线一次"** 是低成本高收益的兜底：12 条跨阶段不变量 = 一次扫描的防漏清单，本项目完全没有这道防线。
3. 防腐化不能靠"记得改文档"：kimi-code 用生成式 manifest（`gen:config-manifest --check` + CI 测试）保鲜；本项目可低成本移植 = check 引擎新增 `skill-freshness` 检查项（skill 引用路径/命令真实存在 + 结构规范），把"文档腐化"从 📖 自觉升级为 🔒 程序强制。

**重构落地建议一句话**：把 develop-workflow 拆成"入口（≤70 行）+ 5 阶段 + 2 主题"8 个文件，全局 10 条红线 + 阶段级红线分层，skill-freshness check 与拆分同批上线（拆文件与加 check 是同一笔 plan），保留模板→实例机制与四种 md 定位不动。
