# 开发实例：workflow step 类型化（判据门禁混合型——主 agent 步骤 + 委派步骤）

> 创建日期: 2026-08-14 09:00
> 场景: 端到端验证闭环后，用户发现"插件覆盖开发流程了吗"的三个缺口，选缺口 3（强制主 agent 走 workflow 链路）。对齐时暴露根本矛盾：develop.md 现有五步**全委派 coder**，但实际开发流程中 orient/design/test/verify 是**主 agent 职责**（spec 要用户拍板、plan 认领、git diff 验收、提交决策）——语义错位（plan 43 设计时未区分步骤类型）。用户拍板：判据门禁混合型 + 每阶段跑 step。

## 当前阶段

Orient（对齐完成）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

workflow step 增加类型区分（**self = 主 agent 步骤：不委派，只跑判据门禁** / **delegate = 委派 capability**），develop.md 五步按真实职责标注类型（orient/design/test/verify = self，implement = delegate）——主 agent 每阶段干完跑 `workflow run --file develop --step <阶段>`，判据不绿不前进，流程强制可执行。

## 关键决策/上下文（用户拍板，勿重开）

- **形态（2026-08-14 拍板）**：判据门禁混合型——develop.md 步骤分两类：主 agent 步骤（orient/design/test/verify——workflow 只做判据门禁：跑对应 judge，不绿不前进）+ 委派步骤（implement——委派 coder）
- **触发（2026-08-14 拍板）**：每阶段跑 step——主 agent 开发时每阶段完成后跑 `workflow run --file develop --step <阶段>`
- **类型语法（2026-08-14 拍板）**：显式 `- type: self|delegate` 字段——delegate 时 capability 必填，self 时无 capability；校验严格、语义清晰
- **self 语义（2026-08-14 拍板）**：self 纯门禁——完全跳过委派，只跑 judge 判据（file/grep/cmd/judge 全支持），不绿 → fail/abort 不前进
- **skill 关系（2026-08-14 拍板）**：skill 降级为知识源（怎么写 spec/design 细则）+ workflow 负责阶段推进强制（每阶段跑 step 判据门禁）——两存并行职责分工明确
- **单步门禁（2026-08-14 拍板）**：`--step <阶段>` 只验证该步判据，不沿 next 链连锁跑后续——主 agent 干完一阶段跑一次门禁，轻量（plan 48 落地时发现 --step 现状 = 起始步骤会连锁跑到 done，重）
- **背景矛盾**：develop.md 现五步全 `capability: coder`——但 orient/design/verify 实际是主 agent 职责（用户拍板在主 agent 侧），plan 43 设计时未区分步骤类型
- **强制效果**：主 agent 不能跳过/遗忘阶段——判据（file:/cmd:）不绿 workflow 报错不前进

## 本任务判据/验收要点（初步，Spec 定）

1. WorkflowStep 支持显式 `type: self|delegate`——delegate 时 capability 必填，self 时无 capability（shape 校验）
2. executor 对 self 步骤完全跳过委派，只跑 judge 判据门禁（file/grep/cmd/judge 全支持）——不绿 → fail/abort 不前进
3. develop.md 五步标注类型：orient/design/test/verify = self（judge 保留），implement = delegate coder
4. 主 agent 每阶段跑 `--step <阶段>` 能强制门禁（判据不绿 → fail/abort，不前进）
5. 向后兼容：无 type 字段的旧声明默认 delegate（存量测试不破）
6. verify 全绿 + check --strict 全绿 + 对抗式审查 + postmortem

## 待确认项（Spec 阶段对齐，方向决策——勿自行拍板）

- [x] **类型语法**：显式 `- type: self|delegate` 字段（delegate 时 capability 必填，self 时无 capability）——已拍板
- [x] **self 步骤的委派语义**：self 纯门禁——完全跳过委派，只跑 judge——已拍板
- [x] **develop-workflow skill 的关系**：skill 知识源 + workflow 强制——已拍板
- [ ] develop.md 各步骤判据是否沿用现有（orient file / design cmd:check / test cmd:npm test / verify cmd:verify）——design 定

## 参考

- 现有声明：`src/workflow/workflows/develop.md`（五步全委派 coder）
- 现有类型：`src/workflow/types.ts`（WorkflowStep：capability 必填 + judge + 分支）
- 现有执行器：`src/workflow/workflow-executor.ts`（每步必委派 delegate）
- skill：`.agents/skills/develop-workflow/SKILL.md`（阶段路由 + 红线）
