# Stage 1 — Orient（任务开始：实例化 + 读模块 + 委托决策）

> 本阶段回答：这个任务怎么开始？——先实例化执行依据，再进模块读 agent.md，再判定委托还是自干。
> **推进（workflow 强制）**：本阶段干完跑 `workflow run --file develop --step orient --instance <实例文件路径>`——self 门禁判据（file: {instance_file} 验证实例文件存在），不绿不前进。本文件是知识细则（怎么写），推进走 workflow。

## Step 0：开发任务实例化（生成聚焦执行依据文件）

开发任务开始（认领 plan / 用户给开发任务）时，**先生成当前任务的聚焦执行依据文件**到 `project_develop_docs/instance_workflow/develop/{slug}.md`（用户拍板位置——任务级执行依据，入库持久；`{slug}` 不带 workflow 后缀），内容：
- 当前阶段 + 本阶段步骤（Spec/Design/Plan/Implement/Review/Verify 到哪了）
- **本任务判据/验收要点**（从 plan 提炼的聚焦版——不用翻 27+ 个 plan）
- **关键决策/上下文**（拍板原话/接口签名/坑——防长会话压缩丢失）
- 待确认项

**依据实例文件执行**：实现/验收对照实例文件，阶段切换/完成时更新——plan ticket 管项目级状态（入库闭环），实例文件管任务级执行聚焦（防丢失/防跑偏），两者粒度不同、互补。

## 进模块先读 agent.md（四种 md 定位）

开发 `src/{模块}/` 的代码前，先读 `src/{模块}/agent.md`（模块 AI 开发指南：世界观 Scope 归属 / 接口规范落点 / 开发纪律 ≤15 条 / 文档地图）。agent.md 是内部主体自我认知（怎么改），README 是外部认知（怎么用），spec 是契约（决策表）。**无 agent.md 的模块 → 先补 agent.md 再开发（默认）**——agent.md 是 subagent 任务书（见下）；补前临时兜底可读 spec 决策表 + README + 模块 reviewer 文件（`.agents/agents/`），但补 agent.md 是硬动作。

## 子模块开发委托（默认路径，不是可选项）

主 agent 是架构统筹者，不该被子模块实现细节耗散上下文。**委托是默认**——判定见下。

### ① 委托决策表（开发前先判定，按行自上而下命中即定）

| 场景 | 判定 | 依据 |
|------|------|------|
| 新模块 / 独立子模块（有 spec/design/plan 契约或边界清晰） | **必须委托** | agent.md 是给 subagent 的任务书；主 agent 下场 = 上下文耗散 + 无法并行 |
| 跨模块接口变更（改多个模块的公共签名/类型） | **先设计再委托** | 接口决策属架构统筹：主 agent 定接口边界，subagent 实现各模块 |
| 批量同构任务（多个相似模块/文档） | **AgentSwarm 委托** | 并行省上下文 |
| 小修复 / 单点改动（<50 行、无接口变更） | 可自己开发 | 委托开销 > 收益；**但 bug 修复例外——委托 coder**（读模块 md 改；改不好 = md 描述不规范 → 修 md 回流再重试），见 bug-fix-workflow Step 3 |
| 深耦合重构（需全局架构判断） | 自己开发（**须在 plan 记录理由**） | 例外路径，显式化防滥用 |

### ② 新模块开发顺序（强制序列——先写任务书，再委托）

1. **先写 `src/{模块}/agent.md`**（4 节模板：世界观 Scope 表 / 接口规范落点 / 开发纪律 ≤15 / 文档地图；≤60 行，模板见 `project_develop_docs/designs/agent-md.md`）——**agent.md 是给 subagent 的任务书，不是事后文档**；从 spec 决策表 + 参考源映射表提炼，对照代码取证
2. **委托 coder subagent**：`Agent(run_in_background=true, subagent_type=coder)`，prompt 含：a) 先读 `src/{模块}/agent.md`（任务书）；b) 任务描述（做什么 + 验收标准 + 不改动边界）；c) "实现 + 测试，只改代码文件，不修改 .md 文档（README/AGENTS.md/spec/design/plan 等由主 agent 同步）"；d) 输出 SubagentResult（改动摘要 + 测试结果 + **文档改动需求清单**）
3. **主 agent 验收**（委托不降低质量门）：`npm run verify` + 抽查 agent.md 纪律逐条对照代码 + 核对 coder 改动文件类型 + 对抗式审查（Review 阶段，只读 explore）

### ③ 取证委托（只读事实查证 → explore 子 agent）

主 agent 需要"跨项目/跨模块事实"（外部项目源码语义、API 形态、wire 序列化、参考源对照）时，**委托 explore 子 agent 取证，主 agent 只消费结论**——不自己 Read/Grep 大段外部代码（上下文耗散 + 结论不聚焦）。

| 场景 | 判定 | 依据 |
|------|------|------|
| 跨项目事实查证（外部项目源码/API/wire 形态） | **必须委托 explore** | 外部代码量大，主 agent 自己读 = 上下文耗散；结论须可核（文件:行号 + 原文摘录） |
| 跨模块事实查证（本仓库其他模块，需追溯 >3 处） | 委托 explore | 单文件已知路径直接 Read |
| 已知单文件细节核对（路径已知、单点确认） | 直接 Read | explore 派发开销 > 收益 |

- explore 只读（无写权限），prompt 要求输出**结论 + 证据（文件:行号 + 原文摘录）**
- 与对抗式审查的区别：审查复核"已完成改动"（Review 阶段，结果导向）；取证查"开发前/中事实"（Design/Implement 阶段，证据导向）
- 与委托的区别：委托 = coder 可写实现；取证 = explore 只读查证

## 对话纪律（任务开始/讨论阶段）

- 用户说"讨论方案" → 先用 `/grill-me` 拷问方案，再写 plan
- 复杂决策先读 `project_develop_docs/` 相关设计文档，再找代码
- 目录即信息：功能代码和用户数据平级，不能嵌套

## Red lines (this stage)

1. 开工前先认领 plan（待实施→进行中，一次一个），干完改已完成——先认领后开工，防并发抢票
2. 进模块先读 agent.md；无 agent.md 先补再开发（agent.md 是 subagent 任务书，不是事后文档）
3. 新模块/独立子模块必须委托（决策表命中即定）；主 agent 下场须在 plan 记录理由
4. 开发任务必须先生成实例文件（`instance_workflow/develop/{slug}.md`），依据它执行
5. 取证委托 explore 输出结论 + 证据（文件:行号），主 agent 不自己读大段外部代码
