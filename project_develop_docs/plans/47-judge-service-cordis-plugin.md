# Plan: 47-judge-service-cordis-plugin

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 07:10
> 场景: cordis 插件生态第三个成员——用户从候选方向选"2"：把 judge 验证（委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON）从 judge-engine 内联逻辑包成 JudgeService 服务插件。三决策拍板（AskUserQuestion）：JudgeService 验证裁决服务 / 复用 parseJudgeVerdict + judge-engine 改调 / 独立模块 src/judge-service/。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/judge-service.md
> 关联 design: project_develop_docs/designs/judge-service.md
> Blocked by: 46-develop-service-cordis-plugin.md（已完成——cordis 服务插件模式确立）+ 44-capability-module.md（已完成——ctx.capabilities 服务就位）

## 变更范围

- 新增/修改文件：
  - 新增 `src/judge-service/`：index.ts（apply 注册 ctx.judge）+ services/judge.ts（JudgeService 子类）+ types.ts + agent.md + README.md + devlog.md + judge-service.test.ts
  - 修改 `src/workflow/judge-engine.ts`（导出 parseJudgeVerdict + judge 分支改调 ctx.judge + JudgeEngineOptions 加 judgeService 注入 seam）
  - 修改 `src/workflow/workflow-executor.ts`（如 judge-engine 默认 judgeService 装配需要——默认惰性 ctx 装配 ctx.judge）
  - 修改 `src/test/run-all.ts`（judge-service 测试注册）
  - 文档：`specs/modules/judge-service.md` + `designs/judge-service.md`（已落盘，本 plan 验证）+ 术语表登记 judge-service 词条 + AGENTS 树同步 + module-boundaries 新红线（judge-service → workflow → capability 单向）
- 不改动：
  - `src/capability/`（委派底座零改动）
  - judge-engine 的确定性判据分支（file/grep/cmd 不动——只 judge 分支改调）
  - `src/workflow/workflows/develop.md`（声明数据零改动）
  - develop-service 模块（平行关系零改动）

## 验收标准（必填，可验证）

- [x] `src/judge-service/` 模块落盘：apply 注册 ctx.judge；JudgeService.judge 方法正确（委派验证 capability + 裁决解析——mock delegate，不真实调 kimi）
- [x] judge-engine 的 judge 分支改调 ctx.judge（经注入 seam）——存量 judge 判据测试（pass/fenced/fail/err 四路径）仍绿（行为不变：委派通道失败 = fail 非异常 / 契约破坏 = fatal throw）
- [x] parseJudgeVerdict 从 judge-engine 导出复用（不重写解析逻辑）
- [x] 与 capability 服务同 ctx 共存无冲突（ctx.plugin(JudgeService) + ctx.plugin(CapabilitiesService)）
- [x] 测试全绿（服务注册/judge 方法/改调回归/共存）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 落盘（三件套）+ 术语表登记 + AGENTS 树同步 + module-boundaries 红线登记

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 47 三决策已登记 spec §核心决策 + §成功标准）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（specs/modules/judge-service.md 落盘 + check 全绿）
- [x] design 已确认（designs/judge-service.md 落盘 + check 全绿 + mermaid 2/2 通过）

## 分步执行

### Step 1: types.ts（类型先行）

- 文件：`src/judge-service/types.ts`（新增）
- 改动：JudgeVerdict / JudgeOptions / JudgeService 形状 / JUDGE_ERROR_CODES——按 design §类型定义（import type 自 workflow types，不 import runtime/）
- 验证：`npm run typecheck` 通过
- 回滚方式：git revert 新增文件

### Step 2: judge-engine 导出 parseJudgeVerdict

- 文件：`src/workflow/judge-engine.ts`
- 改动：`parseJudgeVerdict` 从私有改为 `export`（裁决解析复用——judge-service import 它）
- 验证：typecheck 通过；grep export 存在
- 回滚方式：git revert judge-engine.ts

### Step 3: services/judge.ts（JudgeService 子类）

- 文件：`src/judge-service/services/judge.ts`（新增）
- 改动：`JudgeService extends Service`（super(ctx,'judge') + declare module 类型合并）——judge(task, opts)：capability 缺失 throw INVALID_OPTIONS；委派（默认 ctx.capabilities.delegate，经惰性 ctx 或注入 seam）→ 委派通道层失败（error/ok=false）返回 {ok:false} fail 裁决；委派 ok → parseJudgeVerdict(output, capability)（契约破坏 throw）→ JudgeVerdict
- 验证：judge-service.test.ts 服务注册 + judge 方法用例（mock delegate 四路径：pass/fail/契约破坏/委派通道失败）
- 回滚方式：git revert 新增文件

### Step 4: judge-engine 改调 ctx.judge（单一实现）

- 文件：`src/workflow/judge-engine.ts` + `src/workflow/workflow-executor.ts`
- 改动：judge-engine 的 judge 分支改为调 judgeService（JudgeEngineOptions 加 `judgeService?: JudgeService` 注入 seam——测试注入替身；默认经 executor 惰性 ctx 装配 ctx.judge）；judge 分支：verdict.ok → passed / fail（detail 带 reason）——委派通道失败（{ok:false} fail 裁决）与契约破坏（throw）语义与现状一致；executor 透传 judgeService 或默认装配
- 验证：存量 judge 判据测试（passDelegate/fencedDelegate/failDelegate/errDelegate 四路径）仍绿（改调后行为不变）
- 回滚方式：git revert judge-engine/executor 改动

### Step 5: index.ts + 测试全量

- 文件：`src/judge-service/index.ts`（新增）+ `src/judge-service/judge-service.test.ts`（新增）+ `src/test/run-all.ts`
- 改动：apply 注册 + 导出；测试——服务注册/apply 等价/judge 方法（mock delegate）/与 capability 服务共存/改调回归（复用或对齐 judge-engine 存量用例）；run-all.ts 注册
- 验证：`npm test` 全绿（judge-service + workflow 存量回归）
- 回滚方式：git revert 新增测试

### Step 6: 文档同步（主 agent）

- 文件：术语表（judge-service 词条）+ AGENTS.md 结构树 + module-boundaries 红线（check.config.json：judge-service → workflow → capability 单向，不 import runtime/）
- 改动：登记词条/红线；结构树加 src/judge-service/
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档改动

### Step 7: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs 本 plan
- 验证：审查报告落盘 `audits/2026-08-14-judge-service-review.md` + postmortem `audits/2026-08-14-judge-service-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
