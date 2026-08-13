# 开发实例：开发流程 cordis 插件化（develop 业务能力做成真实 cordis 服务插件）

> 创建日期: 2026-08-14 04:30
> 场景: 用户确认 AI-native 开发范式方向后问"开发流程的 cordis 插件做好了吗"——主 agent 核实：capability 模块（cordis 插件底座：ctx.capabilities 服务 + templates + runtime）已做好（plan 44/45），但"开发流程本身"还不是插件（develop 五步 = workflow 声明数据 + workflow CLI 执行器）。用户拍板"可以 开始吧"——把开发流程的业务能力做成真实 cordis 服务插件。

## 当前阶段

Orient（实例化完成）→ **Spec（待决策对齐）** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

把开发流程（orient/design/implement/test/verify 五步业务能力）做成真实 cordis 服务插件（如 develop 服务：每阶段一个服务方法或子插件，coder 委派走插件服务）——对齐用户 AI-native 范式："用 agent-core 通过插件的方式替代 kimi code 原生 agent 工具进行 coder 委派"。

## 关键决策/上下文（用户拍板 + 现状，勿重开）

- **AI-native 范式方向（2026-08-14 拍板）**：cordis 插件化 + capability 模板，给 coding agent"复制模板填业务"——模板代码结构强制，不是文档 LLM 自觉
- **capability 模块（plan 44 已落地，e72cab0）**：依赖 cordis 的独立模块——`apply(ctx)` 注册 `ctx.capabilities` 服务（list/load/delegate）+ runtime/（capability-loader + KimiProvider）+ templates/（apply/service/consumer 三模板）
- **workflow 委派（plan 44/45 已落地，5bfbbcd）**：执行器进程内 `ctx.capabilities.delegate()` + `--instance`/`inputs` 注入 + delegate 前能力断言
- **现状缺口**：develop 五步 = workflow 声明数据（develop.md）+ workflow CLI 执行器——**不是 cordis 插件**；唯一真正的 cordis 插件 = capability 模块本身
- **用户拍板"可以 开始吧"（2026-08-14）**：把开发流程的业务能力做成真实 cordis 服务插件

## 本任务判据/验收要点（初步，Spec 定）

1. 开发流程业务能力封装为 cordis 服务插件（Service 子类 + apply 注册）
2. 插件复用现有底座（capability 委派 + workflow 判据/注入），不重复实现
3. 消费方闭环验证（inject 或 CLI 薄壳装配）
4. verify 全绿 + check --strict 全绿 + 对抗式审查 + postmortem

## 待确认项（Spec 阶段对齐，方向决策——勿自行拍板）

- [ ] **插件形态**：DevelopService（五步业务服务插件，每阶段一个方法）vs workflow 整体插件化（ctx.workflow 服务）vs 只做示范插件（现有能力 wrap 成服务）
- [ ] **与 workflow CLI 关系**：CLI 变薄壳（内部装配插件）vs 并存（CLI 消费插件）vs 插件独立（主 agent 另一入口）
- [ ] **消费方**：主 agent 怎么调（workflow CLI 是 Node 进程，主 agent 是 kimi CLI——只能 bash 调 CLI 或插件被 CLI 装配）——确定实际消费链
- [ ] **与 plan 43 workflow-executor 的关系**：DevelopService 内部复用 executor 还是替代？（避免重复实现 = plan 44 死代码教训）

## 参考

- capability spec：`specs/modules/capability.md`（cordis 插件形态 + 决策表）
- workflow spec/design：`specs/modules/workflow.md` + `designs/workflow.md`（编排层 + plan 45 注入）
- 模板：`src/capability/templates/service-plugin.ts`（Service 子类模板——coder 复制源）
- 参考实现：`src/capability/services/capabilities.ts`（ctx.capabilities 服务）
