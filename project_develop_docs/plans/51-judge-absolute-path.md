# Plan: 51-judge-absolute-path

<!-- 模板说明：复制本文件到 project_develop_docs/plans/ 下（命名 {phase}-{模块}.md），然后填写内容。本模板 = ticket 标准（Blocked by + Status + 验收标准）+ 现有分步执行结构。另一个人拿着这份 plan 按步骤改代码，改完就能得到预期结果。删除本注释块。 -->

> 创建日期: 2026-08-14 14:30
> 场景: plan 50 遗留局限——`--instance` 传跨盘绝对路径时 `{instance_file}` 替换出的判据路径经 toJudgePath 相对化失败（`path.relative` 跨盘返回绝对路径），file 判据假阴性"文件不存在"。彻底解 = judge-engine 的 file/grep 判据支持绝对路径（isAbsolute 判定：绝对直接用 / 相对 join）。两决策拍板（AskUserQuestion）：isAbsolute 判定 / 删除 toJudgePath 变通。
> 状态：已完成
> 关联 spec: project_develop_docs/specs/modules/workflow.md
> 关联 design: project_develop_docs/designs/workflow.md
> Blocked by: 50-verifier-capability-and-instance-file.md（已完成——{instance_file} 变量就位，本任务修复其跨盘局限）

## 变更范围

- 新增/修改文件：
  - `src/workflow/judge-engine.ts`（file/grep 判据 isAbsolute 判定：绝对直接用不 join / 相对 join）
  - `src/workflow/workflow-executor.ts`（删除 toJudgePath 变通——resolveJudgeVariables 不再做绝对→相对转换）
  - `src/workflow/workflow.test.ts`（绝对路径判据用例：file/grep 绝对路径正常判定 + 相对路径回归 + 跨盘假阴性用例）
  - 文档：`specs/modules/workflow.md` + `designs/workflow.md`（已按终态更新，本 plan 验证）+ `src/workflow/README.md`（判据绝对路径说明）+ `src/workflow/agent.md`（落点）+ devlog（跨盘局限关闭）
- 不改动：
  - `src/capability/` / `src/develop-service/` / `src/judge-service/`（零改动）
  - workflow-loader.ts（判据解析不变——isAbsolute 是运行时判定）
  - CLI 命令面（参数契约不变）

## 验收标准（必填，可验证）

- [x] judge-engine file/grep 判据：path 绝对 → 直接用（不 join）；相对 → join(cwd, path)（现状回归）
- [x] `--instance` 跨盘绝对路径 + `{instance_file}` 判据 → file 判据正常判定（假阴性消失）
- [x] toJudgePath 变通删除（executor 不再绝对→相对转换——grep 确认无残留）
- [x] 相对路径判据行为不变（存量测试回归）
- [x] 测试全绿（绝对/相对/跨盘用例）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
- [x] 模块 README/agent.md 同步 + devlog 跨盘局限关闭——主 agent 改，coder 不碰 .md

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——plan 51 两决策已登记 spec §核心决策 15 + §成功标准 15）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] postmortem 已落盘 audits/（复盘与审查报告成对——**先审查后复盘，两项各自独立勾选**；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（specs/modules/workflow.md plan 51 更新落盘 + check 全绿）
- [x] design 已确认（designs/workflow.md plan 51 更新落盘 + check 全绿 + mermaid 通过）
- [x] 强制 workflow orient/design 门禁已过（--step orient/design --instance <实例文件>——self 纯门禁判据验证，真实应用）

## 分步执行

### Step 1: judge-engine file/grep 绝对路径判定

- 文件：`src/workflow/judge-engine.ts`
- 改动：file 分支（约 :101-115）与 grep 分支（约 :118-136）——`const path = isAbsolute(judge.path) ? judge.path : join(base, judge.path)`（绝对直接用不 join / 相对 join）；import isAbsolute（node:path 已有 join——补 isAbsolute）
- 验证：workflow.test.ts 加用例——file 判据绝对路径（mkdtemp 绝对路径）正常判定；grep 判据绝对路径正常；相对路径回归（存量用例不破）
- 回滚方式：git revert judge-engine 改动

### Step 2: 删除 toJudgePath 变通

- 文件：`src/workflow/workflow-executor.ts`
- 改动：`resolveJudgeVariables` 删除 toJudgePath 调用（file/grep 直接 `resolveInstanceFile` 替换，不再绝对→相对转换）；删除 toJudgePath 函数定义 + 相关注释
- 验证：grep 确认 toJudgePath 无残留；workflow.test.ts 原"绝对路径转相对防 join 假阴性"用例更新（judge-engine 支持绝对后直接判定）
- 回滚方式：git revert executor 改动

### Step 3: 测试全量

- 文件：`src/workflow/workflow.test.ts`
- 改动：绝对路径判据用例（file/grep）+ 跨盘假阴性用例（临时目录绝对路径 + {instance_file}）+ 相对路径回归；测试串行（{name, fn} + for await）
- 验证：`npm test` 全绿
- 回滚方式：git revert 测试

### Step 4: 文档同步（主 agent）

- 文件：`src/workflow/README.md`（判据绝对路径说明）+ `src/workflow/agent.md`（落点）+ `src/workflow/devlog.md`（跨盘局限关闭——plan 50 坑更新）
- 验证：`npm run check -- --strict` 全绿
- 回滚方式：git revert 文档改动

### Step 5: 全量验证 + 对抗式审查

- 改动：`npm run verify` 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs 本 plan；生产入口验证跨盘 --instance + file 判据
- 验证：审查报告落盘 `audits/2026-08-14-judge-absolute-path-review.md` + postmortem `audits/2026-08-14-judge-absolute-path-postmortem.md`
- 回滚方式：验收不通过 → 修至全绿再提交
