---
name: develop-workflow
description: 开发流程规范 — 复利工程方法论 + 模块开发规范。定义如何开发新功能（spec→design→plan→verify）、文档写作与整理纪律、工具选型、闭环验证。当开始开发新功能、修改代码、写 spec/design/plan、整理/移动/归档文档、选择工作流或工具时使用。
type: prompt
whenToUse: 开始开发新功能、修改代码、写 spec/design/plan、整理/移动/归档文档、选择工具或工作流、需要闭环验证时。
---

用户要求开发或修改 本项目的功能。

---

# 开发流程规范

## 核心流程

**磨刀不误砍柴工** — 先 spec → design → plan，再写代码。跳过即返工。

```
Spec → Design → Plan → Implement → Review → Verify
```

| 阶段 | 产出 | 谁负责 | 细则（单一事实源） |
|------|------|--------|--------------------|
| Spec | `project_develop_docs/specs/{模块}.md` | 人和 AI 讨论 | `specs/README.md` |
| Design | `project_develop_docs/designs/{模块}.md` | AI 起草，人确认 | `designs/README.md` |
| Plan | `project_develop_docs/plans/{phase}-{模块}.md` | AI 写，人批准后执行 | `plans/README.md` |
| Implement | 代码 + 测试 | AI 写，人审查 | 代码规范（`模块开发规范.md` §5） |
| Review | 审查本次新增/修改代码（加载 `code-review` skill）+ 大任务开对抗式审查子 agent | AI 自主执行 | `code-review` skill + 本文档「对抗式审查」节 |
| Verify | 测试通过 + 闭环验证 | AI 执行 | 本文档「闭环验证」节 |

**Step 0：开发任务实例化（生成聚焦执行依据文件）**：开发任务开始（认领 plan / 用户给开发任务）时，**先生成当前任务的聚焦执行依据文件**到 `project_develop_docs/instance_workflow/develop/{slug}.md`（用户拍板位置——任务级执行依据，入库持久；`{slug}` 不带 workflow 后缀），内容：
- 当前阶段 + 本阶段步骤（Spec/Design/Plan/Implement/Review/Verify 到哪了）
- **本任务判据/验收要点**（从 plan 提炼的聚焦版——不用翻 27+ 个 plan）
- **关键决策/上下文**（拍板原话/接口签名/坑——防长会话压缩丢失）
- 待确认项

**依据实例文件执行**：实现/验收对照实例文件，阶段切换/完成时更新——plan ticket 管项目级状态（入库闭环），实例文件管任务级执行聚焦（防丢失/防跑偏），两者粒度不同、互补（来源：用户拍板——"workflow 可以直接看，plan 文件太多看不过来，主 agent 做着做着丢失 plan 信息"；与 integration-test-workflow 的 Step 0 同构）。

**进模块先读 agent.md**（三种 md 本体论落地）：开发 `src/{模块}/` 的代码前，先读 `src/{模块}/agent.md`（模块 AI 开发指南：世界观 Scope 归属 / 接口规范落点 / 开发纪律 ≤15 条 / 文档地图）——对齐 kimi-code "follow the nearest AGENTS.md"。agent.md 是内部主体自我认知（怎么改），README 是外部认知（怎么用），spec 是契约（决策表）。无 agent.md 的模块 → 先读 spec 决策表 + README + 模块 reviewer 文件（.agents/agents/）。

**子模块开发委托（主 agent 架构统筹 → coder/module-dev subagent 独立实现）**：主 agent 是架构统筹者，不该被子模块实现细节耗散上下文（委托机制已就位——kimi 原生 Agent 工具 + `.agents/agents/module-dev.md`；旧 `src/subagent-runtime/` 已归档，plan 36）。**委托是默认路径，不是可选项**——判定见下。

**① 委托决策表（开发前先判定，按行自上而下命中即定）**：

