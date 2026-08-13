# plan 46 对抗式审查报告（develop-service 开发流程 cordis 服务插件）

> 创建日期: 2026-08-14 05:50
> 场景: plan 46（DevelopService 开发流程 cordis 服务插件——apply 注册 ctx.develop + run/stage/listWorkflows + CLI 装配）实现完成后，主 agent 委托 explore 子 agent（agent-166）对抗式审查——结果导向复核已完成改动（假设实现有 bug/漏洞/契约破坏，逐条验证），非取证。
> 审查对象: src/develop-service/（index.ts + services/develop.ts + types.ts + develop-service.test.ts）+ src/workflow/commands/run.ts（CLI 装配）+ src/test/run-all.ts（测试注册）

## 审查结论

**可交付（零 🔴）。** 薄服务壳成立（executor/loader/judge 零改动，仅 run.ts 装配层 + 新模块）；错误码归一化与命令面契约经存量测试逐条核对行为完全兼容；测试 11 用例全部为行为断言（非只查状态码）。2 🟡 + 4 💭 全部处置（见下）。

## 审查范围确认

- 静态核对（未运行测试）：实现全量 + executor/loader/judge-engine/cli/types 全量 + spec/design/plan 全量 + 存量 workflow 测试 10 个 run 相关用例逐条比对 + module-boundaries 配置 + 术语表/AGENTS 同步 + devlog 4 坑对照

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 证据 | 处置 |
|---|------|------|------|
| 🟡-1 | spec §接口定义落后于实现——幽灵类型 `DevelopServiceOptions`（spec/design/types.ts 均不存在）+ DevelopRunOptions 缺 workflowDir/evaluate/loadCapability/log | specs/modules/develop-service.md:84-93（修复前） | 已修（主 agent）：spec 接口定义与 design/实现对齐（去幽灵 options + 补字段） |
| 🟡-2 | normalizeDevelopCode 对 ERR_DEVELOP_* 前缀无兜底——DELEGATION_FAILED 未来抛出会原样泄漏到 CLI 命令面，破坏"对外错误码零变化"契约 | run.ts:56-65（修复前） | 已修（agent-167）：default 分支加 `startsWith("ERR_DEVELOP_") ? WORKFLOW_ERROR : code` 兜底 |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-1 | stage() 缺 step 时静默降级为 run（undefined startStep → 从第一步全跑不报错） | 已修（agent-167）：stage 开头显式校验 throw INVALID_OPTIONS——顺带让该码有真实抛出点 |
| 💭-2 | CLI 装配的 CapabilitiesService 是"名义装配"（executor 默认走模块级 getCapabilitiesCtx 自装配另一实例） | 接受（拍板决策：默认走 executor 既有惰性 ctx 机制）；README 已注"经 executor 既有惰性 ctx 默认路径"——文档覆盖到位 |
| 💭-3 | 测试 4 对 evaluate 透传的断言是间接的（注入 mockEvaluate 但不断言被调用） | 接受（薄壳一行透传，风险低）；后续如需收紧补调用计数断言 |
| 💭-4 | 小瑕疵：run.ts:30 resolveDeclaration 前双空格缩进；测试用字面量错误码 | 接受（非 check 范围）；字面量与存量测试 11 同模式，一致性小问题 |

## 审查重点逐条核对

1. **薄服务壳（零重复实现）** ✓——三方法均为 resolveDeclaration → executeWorkflow（透传）薄壳；无编排/注入/判据/路由重写；resolveDeclaration 只在服务层包码（loader 裸 Error → INVALID_DECLARATION）；import 边界仅 services+types+type-only（无 runtime/）
2. **run/stage/listWorkflows 正确性** ✓——缺省 develop；stage startStep 透传（skipped 由 executor 保证，测试 6 断言）；listWorkflows 复用 loader；声明不存在 → UNKNOWN_WORKFLOW；workflowDir 注入
3. **CLI 装配与命令面** ✓——两插件同 ctx 共存（测试 9）；名字/路径双形式分流正确（isPathLike 单一判定）；错误码归一化经存量测试逐条核对兼容；help --json 契约零变化
4. **开发流程红线** ✓——coder 未改 .md；测试串行；ERR_DEVELOP_* 风格；无硬编码路径（mkdtempSync）
5. **与 spec/design 一致性** ✓（除 🟡-1）——三决策全部落地；devlog 4 坑处置完整
6. **测试质量** ✓——11 用例全部行为断言；存量 workflow 53 测试回归经逐条比对无契约破坏（UNKNOWN_WORKFLOW/INVALID_DECLARATION/UNKNOWN_STEP/JUDGE_FAILED/ERR_WORKFLOW 全部与改动前一致）；run-all.ts 注册正确

## 验证说明

审查为只读静态核对。处置后主 agent 重跑 `npm run verify` 全绿（exit=0，typecheck + 59 测试组 + check -- --strict + 解耦断言），workflow 53 + develop-service 11。
