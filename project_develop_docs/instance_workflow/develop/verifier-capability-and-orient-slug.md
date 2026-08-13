# 开发实例：verifier capability 声明 + develop.md orient 判据 slug 化（judge 真实委派）

> 创建日期: 2026-08-14 12:00
> 场景: 主线任务 ②——用户排除 agent-core（候选 ③）后回到主线：补 judge 真实委派的空缺（plan 47 遗留）+ 强制 workflow 真实落地的障碍（orient 判据硬编码旧实例文件，plan 43 已知局限）。

## 当前阶段

Orient（调研完成）→ **Spec（待决策对齐）** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

两个关联改动：① 新建 `verifier` capability 声明（验证裁决 agent profile——读产物 + 输出裁决 JSON `{ok, reason}`，让 judge 判据真实委派而非全 mock）② develop.md orient 判据 slug 化（不再硬编码 `workflow-orchestration.md`，改为验证"当前任务的实例文件"存在——强制 workflow 每次开发检查的是当前任务不是旧文件）。

## 关键决策/上下文（现状 + 用户拍板，勿重开）

- **主线（2026-08-14 拍板）**：用户排除 agent-core（候选 ③）后回到主线 = ② verifier capability 声明（judge 真实委派）
- **verifier 形态（2026-08-14 拍板）**：独立 verifier profile——新建 `src/capability/runtime/capabilities/verifier.md`（验证裁决 agent profile：正文写裁决纪律只输出 JSON {ok, reason} + outputContract 声明裁决契约）；judge 判据真实委派它（不再全 mock）
- **orient slug 化（2026-08-14 拍板）**：声明变量 `{instance_file}`——orient 判据 `file: {instance_file}`；run --instance 传实例文件路径，判据验证它存在（主 agent 干完 orient 跑 `--step orient --instance <实例文件>`）
- **变量范围（2026-08-14 拍板）**：只加 `{instance_file}` 一个变量（当前任务实例文件路径）——最小面够 orient 判据用；不做通用变量机制
- **judge 判据现状（调研）**：judge-engine 的 judge 分支期望子 agent 输出一行裁决 JSON {ok, reason}（裁决契约，契约破坏 throw）；JudgeService 已服务化（plan 47）但**委派目标 capability 不存在**（capabilities/ 只有 coder.md）——judge 判据测试全 mock
- **orient 判据 slug 问题（plan 43 已知局限）**：develop.md orient 判据 `file: workflow-orchestration.md` 硬编码——每次开发检查的都是 plan 43 的旧实例文件；强制 workflow（plan 48/49）真实落地需要它验证"当前任务实例文件"
- **skill 知识源 + workflow 强制（plan 48 拍板）**：主 agent 每阶段跑 `workflow run --file develop --step <阶段>` 判据门禁

## 本任务判据/验收要点（初步，Spec 定）

1. `verifier.md` capability 声明落盘（验证裁决 agent profile：只输出裁决 JSON {ok, reason}，outputContract 声明裁决契约）
2. judge 判据（`judge: judge: verifier`）能真实委派——capability 服务 load verifier 成功 + delegate 前断言通过（outputContract 非空）
3. develop.md orient 判据 `file: {instance_file}`——run --instance 传实例文件路径，判据验证它存在（不再硬编码 workflow-orchestration.md）
4. verify 全绿 + check --strict 全绿 + 对抗式审查 + postmortem

## 参考

- judge-engine：`src/workflow/judge-engine.ts`（defaultJudgeTask + parseJudgeVerdict 裁决契约）
- judge-service：`src/judge-service/services/judge.ts`（委派 + 裁决解析）
- capability 声明现状：`src/capability/runtime/capabilities/coder.md`（唯一 profile）
- develop.md orient 判据：`src/workflow/workflows/develop.md:17`（硬编码）
- devlog slug 记录：`src/workflow/devlog.md:55`（plan 43 已知局限）