| 场景 | 判定 | 依据 |
|------|------|------|
| 新模块 / 独立子模块（有 spec/design/plan 契约或边界清晰） | **必须委托** | agent.md 是给 subagent 的任务书；主 agent 下场 = 上下文耗散 + 无法并行 |
| 跨模块接口变更（改多个模块的公共签名/类型） | **先设计再委托** | 接口决策属架构统筹：主 agent 定接口边界，subagent 实现各模块 |
| 批量同构任务（多个相似模块/文档） | **AgentSwarm 委托** | 并行省上下文（实测 13 模块省 ~10x） |
| 小修复 / 单点改动（<50 行、无接口变更） | 可自己开发 | 委托开销 > 收益（派发 + 验收 > 直接改）；**但 bug 修复例外——委托 coder（读模块 md 改；改不好 = md 描述不规范 → 修 md 回流再重试，主 agent 不下场掩盖 md 缺口）**，见 bug-fix-workflow Step 3 |
| 深耦合重构（需全局架构判断） | 自己开发（**须在 plan 记录理由**） | 例外路径，显式化防滥用 |

**② 新模块开发顺序（强制序列——先写任务书，再委托）**：

1. **先写 `src/{模块}/agent.md`**（4 节模板：世界观 Scope 表 / 接口规范落点 / 开发纪律 ≤15 / 文档地图；≤60 行，模板见 `project_develop_docs/designs/agent-md.md`）——**agent.md 是给 subagent 的任务书，不是事后文档**；从 spec 决策表 + 参考源映射表（`project_develop_docs/参考源映射表.md`）提炼，对照代码取证
2. **委托 coder subagent**：`Agent(run_in_background=true, subagent_type=coder)`，prompt 含：a) **先读 `src/{模块}/agent.md`**（任务书）；b) 任务描述（做什么 + 验收标准 + 不改动边界）；c) "实现 + 测试，**只改代码文件**（见下方边界条款）；**不修改 .md 文档**（README/AGENTS.md/spec/design/plan 等由主 agent 同步）"；d) 输出 SubagentResult（改动摘要 + 测试结果 + **文档改动需求清单**——需要同步的文档列给主 agent 处理）
3. **主 agent 验收**（委托不降低质量门）：`npm run verify` + 抽查 agent.md 纪律逐条对照代码 + **核对 coder 改动文件类型**（git status 出现 .md 等非代码文件改动 → 处置：主 agent 接管文档或退回）+ 对抗式审查（Review 阶段，只读 explore）

**⑤ 委托验收 git diff 检查（主 agent 软约束——高频习惯动作，坑 4）**：

> **背景**：plan 变更范围漏文件 / spec 命令数过时（坑 4）根因 = 主 agent 没核对"实际改了哪些文件"。git diff 是确定性信息（改了啥一目了然），且是每次委托验收必做的动作——把它固化成主 agent 验收的第一步（组长审批组员代码改动的本能），一致性检查自然融入习惯链（用户拍板："利用 git diff 确定性信息机制写进 workflow，主 agent 每次验收 git diff 查修改范围 → 文档一致性检查和补齐"）。
>
> **验收第一步必做 `git diff --stat`（或 git status）**，然后对照：
> 1. **改动范围 vs 任务书/plan 变更范围**：coder 改了任务书外的文件 → 问为什么（越权？遗漏？）；plan 变更范围缺实际改动文件 → **补进 plan**（plan 可复现性）
> 2. **代码改动 vs 文档一致性**：改了命令/接口/工具/枚举 → 检查对应文档同步（spec 命令面、help --json、README、agent.md 纪律、模块结构树）——缺则**主 agent 补齐**（或记文档需求清单）
> 3. **文档改动 vs 边界条款**：coder 改了 .md → 按④边界条款处置（主 agent 接管/退回）；主 agent 自己改文档后同样 git diff 自查一致性
> 4. **检查结果进交付汇报**：git diff 结论（改了哪些文件/一致性处置）写进对话回复（交付纪律）——主 agent 汇报时习惯性带出"本次改动范围 + 一致性检查结果"

**④ coder 委托边界条款（软约束——coder 只做 coding，不碰文档）**：

