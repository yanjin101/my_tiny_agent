# Plan: 46-develop-service-cordis-plugin

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 05:00
> 场景: 用户确认 AI-native 开发范式方向后问"开发流程的 cordis 插件做好了吗"——主 agent 核实 capability 插件底座已做好（plan 44/45），但开发流程本身还不是插件（develop 五步 = workflow 声明数据 + CLI 执行器）。用户拍板"可以 开始吧"——把开发流程业务能力做成真实 cordis 服务插件（DevelopService）。三决策拍板（AskUserQuestion）：DevelopService 业务插件 / 复用 executor / CLI 装配插件。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/develop-service.md
> 关联 design: project_develop_docs/designs/develop-service.md
> Blocked by: 45-workflow-task-instance-injection.md（已完成——executor 注入/断言就位，DevelopService 复用它）+ 44-capability-module.md（已完成——ctx.capabilities 服务就位）

## 变更范围

- 新增/修改文件：
  - 新增 `src/develop-service/`：index.ts（apply 注册 ctx.develop）+ services/develop.ts（DevelopService 子类）+ types.ts + agent.md + README.md + devlog.md + develop-service.test.ts
  - 修改 `src/workflow/commands/run.ts`（CLI 装配 DevelopService + CapabilitiesService 两插件，命令面不变）
  - 修改 `src/workflow/cli.ts`（装配逻辑——如需要）
  - 文档：`specs/modules/develop-service.md` + `designs/develop-service.md`（已落盘，本 plan 验证）+ 术语表登记 develop-service 词条 + AGENTS 树同步 + module-boundaries 新红线（develop-service → workflow → capability 单向）
- 不改动：
  - `src/capability/`（委派底座零改动——develop-service 经 workflow 间接触达）
  - `src/workflow/workflow-executor.ts` / `workflow-loader.ts` / `judge-engine.ts`（复用，零改动——DevelopService 薄服务壳）
  - `src/workflow/workflows/develop.md`（声明数据零改动）
  - workflow CLI 的命令面（run/list/help 参数契约不变——cli-contract check 保障）

## 验收标准（必填，可验证）

- [x] `src/develop-service/` 模块落盘：apply 注册 ctx.develop；DevelopService.run/stage/listWorkflows 三方法正确（复用 executor/loader——mock delegate，不真实调 kimi）
- [x] workflow CLI 装配两插件：`workflow run --file develop --instance <实例>` 走 ctx.develop.run() 链路（命令面不变，help --json 契约不变）
- [x] 与 capability 服务同 ctx 共存无冲突（ctx.plugin(DevelopService) + ctx.plugin(CapabilitiesService)）
- [x] 测试全绿（服务注册/run/stage/list/共存/CLI 装配）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 落盘（三件套）+ 术语表登记 + AGENTS 树同步 + module-boundaries 红线登记

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 46 三决策已登记 spec §核心决策 + §成功标准）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（specs/modules/develop-service.md 落盘 + check 全绿）
- [x] design 已确认（designs/develop-service.md 落盘 + check 全绿 + mermaid 2/2 通过）

## 分步执行

### Step 1: types.ts（类型先行）

- 文件：`src/develop-service/types.ts`（新增）
- 改动：DevelopRunOptions / DevelopStageOptions / DelegateFn / LoadCapabilityFn / DevelopService 形状 / DEVELOP_ERROR_CODES——按 design §类型定义（import type 自 workflow/capability types，不 import runtime/）
- 验证：`npm run typecheck` 通过
- 回滚方式：git revert 新增文件

### Step 2: services/develop.ts（DevelopService 子类）

- 文件：`src/develop-service/services/develop.ts`（新增）
- 改动：`DevelopService extends Service`（super(ctx,'develop') + declare module 类型合并）——run(opts)：workflow-loader.loadWorkflow（缺省 develop）→ workflow-executor.executeWorkflow（透传 cwd/timeoutMs/instance/delegate/loadCapability/evaluate）→ WorkflowResult；stage(opts)：startStep 透传；listWorkflows()：复用 loader。默认 delegate/loadCapability 经 executor 既有惰性 ctx（ctx.capabilities）
- 验证：develop-service.test.ts 服务注册用例（ctx.develop 可解析）
- 回滚方式：git revert 新增文件

### Step 3: index.ts（apply 注册）

- 文件：`src/develop-service/index.ts`（新增）
- 改动：`export function apply(ctx) { return ctx.plugin(DevelopService); }` + 导出 DevelopService/types
- 验证：test 断言 ctx.plugin(apply) 后 ctx.develop 可用
- 回滚方式：git revert 新增文件

### Step 4: CLI 装配两插件

- 文件：`src/workflow/commands/run.ts` + `src/workflow/cli.ts`
- 改动：run handler 装配流程改为 ctx.plugin(DevelopService) + ctx.plugin(CapabilitiesService) → ctx.develop.run({workflow, instance, timeoutMs, delegate})；命令面不变（--file/--instance/--step/--timeout-ms 参数契约零变化）；帮助文案如有必要微调（不含契约变更）
- 验证：`workflow run --file develop`（mock delegate 经 CliOptions 注入）走 ctx.develop 链路；help --json 契约不变（cli-contract check 通过）
- 回滚方式：git revert run/cli 改动

### Step 5: 测试全量

- 文件：`src/develop-service/develop-service.test.ts`（新增）+ 存量 workflow 测试回归
- 改动：服务注册/run（mock delegate 断言复用 executor 行为）/stage 单步（startStep 透传）/listWorkflows/两插件共存/CLI 装配冒烟；测试串行（{name, fn} + for await）
- 验证：`npm test` 全绿（develop-service + workflow 存量回归）
- 回滚方式：git revert 新增测试

### Step 6: 文档同步（主 agent）

- 文件：术语表（develop-service 词条）+ AGENTS.md 结构树 + module-boundaries 红线（check.config.json：develop-service → workflow → capability 单向，不 import runtime/）
- 改动：登记词条/红线；结构树加 src/develop-service/
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档改动

### Step 7: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs 本 plan
- 验证：审查报告落盘 `audits/2026-08-14-develop-service-review.md` + postmortem `audits/2026-08-14-develop-service-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
