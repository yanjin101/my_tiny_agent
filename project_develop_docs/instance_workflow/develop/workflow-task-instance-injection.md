# 开发实例：workflow 委派注入任务实例上下文（业务文件 ↔ capability 协同接线）

> 创建日期: 2026-08-14 03:20
> 场景: 用户确认 AI-native 开发范式方向后，研究两个模块（develop-workflow skill + capability）如何协同执行，参考 dsh（deepseek-harness）源码取证——结论：协同机制 80% 就位，缺"任务实例上下文的确定性接线"。用户拍板进入开发流程（plan 45 候选）。

## 当前阶段

Orient（实例化完成）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

给 workflow 委派链路补上"任务实例上下文"的确定性接线：develop.md step 声明要读哪些业务文件（inputs），workflow run 时注入当前任务实例（plan/实例文件/模块名），委派前断言 capability 能力前提——对齐 dsh tool-ralph（固定流程数据化 + host 防御解码 + 子 agent 形态前提校验）。

## 关键决策/上下文（用户拍板 + 研究结论，勿重开）

- **用户方向（2026-08-14 拍板）**：AI-native 开发范式——cordis 插件化 + capability 模板，给 coding agent"复制模板填业务"，模板代码结构强制，不是文档 LLM 自觉
- **研究结论（2026-08-14，dsh 源码取证 agent-161）**：
  - dsh 形态选择 = tool-ralph 固定流程形态（deployment-owned orchestration，模型只给数据），本项目 develop.md 已是它的"更数据化"版本（纯声明 md，非代码常量）
  - provider 路由对业务文件不可见（引擎侧解析校验）——本项目已同构（workflow step 的 capability: 是名字，KimiProvider 在 capability 模块内部）
  - 业务文件 = 纯数据永不 eval（meta 只 shape 校验）——本项目 develop.md 已是此形态
  - 缺口：develop.md task = 通用模板文本，无任务实例注入；业务文件路径靠 task 文本引用；coder.md 单一 profile 无能力前提校验
- **协同方案（主 agent 提议，用户确认"可以 开始"）**：
  1. workflow step 增加 `inputs:` 字段（声明要读哪些业务文件，确定性接线）
  2. workflow run 注入任务实例上下文（plan/实例文件/模块名 → task 模板变量）
  3. delegate 前 capability 能力前提校验（对齐 tool-ralph requireFreshProvider）

## 本任务判据/验收要点

1. develop.md 各 step 增加 inputs 声明（读哪些业务文件）
2. workflow run 支持注入任务实例上下文（CLI 参数 → task 渲染或 delegate opts）
3. 委派前 capability 声明能力前提校验（不满足 → 明确错误码，fail-loud）
4. workflow 类型/加载器/执行器测试全绿 + check --strict 全绿
5. 对抗式审查 + postmortem 落盘

## 待确认项（Spec 阶段对齐）

- [ ] 任务实例上下文注入方式：CLI `--instance <实例文件路径>` 参数 vs 约定路径自动发现 vs 两者都要
- [ ] inputs 字段形态：step 声明路径列表 vs 实例文件驱动（从实例文件读）
- [ ] 能力前提校验落点：workflow 层 delegate 前断言 vs capability 声明 requires 字段
- [ ] task 注入粒度：模板变量（${instance}/${plan}）渲染 vs 直接拼接

## 参考

- dsh workflow 报告：`research/2026-08-14-0009-deepseek-harness-workflow.md`（meta/body 分离 + 纯编排 + 观察/控制分离）
- dsh 源码取证：agent-161 输出（tool-ralph requireFreshProvider / host 防御解码 / child 继承 parent 上下文）
- 现有实现：`src/workflow/workflows/develop.md`（五步声明）、`src/workflow/workflow-executor.ts`（委派通道）、`src/capability/runtime/capabilities/coder.md`（唯一 profile）