> **背景**：kimi 原生 coder 天生被授权修改文档（工具集含 Write/Edit 无文件类型过滤 + 角色文本无"只改代码"边界，见 `research/2026-08-10-2200-kimi-coder-doc-modification.md`）——软约束是当前唯一手段（workspace 物理隔离不可行、权限 deny 影响 session 级，均不采用；根治方向 = 自研 agent runtime 做受控 subagent，见 `research/2026-08-10-2210-openhands-sdk-agent-runtime.md` roadmap）。
>
> 1. **coder 只改代码文件**：白名单 extensions（`.ts/.js/.mjs/.json/.py/.sh` 等非 `.md` 文件）——创建/修改 `.md` 文档（README/agent.md/spec/design/plan/AGENTS.md/devlogs 等）**一律不做**，即使任务书提到"文档同步"
> 2. **文档改动需求回报主 agent**：coder 发现需要同步的文档（模块 README 更新、spec 决策登记、AGENTS.md 结构树等）→ 列入交付报告"待主 agent 处理"清单，不自行改
> 3. **主 agent 是文档唯一修改方**：委托验收时核对改动文件类型，非代码文件改动处置（接管/退回）；文档由主 agent 或 doc-reviewer 处理
> 4. **例外**：任务书明确"本任务含文档工作"（如纯文档任务）时不受此限——但默认不写文档，宁缺勿动

**与对抗式审查的区别**：委托是 Implement 阶段（可写，coder），审查是 Review 阶段（只读，explore）——两者不冲突，委托完必审。**主 agent 亲自开发的例外**（决策表第 5 行）必须在 plan 记录理由——"为什么这个模块必须主 agent 下场"显式化，防止"自己下场"成为默认。

**③ 取证委托（开发/设计过程中的只读事实查证 → explore 子 agent）**：主 agent 需要"跨项目/跨模块事实"（外部项目源码语义、API 形态、wire 序列化、参考源对照、checker 规则）时，**委托 explore 子 agent 取证，主 agent 只消费结论**——不自己 Read/Grep 大段外部代码（上下文耗散 + 结论不聚焦；坑 68 教训：plan 19 主 agent 自己 grep 壳/kimi 源码取证 + 盲信审查断言）。

| 场景 | 判定 | 依据 |
|------|------|------|
| 跨项目事实查证（外部项目源码/API/wire 形态——壳、kimi、参考源） | **必须委托 explore** | 外部代码量大，主 agent 自己读 = 上下文耗散；结论须可核（文件:行号 + 原文摘录） |
| 跨模块事实查证（本仓库其他模块实现/接口/checker 规则，需追溯 >3 处） | 委托 explore | 单文件已知路径直接 Read（工具指南：已知路径直接 Read 不走 explore） |
| 已知单文件细节核对（路径已知、单点确认） | 直接 Read | explore 派发开销 > 收益 |

- explore 只读（无写权限），天然匹配取证性质；prompt 要求输出**结论 + 证据（文件:行号 + 原文摘录）**，主 agent 可核
- 与对抗式审查的区别：审查复核"已完成改动"（Review 阶段，结果导向分级清单）；取证查"开发前/中事实"（Design/Implement 阶段，证据导向文件:行号）——同为 explore 只读，场景不同
- 与委托的区别：委托 = coder 可写实现；取证 = explore 只读查证

**每篇文档顶部必须有**（`doc-completeness` check 强制）：
```markdown
> 创建日期: 2026-07-31 14:30
> 场景: 为什么做这个
```
创建日期格式严格 `YYYY-MM-DD HH:MM`（24 小时制，精确到分钟；不可考用 `00:00`）。

## 文档写作纪律（Do / Don't）

> 本节是执行纪律（防再犯清单）；写作细则以各目录 README 为单一事实源，不在此复制。

### Spec — 结论，不是讨论

