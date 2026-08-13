# plan 50 对抗式审查报告（verifier capability 声明 + {instance_file} 变量）

> 创建日期: 2026-08-14 13:00
> 场景: plan 50（verifier capability 声明 + workflow {instance_file} 变量 + orient 判据 slug 化）实现完成后，主 agent 委托 explore 子 agent（agent-179）对抗式审查——结果导向复核已完成改动，非取证。
> 审查对象: src/capability/runtime/capabilities/verifier.md + src/workflow/workflow-executor.ts（变量替换）+ src/workflow/workflows/develop.md（orient 判据）+ 三个测试文件

## 审查结论

**可交付（零 🔴）。** 实现与三决策、spec/design 终态一致，`resolveInstanceFile`/`assertVariablesBound`/`resolveJudgeVariables` 三函数边界清晰、fail-loud 语义完整，win32 join 坑的修复（toJudgePath 相对化）及跨盘局限登记均到位，测试对核心行为断言真实。3 🟡 + 4 💭 全部处置。

## 审查重点逐条核对

| 对抗点 | 结论 | 证据 |
|--------|------|------|
| verifier 声明正确性 | ✅ tools 只读白名单（Read/Grep/Glob 无写工具）+ outputContract 对齐裁决契约 + 正文裁决纪律；loader 能正确 load | verifier.md + runtime.test.ts:189-202 |
| {instance_file} 替换正确性 | ✅ 替换判据/步骤；未绑定 → INVALID_DECLARATION fail-loud；替换点 file/grep/cmd/task；grep pattern 不替换；绝对路径 → 相对 cwd 规范化 | executor resolveInstanceFile/assertVariablesBound/resolveJudgeVariables |
| 绑定检查时机 | ✅ 执行前全声明检查（连锁模式）；self/delegate 两分支都调用 | executor:263 |
| orient 判据 | ✅ `file: {instance_file}` 替代硬编码；生产入口 `--step orient --instance <当前 plan>` 判据验证当前任务文件 | develop.md + 冒烟验证 |
| 向后兼容 | ✅ 无 {instance_file} 引用存量声明不变；develop-service 适配正确 | develop-service.test.ts:134-152 |
| 流程红线 | ✅ 测试串行；错误码复用 ERR_WORKFLOW_INVALID_DECLARATION；无硬编码路径 | — |
| 测试质量 | ✅ verifier load 真断言白名单/契约；{instance_file} 6 用例真断言；develop.md 判据断言更新；存量回归 | workflow 76→82 + capability runtime 13→14 |

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 处置 |
|---|------|------|
| 🟡-1 | 全声明绑定检查与单步门禁冲突——`--step design` 也因 orient 引用 {instance_file} 报错（与 plan 49"只验证该步"冲突） | 用户拍板 A 单步只查执行步（AskUserQuestion）→ 已修（agent-180）：assertVariablesBound 加 scope.fromIndex——单步只查从 startIdx 起的执行步；连锁保持全声明早报错；+5 用例（含 💭-4/5） |
| 🟡-2 | spec §接口定义示例残留硬编码 `file: instance_workflow/develop/{slug}.md`（与 plan 50 消除的形态矛盾） | 已修（主 agent）：示例更新为 `file: {instance_file}` + 注释说明变量由 --instance 绑定 |
| 🟡-3 | src/capability/agent.md 未同步 verifier 落点（md 即知识源缺口——子 agent 进模块不知道有 verifier profile） | 已修（主 agent）：agent.md 接口规范节登记现有 profile 清单（coder + verifier） |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-4 | grep path 替换 + pattern 不替换 + cmd command 替换无测试 | 已补（agent-180）：2 用例钉住最小面主张 |
| 💭-5 | 全声明检查"后续步骤引用"无多步用例 | 已补（agent-180）：连锁模式 a 无变量 + b 引用 → a 委派前拦截指向 b |
| 💭-6 | orient 判据 `file: {instance_file}` 与 eager 上下文读取语义重叠（实例缺失先抛 INPUTS_MISSING 非判据 fail） | 接受（plan 45 语义非回归；门禁仍 fail-loud 不前进；判据对 grep/cmd 类引用仍有独立价值） |
| 💭-7 | verifier.md whenToUse 语法 `judge: verifier` 缺前缀 | 已修（主 agent）：补全 `judge: judge: verifier` |

## 验证说明

审查为只读静态核对。处置后主 agent 重跑 `npm run verify` 全绿（exit=0，typecheck + 87 workflow 测试 + check --strict + 解耦断言）；生产入口 `--step orient --instance <当前 plan>` 判据验证当前任务文件存在（slug 化真实生效）。
