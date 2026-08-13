# Plan: 48-workflow-step-type

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 09:30
> 场景: 端到端验证闭环后用户发现"插件覆盖开发流程"三缺口，选缺口 3（强制主 agent 走 workflow 链路）。对齐暴露根本矛盾：develop.md 现五步全委派 coder，但 orient/design/test/verify 实际是主 agent 职责（spec 要用户拍板）——语义错位（plan 43 设计时未区分步骤类型）。三决策拍板（AskUserQuestion）：显式 type 字段 / self 纯门禁 / skill 知识源 + workflow 强制。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/workflow.md
> 关联 design: project_develop_docs/designs/workflow.md
> Blocked by: 47-judge-service-cordis-plugin.md（已完成——judge 判据链路就位）+ 45-workflow-task-instance-injection.md（已完成——--instance/inputs/断言就位）

## 变更范围

- 新增/修改文件：
  - `src/workflow/types.ts`（WorkflowStep 加 `type?: StepType`——`"self" | "delegate"`；capability 改可选）
  - `src/workflow/workflow-loader.ts`（step type 解析 + shape 校验：delegate 时 capability 必填 / self 时 capability 不能出现 / 无 type 默认 delegate）
  - `src/workflow/workflow-executor.ts`（step type 分流：self 跳过委派只跑判据；delegate 委派 + 判据——共用判据/分支路由无逻辑分叉）
  - `src/workflow/workflows/develop.md`（五步标注 type：orient/design/test/verify = self，implement = delegate）
  - `src/workflow/workflow.test.ts`（新行为测试：self 纯门禁/delegate 委派/缺省 delegate 回归/校验错误）
  - 文档：`specs/modules/workflow.md` + `designs/workflow.md`（已按终态更新，本 plan 验证）+ `src/workflow/README.md` + `src/workflow/agent.md`（step type 落点）+ AGENTS 树核对
- 不改动：
  - `src/capability/` / `src/develop-service/` / `src/judge-service/`（零改动——workflow 是消费方）
  - judge-engine.ts 的求值逻辑（self 步骤复用同一判据引擎）
  - CLI 命令面（--file/--instance/--step/--timeout-ms 参数契约不变）

## 验收标准（必填，可验证）

- [x] `type: self` 步骤完全跳过委派只跑判据——判据不绿 → fail/abort 不前进；无委派调用（mock delegate 断言 calls.length === 0）
- [x] `type: delegate`（或缺省）步骤委派 + 判据——行为与旧版一致（回归：无 type 字段的存量声明默认 delegate）
- [x] shape 校验：delegate 时 capability 必填；self 时 capability 不能出现；缺省默认 delegate——校验错误 → INVALID_DECLARATION fail-loud
- [x] develop.md 五步标注 type：orient/design/test/verify = self + implement = delegate（judge 保留）
- [x] 主 agent 每阶段跑 `--step <阶段>` 判据门禁——self 步骤只验证不委派（主 agent 干完跑验证）；生产入口五步全链路真实跑通（orient/design/test/verify self 门禁 + implement 真实 coder 委派 305s + npm test/verify 判据，completed）
- [x] 测试全绿（self 纯门禁/delegate 委派/缺省回归/校验）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 同步（step type 落点）——主 agent 改，coder 不碰 .md

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 48 三决策已登记 spec §核心决策 10-12 + §成功标准 11-12）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（specs/modules/workflow.md plan 48 更新落盘 + check 全绿）
- [x] design 已确认（designs/workflow.md plan 48 更新落盘 + check 全绿 + mermaid 2/2 通过）

## 分步执行

### Step 1: types.ts 扩展（类型先行）

- 文件：`src/workflow/types.ts`
- 改动：`StepType = "self" | "delegate"`；`WorkflowStep.type?: StepType`（缺省 delegate）；`WorkflowStep.capability?: string`（改可选——self 时无）；注释注明 plan 48
- 验证：`npm run typecheck` 通过
- 回滚方式：git revert types.ts 改动

### Step 2: workflow-loader 解析 + 校验 type

- 文件：`src/workflow/workflow-loader.ts`
- 改动：parseStepBlock 解析 `- type: self|delegate`（非法值报错）；shape 校验——`type: delegate`（或缺省）时 capability 必填；`type: self` 时 capability 不能出现；缺省 type = delegate
- 验证：workflow.test.ts 加 type 解析/校验用例（合法 self/delegate/缺省/非法值/self 带 capability 报错/delegate 缺 capability 报错）
- 回滚方式：git revert loader 改动

### Step 3: workflow-executor type 分流

- 文件：`src/workflow/workflow-executor.ts`
- 改动：委派循环内按 `step.type`（缺省 delegate）分流——self：跳过 delegate（不调 delegate），只跑 judge（file/grep/cmd/judge 全支持——复用 evaluateJudge；无 judge 时 self 步骤报校验错——shape 校验已拦）；delegate：现状行为（断言 → 注入 → 委派 → 判据）。StepResult.delegation 缺省（self 无委派字段）；fatal/null 二分不变
- 验证：workflow.test.ts 加 self 纯门禁用例（mock delegate 断言 calls.length===0 + judge pass/fail 分支路由）；delegate 回归（存量用例不破）
- 回滚方式：git revert executor 改动

### Step 4: develop.md 五步标注 type

- 文件：`src/workflow/workflows/develop.md`
- 改动：orient/design/test/verify 加 `- type: self`（judge 保留——file:/cmd: 判据门禁）；implement 加 `- type: delegate`（capability coder 保留）
- 验证：`workflow list` 正常列出；`workflow run --file develop --step orient`（self 纯门禁——file 判据验证实例文件存在，无委派）
- 回滚方式：git revert develop.md 改动

### Step 5: 文档同步（主 agent）

- 文件：`src/workflow/README.md` + `src/workflow/agent.md`
- 改动：README 声明格式节加 `type` 字段说明（self/delegate 语义）；agent.md 接口规范落点加"step type 分流（executor 委派循环内）"；AGENTS 树核对
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档改动

### Step 6: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs 本 plan
- 验证：审查报告落盘 `audits/2026-08-14-workflow-step-type-review.md` + postmortem `audits/2026-08-14-workflow-step-type-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