- **Do**：把讨论消化成确定性结论再写；写功能范围（什么要做 / 什么不做）；核心决策必须登记（决策内容 + 用户原话/决策过程理由 + 落点）；画测试接缝（在哪测，见 `specs/README.md`「测试接缝」）；大块工作输出决策地图（wayfinder 内化，见「决策过程」）；一个 spec 只回答一个主题；跨主题引用而非复制
- **Don't**：不 interview 用户（直接综合已知讨论，像 `to-spec` 那样）；不写具体文件路径（会很快过时，写模块/接口）；不贴讨论流水账、实时状态（"待拍板/暂存此处"）——**但"为什么排除 A 选 B"的决策 reasoning 必须写**，那是给 AI 的上下文
- 细则：`specs/README.md`（状态铁律 / 核心决策登记 / 什么不做 / 测试接缝 / 决策过程 / 单一主题 / 结论性文档 / 引用而非复制）

### Design — 目标终态，无噪音

- **Do**：描述系统最终形态（目标终态）；必须含 mermaid 图（架构图 + 流程/时序图）；类型先行（先写 types.ts）；写边界与依赖
- **Don't**：不写过程标记（`已定案`/`待定`/`MVP 先做 X`）、实施顺序（Phase/步骤——属于 plan）、演进说明（roadmap）、背景讨论（为什么改掉 v1 的表述——属于 research/devlog）
- 细则：`designs/README.md`（终态优先 / 流程图硬性要求 / 内容归属表）

### Plan — 可执行的分步（ticket 机制）

- **Do**：顶部有状态 + 关联 spec/design 路径 + **Blocked by**（依赖的 plan）；变更范围（含明确"不改动"）；**验收标准**（可验证 checkbox，ticket 标准）；每步有文件/改动/验证/回滚
- **Don't**：前置条件（spec/design 未确认）不满足就开写；步骤里写无法验证的模糊动作
- **Plan 推进（认领/frontier/blocking，仿 mattpocock ticket，软约束）**：
  - **开工前先认领**：找 frontier（`plans/` 下 状态=待实施 + Blocked by 全部已完成 的第一个）→ 状态行改"进行中"——先认领后开工，防并发抢票
  - **一次只认领一个 plan**，干完改"已完成"再拿下一个
  - **解阻判定**：Blocked by 引用的 plan 状态都=已完成
- 细则：`plans/README.md`（模板 / 归档约定 / Plan 推进）

### 模块 README — 领域设计/端点/接线必写（2026-08-13 用户拍板）

> **背景（坑 86）**：只改 plan 不写 README → 集成测试反复小修小补（coder 读 README 改不对）。**模块 README 是 coder/集成测试的领域知识源**——领域设计、暴露端点、模块间接线必须写在 README，让读 README 就能改对，不靠集成测试拖。

- **Do（模块 README 必含三节，参考 kimi-code agent-core-dev 三规范映射）**：
  1. **领域设计（placement tree，design.md §7 格式）**：`domain: 名（owning scope）` + `serves（谁用我 + 接入方式 MCP/CLI/WS）` + `exposes（接口/端点按 scope）` + `depends（依赖谁 + calling style direct/event/hook）`——只列真实接口，不为对称补空
  2. **暴露端点白名单（edge-exposure.md §1/§6 映射）**：工具面/API = 白名单——列出全部可调端点（工具名/端口/参数），未知 → 拒绝；**裸能力必须 wrap**（如大脑文件写不暴露 path 参数 → cu_save_* 命令内固定路径）
  3. **模块间接线（谁连谁）**：文字/ascii 图描述跨模块调用链（如 大脑 → brain-link → 门面 → 壳 → 小脑）——集成测试前必读，避免"不知道谁连谁"反复试错
- **Scope 归属表**（状态身份 keyed by + 生命周期）继续保留（既有规范）
- **触发时机**：新增/修改模块功能（工具/端点/接线变化）→ 同步 README 对应节；**改完代码后 README 不留过时描述**（硬规则）
- 细则：参考 `src/openhands-tools/README.md`（placement tree + 端点白名单 + 接线实例）+ `src/openhands-client/README.md`（接线实例）

### 测试 — Resolve SUT（2026-08-13 对齐 kimi-code test.md）

