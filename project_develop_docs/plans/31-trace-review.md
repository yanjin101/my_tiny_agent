# Plan: 31-trace-review — mytiny-trace review 子命令（复盘聚合器）

> 创建日期: 2026-08-11 22:05
> 场景: review 复盘聚合器（原项目 openhand_service/review.ts 未移植）落地——mytiny-trace review 子命令，读 trace 聚合重要指标供大脑做 C1-C4 判定（workflow 迭代闭环）。用户拍板（2026-08-11）：确定性占比 trivial（只做重要指标记录），C1-C4/修订决策全靠 agent；review 放 mytiny-trace 子命令（B 方案）。
> 状态：已完成（2026-08-11 委托 coder agent-107（review.ts + reviewCommand + 测试 26 用例）+ 主 agent 验收（verify --strict 全绿）+ 对抗式审查 agent-108（🔴 无，🟡/💭 全处置）+ postmortem 成对落盘 audits/2026-08-11-trace-review-{review,postmortem}.md）
> 关联 spec: `project_develop_docs/specs/trace.md`（2026-08-11 加 review 消费端）
> 关联 design: `project_develop_docs/designs/trace.md`（2026-08-11 加 review 复盘聚合节）
> Blocked by: 30-trace-restructure（已完成）——Span 类型 + 目录分层 + kind 命名已就位

## 变更范围

- 新增（built-in-cli/trace/）：
  - `src/review.ts`：`analyzeTrace(spans: Span[]): ReviewResult` 纯函数（对齐原项目 openhand_service/review.ts，移植适配：根 span `kind === "run"`）——聚合 totalMs/stepCount/avgStepMs/slowestTools/failedTools/perceiveQuality/toolCallCounts/workflowVersion
  - `src/index.ts`：`reviewCommand`（`review <traceId> [--json]`）——读 trace（复用 reader.readTrace + buildTree）→ analyzeTrace → JSON/文本输出；trace 不存在 → `ERR_TRACE_NOT_FOUND`；events/ 组拒绝（不参与 span 树重建，复用现有错误）
  - `trace.test.ts`：review 测试（聚合正确性：耗时/步数/最慢/失败/感知质量/版本；events/ 拒绝；trace 不存在）
- 修改（文档，主 agent）：
  - `built-in-cli/trace/README.md`：命令表加 review + review 节（聚合指标 + 混合驱动边界 + 行为规范软约束）
  - 行为规范软约束：trace README「review 复盘聚合」节注明——agent 修改 workflow 前先 review 拿证据（有理有据）；workflow 版本块修订附 review 引用
- **实现方式：委托 coder subagent**（单模块新增子命令，原项目 review.ts 有参考实现；任务书 = spec/design + 原项目参考路径）
- **不改动**：openhands-client / openhands-mcp / trace hook / brain-dashboard；**不做** C1/C4 程序预判、跨轮对比、workflow 版本块 check（用户拍板"不要复杂化，剩下靠 agent"）

## 验收标准（必填，可验证）

- [x] 1. `mytiny-trace review <traceId>` 输出 ReviewResult JSON（含 totalMs/stepCount/avgStepMs/slowestTools/failedTools/perceiveQuality/toolCallCounts/workflowVersion）——端到端冒烟字段齐全
- [x] 2. 根 span 找法 `kind === "run"`；workflowVersion 从 run 根 attrs 取；无根 trace 也能聚合（首末 span 时间差）
- [x] 3. events/ 组 traceId 拒绝（复用 ERR_TRACE_NOT_FOUND）；trace 不存在报错
- [x] 4. trace.test.ts 新增 review 用例通过（26/26）；全量 `npm run verify --strict` 全绿
- [x] 5. README 同步（命令表 + review 节 + 行为规范软约束）
- [x] 6. 对抗式审查 + postmortem 闭环（audits 成对：2026-08-11-trace-review-{review,postmortem}.md）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（review 混合驱动边界 + trivial 原则，2026-08-11 已登记）
- [x] 对抗式审查已执行（审查报告落盘 audits/）
- [x] postmortem 已落盘 audits/（成对）
- [x] 文档三件套一致（spec/design/plan）
- [x] 模块 README 同步（built-in-cli/trace/README.md）
- [x] AGENTS.md 结构树同步（trace 行 review 描述）

## 前置条件

- [x] spec 已确认（2026-08-11 更新，check 通过）
- [x] design 已确认（2026-08-11 更新，check 通过）
- [x] 用户拍板：review 放 mytiny-trace 子命令 + 确定性 trivial + 混合驱动

## 分步执行

1. 委托 coder：读 spec/design + 原项目参考 `openhand_service/review.ts`（参考源 = MYPI_REF，analyzeTrace 移植适配）——只改代码文件
2. 主 agent 验收：git diff + 测试 + verify --strict
3. 文档同步（README review 节 + 行为规范软约束）
4. 对抗式审查（explore 新实例）→ 处置
5. postmortem 落盘 + plan 状态改"已完成"
