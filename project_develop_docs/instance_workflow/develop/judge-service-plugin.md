# 开发实例：judge 验证 cordis 服务插件（第三个 cordis 插件）

> 创建日期: 2026-08-14 06:30
> 场景: plan 44/45/46 后 cordis 插件生态已有 capability（委派底座）+ develop-service（开发流程业务服务）两个成员。用户在 plan 46 提交后从候选方向选了"2"——第三个插件：把 judge 验证包成 cordis 服务（对齐 AI-native 范式：业务能力插件化）。

## 当前阶段

Orient（调研完成）→ **Spec（待决策对齐）** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

把"验证裁决"（judge：委派验证 capability 做 LLM 裁决，二次解析裁决 JSON {ok, reason}）从 judge-engine 的内联逻辑包成 cordis 服务插件（如 JudgeService）——复用 judge-engine 裁决解析 + capability 委派，薄服务壳，对齐 develop-service 模式。

## 关键决策/上下文（现状 + 用户拍板，勿重开）

- **AI-native 范式（2026-08-14 拍板）**：cordis 插件化——业务能力插件化替代 kimi 原生 agent 工具做委派；templates 给 coder 复制填业务
- **插件生态现状**：capability（plan 44，ctx.capabilities 服务 + templates）+ develop-service（plan 46，ctx.develop 服务）——develop-service 是 service-plugin 模板的第一个真实消费实例
- **judge 现状（调研）**：judge 判据（`judge: verifier`）在 judge-engine 的 judge 分支——delegate 委派验证 capability → 二次解析裁决 JSON {ok, reason}（契约破坏 throw）；**验证裁决本身未包成服务**
- **用户选择"2"（2026-08-14）**：第三个插件 = judge 验证包成 cordis 服务

## 本任务判据/验收要点（初步，Spec 定）

1. judge 验证能力封装为 cordis 服务插件（Service 子类 + apply 注册）
2. 复用 judge-engine 裁决解析 + capability 委派（零重复实现）
3. 消费方闭环验证（inject 或 CLI/服务装配）
4. verify 全绿 + check --strict 全绿 + 对抗式审查 + postmortem

## 待确认项（Spec 阶段对齐，方向决策——勿自行拍板）

- [ ] **插件形态**：JudgeService（验证裁决服务：judge 方法——委托验证 + 裁决解析）vs 更广的 validation 服务（多类验证聚合）vs 只包裁决解析纯函数
- [ ] **复用关系**：复用 judge-engine 的 parseJudgeVerdict/evaluateJudge（薄壳）vs 重写——plan 44 死代码教训，倾向复用
- [ ] **消费链**：judge-engine 的 judge 分支改调服务 vs 独立服务供外部消费（workflow/develop-service/主 agent）——judge-engine 在 workflow 模块内，JudgeService 放哪（新模块 vs workflow 子目录）
- [ ] **与 verifier capability 的关系**：judge 委派的目标 capability（如 verifier）是否同时声明——当前 capabilities/ 只有 coder.md

## 参考

- develop-service 模式：`specs/modules/develop-service.md` + `designs/develop-service.md`（薄服务壳复用底座——本任务对齐）
- judge-engine 现状：`src/workflow/judge-engine.ts`（judge 分支 + parseJudgeVerdict 裁决解析）
- 模板：`src/capability/templates/service-plugin.ts`（Service 子类模板）
- 术语表：judge（验证裁决，临时，状态在 agent runtime session）