> **核心原则（test.md「Resolve SUT in tests」）**：**通过生产路径解析被测系统**——经生产入口/工厂启动，依赖经注入点提供测试替身；**不 `new` 生产服务绕过接线**。本项目无 DI 容器，等价物 = 生产入口工厂 + 构造注入点。

- **通过生产入口解析 SUT**：如 brain-link 用 `startBrainLinkServer({input, output, goalMemoryRoot?})`（生产工厂）而非 `new BrainLinkServer`（见 `src/openhands-tools/brain-link.test.ts:62`）；e2e-mcp 用 `handleCall` + `setClientFactory(mock)`（生产分发 + 依赖注入点）
- **依赖注入点 = 构造参数/env**：测试注入临时目录/替身（如 `goalMemoryRoot`），对应生产 env（`GOAL_MEMORY_ROOT`）——测"接线后的行为"，不测"孤立类"
- **纯函数可直接调用**：无依赖的判定函数（`decideApprovalGate`/`decideBashSandbox`）可直接构造（test.md：纯函数/无 `@IService` 依赖可 new）——但**协议层/分发层必须走生产入口**（stdio PairIO / handleCall）
- **测试面**：单元（纯函数判定）+ 协议层（生产入口 + PairIO 走完整链路）+ 双端等价（生成产物行为校验）——**单测要能抓"真实形态失效"**（坑：ACP title 形态/mcp__ 前缀/pydantic 类名，2026-08-13 集成验证教训——测试输入用真实运行时形态，不只接口形态）
- 细则：参考 `src/openhands-tools/brain-link.test.ts`（生产入口 + PairIO 模式）

### 文档命名与放置

| 文档类型 | 命名 | 放置 | 易犯错误 |
|---------|------|------|---------|
| research | `YYYY-MM-DD-HHMM-{slug}.md` | `project_develop_docs/research/` | 只写日期前缀漏 `HHMM` 分钟（`rules` 的 file-naming 已强制，check 拦截） |
| spec/design | `{模块}.md` 或多份时 `{模块}/` 聚簇 | `specs/` / `designs/` 按**模块归属** | 按主题散放/放错模块目录 |
| plan | `{phase}-{模块}.md` | `plans/` | 不带 phase 前缀 |
| 归档 | 保留原文件名 | `{目录}/archive/`（plan 按 `archive/{模块}/`） | 删掉旧版本而非归档 |

### 文档引用禁用词（term-consistency 豁免用法，坑 67）

- 引用含禁用词（如 `turn`）的**外部/源码路径**（kimi 的 `turn-step.ts`）：用完整路径（`packages/agent-core/src/loop/turn-step.ts`——`/` 前缀触发 pathRef 豁免）；**不用反引号包裹裸文件名**——反引号豁免仅对引号**直接包裹词本身**（`` `turn` ``）生效，`turn-step` 后接 `-` 不豁免（check 实测）
- 确需引用禁用词概念本身（如描述存量 API）：引号包裹 + 加注（AGENTS.md「写作话语体系」约定），不得裸写

### 文档移动 / 重构纪律（移动 ≠ 搬运）

1. **移动后必须重审内容**：内容是否与当前代码/最新版本同步（如 design 从 v1 移到新位置，内容仍是 v1 = 误导读者）
2. **更新所有引用**：grep 旧路径全局替换；同步更新 `specs/designs/plans README` 索引、`AGENTS.md` 项目结构树、`module-index.md`、`check.config.json` 的 docRef/baseline
3. **归档动作**：被取代的版本进 `archive/`，不删除；归档文件保留原头部，标注被什么取代

## 工具选型三方案

先列出三个方案，评估"太重、太轻、刚好"，再决定：
- 太重 → MCP server（细粒度，远程场景）
- 太轻 → 手写适配器（耦合，每次改代码）
- 刚好 → CLI Harness 标准（JSON-in/JSON-out，任何合规 CLI 可用）

优先 GitHub 10k+★ 的成熟工具，不造轮子。

## 代码审查（强制）

