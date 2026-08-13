# Plan: 45-workflow-task-instance-injection

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 03:30
> 场景: 研究两个模块（develop-workflow skill + capability）+ dsh 源码取证后确认——workflow 委派链路 80% 就位，缺"任务实例上下文的确定性接线"（develop.md task 是通用模板文本，子 agent 不知道具体是哪个 plan/模块）。用户拍板"可以 开始"进入开发流程，三决策拍板（AskUserQuestion）：CLI --instance 显式传参 / step inputs 业务文件声明 / workflow 层 delegate 前能力断言。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/workflow.md
> 关联 design: project_develop_docs/designs/workflow.md
> Blocked by: 44-capability-module.md（已完成——委派通道 ctx.capabilities.delegate 就位）

## 变更范围

- 新增/修改文件：
  - `src/workflow/types.ts`（WorkflowStep 加 `inputs?: string[]` + 错误码 CAPABILITY_PREREQ/INPUTS_MISSING）
  - `src/workflow/workflow-loader.ts`（step inputs 解析 + shape 校验）
  - `src/workflow/workflow-executor.ts`（task 注入上下文块 + delegate 前能力断言）
  - `src/workflow/commands/run.ts`（`--instance` 参数 + 传注入选项）
  - `src/workflow/cli.ts`（CliOptions/CliContext 传递 instance）
  - `src/workflow/workflows/develop.md`（各 step 加 inputs 声明——业务文件确定性接线）
  - `src/workflow/workflow.test.ts`（新行为测试：注入/断言/inputs 缺失）
  - 文档：`specs/modules/workflow.md` + `designs/workflow.md`（已按终态更新，本 plan 验证）+ `src/workflow/README.md` + `src/workflow/agent.md`（接口规范落点同步）+ `AGENTS.md` 结构树（如模块结构不变则只核对）
- 不改动：
  - capability 模块（`src/capability/` 零改动——workflow 只消费其服务，能力断言是 workflow 层行为）
  - workflow 判据引擎 judge-engine.ts 的求值逻辑（只可能复用其 delegate 通道）
  - 现有 5 步之外新增 workflow 步骤

## 验收标准（必填，可验证）

- [x] `workflow run --file develop --instance <实例文件>` 时，每步 delegate 收到的 task 含实例文件上下文块（可见实例文件路径 + 关键内容）；不传 --instance 行为与旧版一致（回归）
- [x] develop.md 各 step 声明 `inputs:` 后，delegate 的 task 含业务文件内容/路径上下文块；inputs 文件缺失 → `ERR_WORKFLOW_INPUTS_MISSING` fail-loud（不进委派）
- [x] delegate 前能力断言：step.capability 声明不存在 → `ERR_WORKFLOW_CAPABILITY_PREREQ`；`judge: judge:` 判据要求 capability 有 outputContract，缺失 → 同码 fail-loud（不进委派）
- [x] workflow 测试全绿（新注入/断言/inputs 缺失用例 + 存量回归）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 同步（--instance/inputs/断言落点）——主 agent 改，coder 不碰 .md

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 45 三决策已登记 spec §核心决策 7-9 + §成功标准 8-10）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（specs/modules/workflow.md plan 45 更新落盘 + check 全绿）
- [x] design 已确认（designs/workflow.md plan 45 更新落盘 + check 全绿 + mermaid 2/2 通过）

## 分步执行

### Step 1: types.ts 扩展（类型先行）

- 文件：`src/workflow/types.ts`
- 改动：`WorkflowStep` 加 `inputs?: string[]`（业务文件路径列表，相对 cwd）；`WORKFLOW_ERROR_CODES` 加 `CAPABILITY_PREREQ: "ERR_WORKFLOW_CAPABILITY_PREREQ"` + `INPUTS_MISSING: "ERR_WORKFLOW_INPUTS_MISSING"`（注释注明 plan 45）
- 验证：`npm run typecheck` 通过；grep 错误码表含新码
- 回滚方式：git revert types.ts 改动

### Step 2: workflow-loader 解析 inputs

- 文件：`src/workflow/workflow-loader.ts`
- 改动：`parseStepBlock` 解析 `- inputs: [路径1, 路径2]`（逗号分隔列表）→ `WorkflowStep.inputs`；shape 校验：inputs 数组元素非空字符串
- 验证：workflow.test.ts 加 inputs 解析用例（合法列表/空列表/非法空项）；`npm test` 通过
- 回滚方式：git revert loader 改动

### Step 3: workflow-executor 注入 + 断言

- 文件：`src/workflow/workflow-executor.ts`
- 改动：
  1. `WorkflowExecutorOptions` 加 `instance?: string`（实例文件路径）
  2. 新增 `buildTaskContext(task, {instance, inputs, cwd})` 纯函数：task + 上下文块（实例文件内容/路径 + inputs 文件内容/路径）——文件读取失败（ENOENT）→ throw `INPUTS_MISSING`（fail-loud）
  3. 新增 `assertCapabilityPrereq(step, loadCapability)`：capability 声明存在；`step.judge.kind === "judge"` 时 capability.outputContract 非空——不满足 → throw `CAPABILITY_PREREQ`
  4. 委派循环内：先断言 → 再注入 → 再 delegate（注入后的 task 传给 delegate）
- 验证：workflow.test.ts 加用例——instance 注入（mock delegate 断言收到上下文块）/ inputs 注入/inputs 缺失 throw INPUTS_MISSING/capability 不存在 throw CAPABILITY_PREREQ/judge 契约缺失 throw CAPABILITY_PREREQ；`npm test` 全绿
- 回滚方式：git revert executor 改动

### Step 4: run.ts + cli.ts 接 --instance

- 文件：`src/workflow/commands/run.ts` + `src/workflow/cli.ts`
- 改动：run params 加 `instance`（`--instance <实例文件路径>`，可选）；`CliOptions`/`CliContext` 透传 instance；run handler 传给 executeWorkflow；help --json 契约同步（params.properties 加 instance）
- 验证：`workflow run --file develop --instance <路径>` 冒烟（mock delegate 或真实读声明）；help --json 含 instance 参数；cli-contract check 通过
- 回滚方式：git revert run/cli 改动

### Step 5: develop.md 实例加 inputs 声明

- 文件：`src/workflow/workflows/develop.md`
- 改动：各 step 加 `inputs:` 声明要读的业务文件（orient → 实例文件路径约定；design → spec/design 模板路径；implement → plan 路径；test/verify → 测试相关）——相对路径，与实例文件同 workspace 约定
- 验证：`workflow list` 正常列出；`npm run check -- --strict` 通过（无声明解析错误）
- 回滚方式：git revert develop.md 改动

### Step 6: 文档同步（主 agent）

- 文件：`src/workflow/README.md` + `src/workflow/agent.md`
- 改动：README 暴露端点白名单加 `--instance`；声明格式节加 `inputs` 说明；agent.md 接口规范落点加"新增 inputs 接线"（能力断言在 executor 的委派前序）；AGENTS.md 结构树核对
- 验证：`npm run check -- --strict` 全绿；doc-reference-freshness 通过
- 回滚方式：git revert 文档改动

### Step 7: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs 本 plan
- 验证：审查报告落盘 `audits/2026-08-14-workflow-task-instance-review.md` + postmortem `audits/2026-08-14-workflow-task-instance-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
