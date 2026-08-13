# Spec: develop-workflow 粒度重构（阶段化 + 红线 + 防腐化）

> 创建日期: 2026-08-13 22:50
> 场景: 用户反馈工作流粒度太粗（"目前的工作流粒度太粗 在我上下文占用过大时经常性出现遗忘不遵循的现象 我需要细化工作流的粒度 同时防止工作流文档腐化"），指定参考 kimi-code `agent-core-dev` skill 体系重构。前置调研见 `project_develop_docs/research/2026-08-13-2240-workflow-granularity-refactor.md`（只读调研，含证据与重构建议）。

## 业务场景

本项目开发工作流（`.agents/skills/develop-workflow/SKILL.md`，281 行单文件 `type: prompt`）**全量注入**主 agent 上下文——上下文占用 O(全部规则)，规则越多、离当前动作越远的规则越容易被遗忘。kimi-code `agent-core-dev`（20 文件 skill 集）证明：**防遗忘的第一机制不是规则更细，而是消费模式**——入口 70 行注入 + 阶段文件按需 Read，上下文占用 O(当前阶段)。

本 spec 登记工作流粒度重构的拍板决策（组织重构 + 保鲜机制，不改规则内容本身）。

## 功能范围

### 什么要做

1. **develop-workflow 拆为「入口 + 5 阶段 + 2 主题」8 文件**（结构见 design）：
   - 入口 `SKILL.md` ≤70 行：生命周期图 + 全局红线 + 路由表 + workflow 索引
   - 阶段文件 `orient/design/implement/test/verify`（按需 Read，各 ≤100 行，末尾 `## Red lines (this stage)`）
   - 主题文件 `doc-writing` / `review-check`（条件加载）
2. **integration-test-workflow 按阶段化拆**（用户拍板"主流程 + 测试模板也拆"）——拆法见 design，对齐同一消费模式（入口 + 步骤文件）
3. **red lines 三层分层**：全局（跨阶段不变量，10 条草案见 design）+ 阶段级（各文件末尾）+ 主题级
4. **消费模式改「入口注入 + 阶段文件按需 Read」**（用户拍板接受）——SKILL.md 只留路由，每阶段主动 Read 对应文件

### 什么不做（Out of Scope）

- **不改规则内容本身**——本次是组织重构（物理搬移 + 少量重写），不增补/删减规则（报告 §6.6 取舍声明）
- **skill-freshness check 本 plan 不做**（用户拍板"先拆后补"）——拆完文件后补 check 为独立后续 plan，**风险登记**：拆完文件变多、腐化面变大，补 check 前靠自觉保鲜（AGENTS.md 书写原则 8）
- 不动其他 skill：`cli-harness-spec.md` / `hook-spec.md`（已独立）/ `retrospective` / `bug-fix-workflow` / `e2e-*` / `check` / `code-review` / `research` / `agent-profiles` / `skill-solidify` / `handoff`
- 不动模板→实例机制（`instance_workflow/`）与四种 md 定位（agent.md/README/devlog/SKILL）
- 不动 `check.config.json` 现有 27 项配置（本 plan 不新增 check 项）

## 核心决策

| 决策 | 内容 | 理由（用户原话/决策过程） | 落点 |
|------|------|--------------------------|------|
| 拆分范围 | develop-workflow 拆 8 文件 + **integration-test-workflow 也拆** | 用户拍板：AskUserQuestion "重构拆分范围怎么定？" → "主流程 + 测试模板也拆"（报告建议只拆主流程，用户扩大范围） | §功能范围 1/2 |
| 消费模式 | 入口注入 + 阶段文件按需 Read | 用户拍板：AskUserQuestion "消费模式改为「入口注入 + 阶段文件按需 Read」，接受吗？" → "接受（推荐）"——O(当前阶段) 上下文是防遗忘核心机制 | §功能范围 4 + design |
| 防腐化时机 | skill-freshness check **先拆后补** | 用户拍板：AskUserQuestion "防腐化 check 何时上线？" → "先拆后补"（**与报告建议"同批上线"相反**——报告 §6.2 强调"拆文件与加 check 是同一笔 plan，否则拆分加速腐化"，用户选择先拆，风险登记见 Out of Scope） | §Out of Scope + plan 待办 |
| 红线分层 | 全局 10 条 + 阶段级 + 主题级 | 采纳报告 §5.2 草案（全局红线 = 从 AGENTS.md 硬规则 + 高频坑提炼的跨阶段不变量，每条 ≤25 字 + 标注展开处） | design「red lines 分层」 |
| 测试纪律上提（2026-08-13 对抗式审查处置） | test.md 红线 4/5（测试串行模式 `{name,fn}` + 末尾逐测试 await / test-guard 拦管道 + 后台 task 纪律）为**从模块级坑固化上提**（来源：`src/openhands-tools/agent.md:45`、`openhandstools-reviewer.md:38`、integration-test-workflow Step 4）——非新增规则，登记来源 | 审查 🔴4：内容有效（坑教训固化）但 spec §Out of Scope"不增补规则"需登记来源豁免 | §功能范围 + design test.md |
| 保留不动 | 模板→实例机制 / 四种 md 定位 / cli-harness-spec / hook-spec | 报告 §5.4：已与 agent-core-dev 同构或已独立，不重复建设 | §Out of Scope |

## 测试接缝（Seam）

在 **check 引擎 + skill 自读**上测试：
- `npm run check -- --strict` 判绿（doc-completeness/workflow-completeness/tree-consistency/doc-reference-freshness 覆盖 skill 文档头部/时序/路径引用）
- 人工验收：每个阶段文件独立可读通（拆后"只读一个文件即拿到做这一步的全部所需"——agent-core-dev 自包含判据）

## 成功标准

- [ ] develop-workflow 拆为 8 文件（SKILL 入口 ≤70 行 + 5 阶段 + 2 主题），内容为物理搬移（现 281 行内容全部分配，无丢失/无新增规则）
- [ ] 每个阶段文件末尾有 `## Red lines (this stage)` 节；SKILL.md 有全局 red lines 节（10 条草案落地）
- [ ] integration-test-workflow 按阶段化拆（同消费模式）
- [ ] `npm run check -- --strict` 全绿（拆后 8+ 文件不破坏既有 check 项）
- [ ] AGENTS.md 结构树/按需加载节的 develop-workflow 描述同步（目录级描述不变，展开细节同步）
- [ ] 消费模式生效：SKILL.md 生命周期图每步标注"读 X.md"（agent-core-dev 同款路由表）