**每次新增/修改代码后，先自主加载 `code-review` skill 审查本次变更，再进入验证。** 不审查 = 交付不完整。

- **触发时机**：Implement 完成后、Verify 之前；快速修复同样适用（修完即审）
- **审查范围**：本次改动的文件（不审查无关代码）
- **审查框架**：5 支柱（正确性/安全性/可维护性/性能/测试），分级 🔴 阻塞 / 🟡 建议 / 💭 小改进
- **结果处置**：🔴 必须修复后才算完成；🟡/💭 可保留，落盘到 `project_develop_docs/audits/` 追踪（写审计或 postmortem 时附审查结论）
- **完整框架**见 `project_develop_docs/audits/README.md`；审查 lens（slop/test）见 `code-review` skill

## 对抗式审查（独立视角，大任务必做）

**实施完成后（验收前），开后台对抗审查子 agent 复核本次开发过程。** 代码审查查"代码对不对"，对抗审查查"流程合不合规 + 决策与实现是否一致"——主 agent 有认知盲区（改了 A 忘同步 B、中途拍板没登记 plan、design 承诺没落地），独立视角才能发现。

- **触发时机**：Implement + 文档三件套完成后、验收（verify）之前；大任务（多文件/跨文档/长会话）必做
- **开法（每次 new，不 resume）**：后台 `Agent(run_in_background=true, subagent_type=explore)`，prompt 先让它读模块级 reviewer 文件（`.agents/agents/{模块}-reviewer.md` / `{模块}-doc-reviewer.md`）拿模块知识（spec 决策表/已知坑），再明确"对抗式审查、只读、以文件系统+git 为证据"。**审查一律新实例**——resume 实例带"上次审过"预设，对抗强度衰减（04-openhands-cli 二轮实证：resume 的 agent-7 漏检 help required，第一轮就该看到）；新实例零预设，按 spec 逐条重新对
- **维度**（大任务可拆两个子 agent 分工）：
  - **流程与文档**：plan ticket 状态/认领/归档、baseline 只减不增、文档规范（design 无过程残留/spec 决策登记/doc-completeness/no-user-path）、模块 README 同步、git 提交边界、devlogs/audits 完整性
  - **代码与 spec 对照**：spec 决策表逐条 vs 实现、事件透传彻底性、scope 原语自洽、死代码/残留、测试覆盖、决策改了没更新 spec
- **结果处置**：🔴 必须修（验收前）；🟡/💭 落盘 audits/ 追踪；审查结论写入 03 式审查报告（audits/）；**审查建议落地必重跑 check/test 自证**——以工具实测结果为准，不盲信审查文字（坑 67：审查 agent 断言"反引号即豁免 turn"有误，照做后 check 仍报 error）
- **依据**：03-openhands-locator-fix 实践——单 agent 全量发现 18 问题（2🔴+8🟡+8💭），其中约 8 个是认知盲区（软约束防不住）；两 agent 分工验证中；04-openhands-cli 两轮重审实证——resume 实例二轮对抗衰减（漏 help required），**重审/每轮审查改 new 实例**（用户拍板）

### Agent 职责路由（模块级审查专家）

**审查专家按模块划分**（目录即信息：`.agents/agents/{模块}-reviewer.md` + `{模块}-doc-reviewer.md`）——审查知识（模块 spec 决策表/已知坑/scope 原语）**固化在 agent 文件正文**，主 agent 每次只需一句"审查 X 模块的改动"，不重复传审查知识（节省主上下文）；审查过程在 sub-agent 独立上下文（不回流）。

