# Plan: 49-workflow-step-single-gate

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 11:00
> 场景: plan 48 落地强制 workflow 时发现 `--step` 现状 = 起始步骤（沿 next 链连锁跑到 done，每阶段全跑很重——真实委派 coder 305s + npm test/verify）。用户拍板"A 单步门禁"：`--step <阶段>` 只验证该步判据/委派，跑完即停不连锁——主 agent 干完一阶段跑一次轻量门禁。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/workflow.md
> 关联 design: project_develop_docs/designs/workflow.md
> Blocked by: 48-workflow-step-type.md（已完成——step 类型化 self/delegate 就位，单步门禁在其上）

## 变更范围

- 新增/修改文件：
  - `src/workflow/workflow-executor.ts`（单步门禁：`--step` 时执行完起始步即停——不执行 `currentId = step.next!`；WorkflowExecutorOptions 加 `singleStep?: boolean`）
  - `src/workflow/commands/run.ts`（`--step` 传 singleStep 标志）
  - `src/workflow/workflow.test.ts`（单步门禁测试：--step 只跑该步不连锁 / 缺省连锁回归）
  - 文档：`specs/modules/workflow.md` + `designs/workflow.md`（已按终态更新，本 plan 验证）+ `src/workflow/README.md`（--step 语义）+ `src/workflow/agent.md`（落点）+ AGENTS 树核对
- 不改动：
  - `src/capability/` / `src/develop-service/` / `src/judge-service/`（零改动）
  - workflow-loader.ts / judge-engine.ts（单步门禁是执行器行为，不动判据/加载）
  - CLI 命令面（--file/--instance/--step/--timeout-ms 参数契约不变——只改 --step 语义）

## 验收标准（必填，可验证）

- [x] `run --file <decl> --step <阶段>` 只执行该步（self 跑 judge / delegate 委派+判据），跑完即停——后续步骤不执行（mock delegate 断言后续步骤 capability 未被调）
- [x] 该步之前步骤标 skipped（存量 startStep 语义保留）
- [x] 缺省（无 --step）从第一步连锁跑到 done（向后兼容——存量测试不破）
- [x] 判据不绿 → fail/abort 不前进（单步模式同样生效）
- [x] 测试全绿（单步门禁 + 缺省连锁回归）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 同步（--step 单步门禁语义）——主 agent 改，coder 不碰 .md

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 49 决策已登记 spec §核心决策 13 + §成功标准 13）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（specs/modules/workflow.md plan 49 更新落盘 + check 全绿）
- [x] design 已确认（designs/workflow.md plan 49 更新落盘 + check 全绿 + mermaid 2/2 通过）

## 分步执行

### Step 1: executor 单步门禁

- 文件：`src/workflow/workflow-executor.ts`
- 改动：`WorkflowExecutorOptions` 加 `singleStep?: boolean`；while 循环末尾——`if (opts.singleStep) return {ok, meta, steps, stopReason: "completed"}`（跑完当前步即停，不执行 `currentId = step.next!`）；pass=done 时原有返回逻辑保留（单步模式 step 可能 pass=next——返回 completed 即可）
- 验证：typecheck 通过
- 回滚方式：git revert executor 改动

### Step 2: run.ts 接 --step → singleStep

- 文件：`src/workflow/commands/run.ts`
- 改动：`--step` 存在时传 `singleStep: true`（--step 语义从"起始步骤"改为"单步门禁"——起始步骤仍由 startStep 传，单步由 singleStep 标志控）；help --json 的 step 参数描述更新（"单步门禁——只验证该步判据/委派，不连锁跑后续"）
- 验证：workflow.test.ts 加单步门禁用例
- 回滚方式：git revert run 改动

### Step 3: 测试

- 文件：`src/workflow/workflow.test.ts`
- 改动：单步门禁用例——`executeWorkflow(decl, {startStep: "b", singleStep: true})` mock delegate 断言只调 b 的 capability（c/d 未调）+ 之前步骤 skipped + completed；缺省（无 singleStep）连锁回归（存量用例不破）；判据不绿单步 abort
- 验证：`npm test` 全绿
- 回滚方式：git revert 测试

### Step 4: 文档同步（主 agent）

- 文件：`src/workflow/README.md`（--step 单步门禁语义——从"起始步骤"改"只验证该步不连锁"）+ `src/workflow/agent.md`（落点）+ AGENTS 树核对
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档改动

### Step 5: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿；git diff --stat 核对改动范围 vs 本 plan
- 验证：审查报告落盘 `audits/2026-08-14-workflow-step-single-gate-review.md` + postmortem `audits/2026-08-14-workflow-step-single-gate-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
