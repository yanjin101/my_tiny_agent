# Plan: workflow 编排层（开发流程可执行化）

> 创建日期: 2026-08-14 00:50
> 场景: develop-workflow（skill 文档 + LLM 自觉）依赖主 agent 记忆与自觉，流程混乱难防。做 src/workflow/ 编排层 + workflow CLI：加载 workflow 声明（meta + 声明式步骤），确定性推进（委派 agent-gateway + 判据 + 分支路由），第一个实例 = develop（五步声明）。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/modules/workflow.md`
> 关联 design: `project_develop_docs/designs/workflow.md`
> Blocked by: plan 42（agent-gateway 执行底座）——已完成

## 变更范围

- 新增 `src/workflow/` 模块：types.ts（WorkflowMeta/WorkflowStep/WorkflowDeclaration/StepResult/WorkflowResult/StepJudge/DeterministicJudge/WORKFLOW_ERROR_CODES）、workflow-loader.ts（读声明 md frontmatter + 步骤，shape 校验）、judge-engine.ts（确定性判据 file/grep/cmd + judge 委派）、workflow-executor.ts（逐步骤推进 + 分支路由 + retry）、main.ts + cli.ts + registry.ts + output.ts、commands/{run,list,help}.ts、bin.js（全局命令包装）、workflows/develop.md（第一个实例：orient/design/implement/test/verify 五步声明）
- 修改 `package.json`：bin 注册 `"workflow": "./src/workflow/bin.js"`
- 新增测试 `src/workflow/workflow.test.ts`（注册进 `src/test/run-all.ts`）
- 新增模块文档三件套：`src/workflow/{agent.md,README.md,devlog.md}`
- 新增 `project_develop_docs/specs/modules/workflow.md` + `project_develop_docs/designs/workflow.md`（已写，随本 plan 提交）
- 术语表登记 `workflow` 词条 + check.config.json 登记 workflow CLI 进 cliContract + baseline 登记 doc-order 误匹配（已登记）
- 不改动：agent-gateway（执行底座已够用，workflow 是消费方）；develop-workflow skill（知识源保留，实例是可执行化投影）；goal/被管会话；agent-core provider

## 验收标准（必填，可验证）

- [x] `workflow help --json` 输出 CLIHelpResponse 契约（version/cli/description/commands + params schema）——审查实测 + cli-contract check 通过
- [x] `workflow list` 列出 workflows/ 目录下声明的 workflow（含 develop）——审查实测（develop 5 步）
- [x] `workflow run --file <develop 声明>` 跑通：逐步骤推进（mock agent-gateway 验证委派 + 判据 + 分支路由），返回结构化进度/结论 JSON（steps 数组 + stopReason）——测试覆盖 + CLI 端到端用例
- [x] 声明解析正确：meta/body 分离、步骤校验（capability 存在/task 必填/分支引用完整/retry 上限）——10 测试用例
- [x] 判据引擎三类型正确求值：file（文件存在）/ grep（命中）/ cmd（退出码 0）+ judge（委派验证 capability，mock）——四类型测试 + 裁决契约二次解析（审查 🔴 修复）
- [x] 分支路由：pass→next / fail→retry(N)→abort 正确（含 retry 次数上限耗尽 → abort）——9 测试用例
- [x] 错误路径有明确错误码：声明不存在（ERR_WORKFLOW_UNKNOWN_WORKFLOW）/ 声明解析失败（INVALID_DECLARATION）/ 步骤不存在（UNKNOWN_STEP）/ abort（ERR_WORKFLOW_ABORTED）——测试覆盖 + JUDGE_FAILED 修复
- [x] 测试全绿（`npm test`）+ `npm run check -- --strict` 全绿——workflow 38 测试 + 25/25 check
- [x] 术语表登记 workflow 词条 + 模块三件套落盘 + cliContract 登记——terminology.md 词条 + agent.md/README/devlog + check.config.json cliContract

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（judge 裁决契约语义澄清已回流 spec/README/devlog；spec judge 前缀修正）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-14-workflow-review.md——1 🔴 + 2 🟡 全处置，结论回填 plan）
- [x] postmortem 已落盘 audits/2026-08-14-workflow-postmortem.md（复盘与审查报告成对）
- [x] 文档三件套一致（agent.md/README/devlog 与代码同步）/ 模块 README 同步 / AGENTS.md 结构树同步（workflow 条目）

## 前置条件

- [x] spec 已确认（用户拍板 7 项：开发流程可执行化 / src/workflow/ / 声明式步骤 / 确定性+judge 判据 / workflow CLI / dsh 蓝本 / goal 边界）
- [x] design 已确认（目标终态 + mermaid 校验通过 + check 全绿）
- [x] plan 42（agent-gateway 底座）已完成

## 分步执行

### Step 1: 模块骨架（types.ts + 三件套 + 术语表 + cliContract）
- 文件：`src/workflow/{types.ts,agent.md,README.md,devlog.md}`、`project_develop_docs/specs/project/terminology.md`、`project_develop_docs/specs/project/check.config.json`
- 改动：types.ts（design §类型定义原文落盘）；三件套（agent.md = subagent 任务书 ≤60 行）；术语表登记 workflow 词条（区分 skill 概念 + goal 边界）；cliContract 登记 workflow CLI
- 验证：`npm run check -- --strict` 术语/文档项绿
- 回滚：git revert 该 commit

### Step 2: workflow 声明加载器 + develop 实例声明
- 文件：`src/workflow/workflow-loader.ts`、`src/workflow/workflows/develop.md`
- 改动：workflow-loader 读 md frontmatter（meta：name/description）+ body 步骤块（`## step: {id}` 解析 capability/task/judge/pass/fail）；shape 校验（capability 必填/task 必填/next 引用存在/retry 为正整数/fail 不能 pass 同时缺）；develop.md = 五步声明（orient/design/implement/test/verify，步骤内容参考 develop-workflow skill 阶段文件）
- 验证：单测覆盖 frontmatter 解析 + 步骤校验（缺字段/坏引用/非法 retry）+ develop.md 加载
- 回滚：git revert 该 commit