- **代码审查** → `{模块}-reviewer`（如 `openhandsclient-reviewer`，已建）；对照该模块 spec 决策表逐条验证
- **文档/流程审查** → `{模块}-doc-reviewer`（如 `openhandsclient-doc-reviewer`，已建）；审 plan ticket/baseline/文档规范/git 治理
- **新模块开发** → 建新模块级 reviewer 文件（复制现有模块模板，改模块上下文：spec 决策表 + 已知坑）；通用审查方法论各文件重复抄（磁盘成本忽略，换来自包含）
- **实例开法（每次 new，不 resume）** → 审查一律新实例：`Agent(run_in_background=true, subagent_type=explore, prompt=...)`，prompt 先让它读模块 reviewer 文件注入知识；**不 resume 审查实例**（resume 官方语义 = "continue the same task"，重审诉求是"换个视角重新对"，两者冲突——resume 仅限同一批未完成工作的继续，非审查场景）
- **历史实例追溯** → 模块 README「审查」节记录"上次审查实例 + 时点 + 发现要点"（就近原则：src/{模块}/README.md）——仅供追溯（谁审的/发现了什么），**新建不用实例 id**（知识在 reviewer 文件，已固化"已知坑"节）
- **审查实例开法步骤（零上下文可执行）**：
  1. 选 reviewer：代码/spec → `{模块}-reviewer`；文档/流程 → `{模块}-doc-reviewer`（`.agents/agents/`，新模块先建文件——复制模板改模块上下文：spec 决策表 + 已知坑）
  2. 开新实例：`Agent(run_in_background=true, subagent_type=explore, prompt=...)`——prompt 含：a) 先读对应 reviewer 文件拿模块知识；b) 审查维度；c) "对抗式审查、只读、以文件系统+git 为证据"；d) 输出分级清单（🔴/🟡/💭 + 结论）
  3. 处置：🔴 修（验收前）；🟡/💭 落盘 audits/；审查结论写审查报告（audits/）
- **workflow 只承载规则**（何时选/建哪个 agent），**不承载映射**（哪模块用哪个 agent id——模块在演进，映射动态决定）

## 闭环验证（最重要）

每个功能完成时，**用代码验证代码**：
1. 写代码 → 2. 写测试 → 3. 写自测试命令（如 `npm run verify`）
4. 自测试命令检查**所有**原始目标，不只最后改的那个
5. 验证不通过 → 停止提交，修好再继续
6. **check 必须 `--strict` 判绿**（error 时退出码非 0，可机械拦截）——`npm run verify` 已内置 `check -- --strict`；手跑 check 判绿同样加 `--strict`（坑 67：默认 check error 时 exit 恒 0，"全绿"假象）

## 对话纪律

- 用户说"讨论方案" → 先用 `/grill-me` 拷问方案，再写 plan
- 复杂决策先读 `project_develop_docs/` 相关设计文档，再找代码
- 目录即信息：功能代码和用户数据平级，不能嵌套
- **交付必须终端展示，不靠文件引用**：完成任务交给用户决策/计划时（开发完成/审查处置/复盘汇报的交付时点），本次踩的坑（现象/根因）与闭坑措施（避免措施 + 分流去向 🔒 check / 📖 agent.md / 📖 workflow / 案例）必须**直接写在对话回复里**（结构化清单）——文件落盘是存档，终端展示是交付，两者都要；文件路径只作"详版在哪"补充，不能替代展示（来源：坑 67/68 同步时用户要求，2026-08-10）
- **坑讨论即时落盘 devlogs**：与用户讨论踩坑（现象/根因/闭坑/分流）并定方案后，**趁上下文热立即落盘 `project_develop_docs/devlogs/pit{N}-{slug}.md`**（格式见 devlogs/README：现象/模块/输入/输出问题/根因/修复/预防 + 分流去向）——落盘是"讨论产出"不是"阶段收尾"，不等用户提醒/阶段结束；闭坑落地改动与 pit 落盘同一批次提交（来源：坑 71-75 用户提醒——workflow 无明确落盘时机，主 agent 等提醒才写）

## CLI Harness 标准（写 CLI 时）

本项目通过 CLI Harness 标准扩展工具。**合规的 CLI 必须**：

1. `help --json` → 输出命令列表和参数 Schema
2. 子命令支持 `--json` 参数输入（如 `teach start --json '{"course":"x"}'`）
3. stdout 输出 JSON（`{"status":"ok","data":...}` 或 `{"status":"error","code":"ERR_...","message":"..."}`）
4. 自测试命令输出 JSON，供 Agent 自动解析

