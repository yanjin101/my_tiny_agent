# Plan: 52-skill-downgrade

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 16:10
> 场景: 开发流程重构主体完成（plan 43-51 闭环），收尾 10%——skill 阶段文件仍是主 agent 开发主路径（没按"降级为知识源"重写），plan 48 拍板的"skill 降级 + workflow 强制"未完全落地。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/workflow.md（§核心决策 11——skill 降级已拍板）
> 关联 design: project_develop_docs/designs/workflow.md（§设计原则 11）
> Blocked by: 51-judge-absolute-path.md（已完成——workflow 全机制就位，收尾在其上）

## 变更范围

- 新增/修改文件（全部 .md——纯文档任务，主 agent 亲自改）：
  - `.agents/skills/develop-workflow/SKILL.md`（加"阶段推进 = workflow CLI"节 + 生命周期图标注 workflow 强制）
  - `.agents/skills/develop-workflow/orient.md` / `design.md` / `implement.md` / `test.md` / `verify.md`（各文件头部加"推进走 workflow"指引——保留知识细则）
  - `AGENTS.md` 树（develop-workflow 描述补"知识源 + workflow 强制"）
  - `project_develop_docs/specs/project/terminology.md`（workflow 词条补"skill 降级知识源"表述——如已有则核对）
- 不改动：
  - `src/` 任何代码（纯文档任务）
  - workflow 声明 develop.md（五步 self/delegate + 判据已是终态）
  - skill 的 cli-harness-spec.md / hook-spec.md / doc-writing.md / review-check.md（主题文件是纯知识，不动）

## 验收标准（必填，可验证）

- [x] SKILL.md 加"阶段推进 = workflow CLI"节：主 agent 每阶段干完跑 `workflow run --file develop --step <阶段> --instance <实例文件>`——self 门禁判据不绿不前进（含命令示例）
- [x] 各阶段文件（orient/design/implement/test/verify）头部加推进指引（"本阶段推进由 workflow develop.md 对应 step 强制——本文件是知识细则"），细则保留（写作纪律/coder 边界/检查五连等）
- [x] AGENTS.md 树 + 术语表同步（skill 降级知识源描述）
- [x] `npm run check -- --strict` 全绿 + `npm run verify` 全绿（纯文档改动不破测试）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（plan 48 §核心决策 11 已登记——本 plan 是落实，无新决策）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（本任务无模块代码改动——skill 是文档资产，SKILL.md 即本体）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] 重构主体闭环（plan 43-51）——workflow 全机制真实可跑（plan 51 全程走门禁验证）
- [x] 收尾方向用户拍板（"收尾"）

## 分步执行

### Step 1: SKILL.md 加推进节

- 文件：`.agents/skills/develop-workflow/SKILL.md`
- 改动：生命周期图后加"## 阶段推进（workflow 强制）"节——主 agent 每阶段干完跑 `workflow run --file develop --step <阶段> --instance <实例文件>`；self 门禁判据不绿不前进；本 skill 是知识源（怎么写），推进走 workflow（两存并行职责分工）；阶段文件路由表补"推进走 workflow"标注
- 验证：Read 检查改后结构完整
- 回滚方式：git revert SKILL.md

### Step 2: 阶段文件头部加推进指引

- 文件：`.agents/skills/develop-workflow/orient.md` / `design.md` / `implement.md` / `test.md` / `verify.md`
- 改动：各文件标题下加"推进"指引块——「本阶段推进由 workflow develop.md 对应 step 强制（`workflow run --file develop --step <阶段> --instance <实例文件>`）；本文件是知识细则（怎么写）」；细则正文保留（写作纪律/coder 边界/检查五连等不动）
- 验证：Read 抽查 orient.md/verify.md 改后结构
- 回滚方式：git revert 阶段文件

### Step 3: AGENTS 树 + 术语表同步

- 文件：`AGENTS.md`（:120 develop-workflow 描述补"知识源 + workflow 强制"）+ `project_develop_docs/specs/project/terminology.md`（workflow 词条核对 skill 降级表述）
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档

### Step 4: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿；git diff --stat 核对改动范围（纯 .md）
- 验证：审查报告落盘 `audits/2026-08-14-skill-downgrade-review.md` + postmortem `audits/2026-08-14-skill-downgrade-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