### Step 3: 判据引擎（file/grep/cmd/judge）
- 文件：`src/workflow/judge-engine.ts`
- 改动：`evaluateJudge(judge, cwd)` —— file（existsSync）/ grep（readFile + regex）/ cmd（spawnSync 退出码 0）/ judge（委派 agent-gateway run --capability <judge.capability>）；返回 { passed, detail }；判据执行异常（文件不可读/spawn 失败）→ throw（fatal 穿透，不混为 fail）
- 验证：单测覆盖四类型 + 异常穿透（文件不存在但 file 判据 = 不 pass 非异常；spawn 命令不存在 = 异常穿透）
- 回滚：git revert 该 commit

### Step 4: 执行器（逐步骤推进 + 分支路由）
- 文件：`src/workflow/workflow-executor.ts`
- 改动：`executeWorkflow(decl, opts)` —— 按声明顺序 + next 引用推进；每步：委派 agent-gateway（spawn `agent-gateway run --capability X --task Y --cwd`）→ 有 judge 则求值 → pass → next/done；fail → retry(N) 或 abort（重试同一步，retry 次数上限耗尽 → abort）；收集 StepResult[] → WorkflowResult（stopReason: completed/aborted/failed）；超时（整体 timeoutMs → TIMEOUT）
- 验证：单测用注入假 agent-gateway 命令覆盖：正常线性流 / pass→next 跳转 / fail→retry→pass / retry 耗尽→abort / judge 决定 pass/fail
- 回滚：git revert 该 commit

### Step 5: CLI 主逻辑（registry + commands + main/bin）
- 文件：`src/workflow/{main.ts,cli.ts,registry.ts,output.ts,bin.js}`、`src/workflow/commands/{run,list,help}.ts`、`package.json`
- 改动：注册表分发 + help --json（CLIHelpResponse）+ list（workflow 列表）+ run（加载声明 → 执行器 → 结构化输出 + 落盘 `.mypi/workflow/{run-ts}/`）；bin.js 仿 agent-gateway/bin.js（tsx 包装）；package.json bin 注册
- 验证：`node src/workflow/bin.js help --json` 契约；`list` 列 develop；`run --file develop`（mock agent-gateway 冒烟）
- 回滚：git revert 该 commit

### Step 6: 测试 + 全量验证 + 审查
- 文件：`src/workflow/workflow.test.ts`、`src/test/run-all.ts`
- 改动：测试注册进 run-all；覆盖声明解析/装配 + 判据四类型 + 分支路由 + retry + CLI 契约 + run 错误路径；测试串行（{name, fn} + 末尾逐 await）
- 验证：`npm run verify` 全绿（typecheck + test + check --strict + 解耦断言）；对抗式审查（explore 只读，audits/ 落盘）；postmortem 落盘
- 回滚：git revert 该 commit