错误必须有明确错误码（`ERR_XXX`）。**完整规范见同目录 [`cli-harness-spec.md`](./cli-harness-spec.md)**。

## Hook 系统规范（写 hook 时）

本项目的 Hook 系统是 **observe-only 事件订阅**：hook 绑定一个 `AgentEvent`，事件触发时执行程序（`handler.mjs`），只观察、只记录副作用，**不拦截、不阻断、不注入**。

**三条语义**：① observe-only ② 程序化（没有 handler.mjs 的 `.hook.md` 是 skill，不是 hook）③ 零侵入（经 `Agent.subscribe()` 接线，agent loop 零改动）。

**hook.md 格式**：`## On`（`<事件名> [pattern[@field]]`）→ `## Observe`（观察行为）→ `## SideEffect`（副作用说明）。**无 `## Check` / `## Action` / `## Gate`**。

**事件 = AgentEvent type**：`agent_start` / `agent_end` / `turn_start` / `turn_end` / `message_stream` / `stream_end` / `tool_execution_start` / `tool_execution_end` / `context_usage` / `error`。

**完整规范见同目录 [`hook-spec.md`](./hook-spec.md)**。hook 定义存放在 `.agents/skills/mypi-hooks/`（每个子目录一个 hook）。

## AI 输出行为约束（推理自检）

约束 AI 自身输出行为的规范**不是 hook**（hook 只观察）；它们在每次输出定性结论前由 AI 自觉执行：

1. 有引用原文依据吗？（README 第一段 / AGENTS.md 定位描述 / package.json description / 代码注释中的明确声明）
2. 结论是推理的 → 是否已去原文验证过？

执行：
- 有原文依据 → 在输出中引用原文
- 推理已验证 → 标注"推理"附验证路径
- 推理未验证 → 停止输出，先验证再继续

## 检查

**验证时机三连**（07-openhands-ocr 审查 13 项全部可避免的根因——规则已知但时机没执行；这三条是高频热路径，违反 = 审查必报）：

1. **写完文档立即跑 check**（不是"写完代码"）——spec/design/plan 每个文档写完就 `npm run check`：check 秒级，协议前缀误判盘符、文档名不一致、grep 措辞类 warning 全可自拦（文档拖到审查才跑 = 审查兜底，违背"闭环验证先行"）
2. **适配/改名/删除后 grep 参考源特征词**——复制实现 + 适配（改 env 名/路径）后 `grep -rn "SCREEN_MCP\|NUPHUS\|APPDATA\|mcp_service\|openhand_service\|<参考源特征>" <新模块>/` 应零残留；改名/删除后全仓扫描引用（含 tests/，grep 模式要匹配跨目录相对路径）
3. **checklist 勾选前逐项实际核对**——plan 收尾勾"已完成"前 git diff 对照验收标准（不是形式勾选）；"AGENTS 同步"勾前看 diff 实际改了哪些节
4. **三件套对照代码写**——写接口定义/验收标准时先 grep 实际签名（types.ts）再写文档，不凭记忆（spec/design 接口段必须与 types.ts 一致）
5. **改动后全量同步检查**（08-screen-tools 审查 12 项中 6 项是"改了 A 忘同步 B"）——新增/删除/改名的符号，grep 其全部出现处（文档/注释/help/schema/配置）同步：删子命令要删文档引用、改依赖版本要同步 spec 决策表、工具数变化要同步注释与白名单；移植/扩展后 `grep -rn "<改动符号>" <相关目录>` 核对零残留

完整流程：写完代码后运行 `npm run check` 验证项目结构规范。

## 完整文档

- `project_develop_docs/复利工程方法论.md` — 9 条开发哲学
- `project_develop_docs/模块开发规范.md` — 完整流程（Spec/Design/Plan/代码/验证/文档规范）
- `project_develop_docs/dev-workflows/` — 各工作流定义
- 文档模板就近各目录：`specs/template.md` / `designs/template.md` / `plans/template.md`（写文档时先复制同目录模板再填内容）
