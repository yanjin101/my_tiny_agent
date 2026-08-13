# Plan: 41-workflow-granularity-restructure — 工作流粒度重构（阶段化 + 红线分层）

> 创建日期: 2026-08-13 23:00
> 场景: 用户拍板工作流粒度重构——develop-workflow 单文件 281 行全量注入导致"上下文占用过大时遗忘不遵循"；参考 kimi-code agent-core-dev skill 体系拆「入口 + 阶段 + 主题」，消费模式改「入口注入 + 阶段文件按需 Read」，red lines 三层分层。防腐化（skill-freshness check）用户拍板先拆后补（后续 plan）。
> 状态：已完成（2026-08-13 收尾——验收全勾 + 对抗式审查处置完）
> 关联 spec: `project_develop_docs/specs/develop-workflow-restructure.md`
> 关联 design: `project_develop_docs/designs/develop-workflow-restructure.md`
> Blocked by: 无——可立即开工（spec/design 已确认）

## 变更范围

### 新增/修改文件

- **`.agents/skills/develop-workflow/` 拆 8 文件**（现 SKILL.md 281 行物理搬移 + 少量重写）：
  - 重写 `SKILL.md`（入口 ≤70：生命周期图 + 全局 10 条红线 + 路由表 + workflow 索引 + cli-harness/hook 引用 + AI 输出行为约束）
  - 新建 `orient.md`（≤80）/ `design.md`（≤100）/ `implement.md`（≤90）/ `test.md`（≤60）/ `verify.md`（≤50）/ `doc-writing.md`（≤70）/ `review-check.md`（≤90）
- **`.agents/skills/integration-test-workflow/` 拆 4 文件**：
  - 重写 `SKILL.md`（入口 ≤45：流程骨架 + 熔断红线 + 实例化方法 + 实例清单路由）
  - 新建 `contract.md`（≤40）/ `execute.md`（≤60）/ `review.md`（≤30）
- **`AGENTS.md`**：结构树 + 「按需加载的规范知识」节的 develop-workflow 描述同步（目录级路径不变，展开细节同步）
- **文档**：spec/design 已建（本 plan 引用）；plan 收尾后 update AGENTS.md

### 不改动

- `cli-harness-spec.md` / `hook-spec.md`（已独立，入口保留引用）
- 其他 skill（retrospective/bug-fix-workflow/e2e-*/check/code-review/research/agent-profiles/skill-solidify/handoff）
- `check.config.json` 27 项（skill-freshness check 为后续 plan）
- 模板→实例机制 / 四种 md 定位 / src/ 代码

## 验收标准（必填，可验证）

- [x] 1. develop-workflow 目录 = 8 文件（SKILL.md + 5 阶段 + 2 主题），现 SKILL.md 281 行内容全部分配（无丢失、无新增规则）——对抗式审查 🔴2/🟡1/🟡2 补回后逐条核对无丢失；🔴4 登记 test 红线上提来源
- [x] 2. 每个阶段文件（orient/design/implement/test/verify + integration-test 的 contract/execute/review）末尾有 `## Red lines (this stage)` 节；SKILL.md 有全局 red lines 节（10 条）——对抗式审查维度 3 确认
- [x] 3. 入口 SKILL.md ≤70 行（develop-workflow，实测 70）≤45 行（integration-test-workflow，实测 45）；生命周期图每步标注"读 X.md"——审查 🔴1 压缩后达标
- [x] 4. `npm run check -- --strict` 全绿（25 项 0 错误；修复后重跑确认）
- [x] 5. AGENTS.md 结构树 + 按需加载节 develop-workflow 描述同步（tree-consistency 兜底）
- [x] 6. 自包含判据：每个阶段文件独立可读通（只读一个文件 = 拿到做这一步的全部所需）——人工抽查 orient/verify + 审查维度 2/4 确认

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（spec 已含用户拍板决策登记 + 审查 🔴4 测试纪律上提登记）
- [x] 对抗式审查已执行（审查报告落盘 audits/——2026-08-13-workflow-restructure-review.md，4🔴 全修 + 6🟡 处置 + 5💭 落盘）
- [x] postmortem 已落盘 audits/（2026-08-13-workflow-restructure-postmortem.md，共性根因 + 预防分流：搬移重构三核对进 doc-writing.md）
- [x] 文档三件套一致（spec/design/plan + 拆后 skill 文件——审查 🟡6 修正 design 阶段名）
- [x] AGENTS.md 结构树同步（develop-workflow 入口 + 阶段文件描述）

## 前置条件

- [x] spec 已确认（用户"继续"）
- [x] design 已确认（用户"开始"）

## 分步执行

### Step 1: 拆 develop-workflow（8 文件）

- 文件：`.agents/skills/develop-workflow/` 下
- 改动：按 design 映射表物理搬移现 SKILL.md 各节 → 新建 7 文件 + 重写 SKILL.md 入口；每阶段文件末尾写 `## Red lines (this stage)`
- 验证：逐文件对照现 SKILL.md grep 关键句（无丢失）；行数预算卡死
- 回滚：git revert

### Step 2: 拆 integration-test-workflow（4 文件）

- 文件：`.agents/skills/integration-test-workflow/` 下
- 改动：按 design 映射表拆 SKILL.md → 入口 + contract/execute/review 3 文件
- 验证：同上

### Step 3: 同步 AGENTS.md

- 文件：`AGENTS.md`
- 改动：结构树 develop-workflow 展开描述 + 按需加载节（如有必要）
- 验证：`npm run check -- --strict`（tree-consistency）

### Step 4: 验证 + 审查

- `npm run verify -- --strict` 判绿
- 对抗式审查（后台 explore new 实例：检查拆分完整性/内容丢失/红线落地）→ 处置 → 审查报告落盘 audits/

### Step 5: 收尾

- 验收全勾 → 状态已完成 → postmortem 落盘 → 提交（用户确认）
- skill-freshness check 登记为后续 plan（spec Out of Scope 风险项）
