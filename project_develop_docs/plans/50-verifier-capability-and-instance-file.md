# Plan: 50-verifier-capability-and-instance-file

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 12:30
> 场景: 主线任务 ②——用户排除 agent-core（候选 ③）后回到主线：补 judge 真实委派的空缺（plan 47 遗留）+ 强制 workflow 真实落地的障碍（orient 判据硬编码旧实例文件，plan 43 已知局限）。三决策拍板（AskUserQuestion）：独立 verifier profile / 声明变量 {instance_file} / 只加 instance_file。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/capability.md + project_develop_docs/specs/modules/workflow.md
> 关联 design: project_develop_docs/designs/capability.md + project_develop_docs/designs/workflow.md
> Blocked by: 49-workflow-step-single-gate.md（已完成——--step 单步门禁就位）+ 47-judge-service-cordis-plugin.md（已完成——JudgeService 服务化就位）

## 变更范围

- 新增/修改文件：
  - 新增 `src/capability/runtime/capabilities/verifier.md`（验证裁决 agent profile：正文写裁决纪律只输出 JSON {ok, reason} + outputContract 声明裁决契约）
  - `src/workflow/workflow-executor.ts`（{instance_file} 变量替换：判据求值前把 `{instance_file}` 替换为 --instance 路径；无 --instance 引用 → 报错 fail-loud）
  - `src/workflow/workflow-loader.ts`（如变量校验需要——判据解析时识别 {instance_file} 引用；倾向 executor 运行时替换，loader 只 shape 校验）
  - `src/workflow/workflows/develop.md`（orient 判据 `file: {instance_file}` 替代硬编码 workflow-orchestration.md）
  - `src/workflow/workflow.test.ts` + `src/capability/runtime/runtime.test.ts`（新行为测试）
  - 文档：`specs/modules/capability.md` + `specs/modules/workflow.md` + `designs/capability.md` + `designs/workflow.md`（已按终态更新，本 plan 验证）+ `src/workflow/README.md` + `src/workflow/agent.md` + `src/capability/README.md` + `src/capability/agent.md`（verifier 声明落点）+ AGENTS 树核对
- 不改动：
  - `src/capability/` 的代码（index/services/runtime loader/KimiProvider 零改动——只加声明文件）
  - judge-engine.ts（{instance_file} 是 executor 层变量替换，不动判据引擎）
  - CLI 命令面（--file/--instance/--step/--timeout-ms 参数契约不变）

## 验收标准（必填，可验证）

- [x] `src/capability/runtime/capabilities/verifier.md` 落盘——`ctx.capabilities.load("verifier")` 成功（outputContract 非空）；judge 判据 `judge: judge: verifier` delegate 前能力断言通过（不再 CAPABILITY_PREREQ）
- [x] `{instance_file}` 变量替换：判据 `file: {instance_file}` 在 run --instance <路径> 时验证该文件存在；无 --instance 引用 → 报错 fail-loud（明确错误码）
- [x] develop.md orient 判据改为 `file: {instance_file}`——不再硬编码 workflow-orchestration.md
- [x] 测试全绿（verifier load + {instance_file} 替换/未绑定报错 + 存量回归）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 同步（verifier 声明 + {instance_file} 变量）——主 agent 改，coder 不碰 .md

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 50 三决策已登记 capability spec §功能范围 7 + workflow spec §功能范围 14）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（capability + workflow spec plan 50 更新落盘 + check 全绿）
- [x] design 已确认（capability + workflow design plan 50 更新落盘 + check 全绿 + mermaid 全通过）

## 分步执行

### Step 1: verifier.md 声明落盘

- 文件：`src/capability/runtime/capabilities/verifier.md`（新增）
- 改动：验证裁决 agent profile——frontmatter（name/description/whenToUse/tools 白名单：Read/Grep/Glob 等只读工具/outputContract：一行裁决 JSON {ok, reason}）+ 正文（裁决纪律：读上一步委派产物 → 判断达标 → 只输出一行 JSON {ok, reason}，不输出其他文本/围栏/说明；对齐 judge-engine defaultJudgeTask 契约）
- 验证：`ctx.capabilities.load("verifier")` 成功 + outputContract 非空；judge 判据 `judge: judge: verifier` delegate 前断言通过
- 回滚方式：git revert 新增文件

### Step 2: {instance_file} 变量替换（executor）

- 文件：`src/workflow/workflow-executor.ts`
- 改动：新增 `resolveInstanceFile(instance)` 纯函数（{instance_file} 变量替换——把判据/步骤中的 `{instance_file}` 字符串替换为 instance 路径；instance 未定义且声明引用该变量 → throw 明确错误码（如 INVALID_DECLARATION 或新码 UNBOUND_VARIABLE——design 定，倾向 INVALID_DECLARATION 复用））；file 判据 path、grep path、cmd command、task 文本都做替换（最小面：至少 file 判据 path）
- 验证：workflow.test.ts 加用例——`file: {instance_file}` + --instance 路径 → 验证该文件存在；无 --instance 引用 → 报错
- 回滚方式：git revert executor 改动

### Step 3: develop.md orient 判据 slug 化

- 文件：`src/workflow/workflows/develop.md`
- 改动：orient 判据 `judge: file: {instance_file}`（替代硬编码 workflow-orchestration.md）
- 验证：`workflow list` 正常列出；`workflow run --file develop --step orient --instance <实例文件>` 判据验证该文件存在
- 回滚方式：git revert develop.md 改动

### Step 4: 测试全量

- 文件：`src/workflow/workflow.test.ts` + `src/capability/runtime/runtime.test.ts`
- 改动：verifier load 用例（runtime.test.ts）+ {instance_file} 替换/未绑定报错用例（workflow.test.ts）+ develop.md orient 判据断言更新；测试串行（{name, fn} + for await）
- 验证：`npm test` 全绿
- 回滚方式：git revert 测试

### Step 5: 文档同步（主 agent）

- 文件：`src/workflow/README.md`（{instance_file} 变量说明）+ `src/workflow/agent.md`（落点）+ `src/capability/README.md`（verifier 声明）+ `src/capability/agent.md`（verifier profile 落点）+ AGENTS 树核对
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档改动

### Step 6: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs 本 plan
- 验证：审查报告落盘 `audits/2026-08-14-verifier-capability-review.md` + postmortem `audits/2026-08-14-verifier-capability-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
