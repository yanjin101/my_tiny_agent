# plan 51 对抗式审查报告（judge-engine 判据绝对路径支持）

> 创建日期: 2026-08-14 15:00
> 场景: plan 51（judge-engine file/grep 判据 isAbsolute 判定 + 删除 toJudgePath 变通——修复 `--instance` 跨盘绝对路径假阴性）实现完成后，主 agent 委托 explore 子 agent（agent-182）对抗式审查——结果导向复核已完成改动，非取证。
> 审查对象: src/workflow/judge-engine.ts（isAbsolute 判定）+ workflow-executor.ts（删 toJudgePath）+ workflow.test.ts（+4 用例）

## 审查结论

**可交付（零 🔴）。** 两决策实现与 spec/design/plan 完全一致：isAbsolute 判定正确且相对路径零回归、toJudgePath 删除彻底无残留、{instance_file} 绝对路径端到端打通、错误码/无硬编码路径/测试串行等红线均守。2 🟡 + 4 💭 全部处置。

## 审查重点逐条核对

| 对抗点 | 结论 | 证据 |
|--------|------|------|
| isAbsolute 判定正确性 | ✅ file/grep 分支 `isAbsolute ? path : join(base, path)` 与 spec/design 逐字一致；win32 isAbsolute 对 C:\/D:/ 均 true；相对路径零回归；file 三态（isFile/isDir/catch）与 grep 异常路径未动 | judge-engine:124/142 |
| toJudgePath 删除彻底性 | ✅ 函数定义/relative import/调用点全删除；resolveJudgeVariables 删 cwd 参数两调用点更新；grep toJudgePath 零残留 | executor:165/316/376 |
| {instance_file} 集成 | ✅ executor 直接传替换后路径；测试断言 capturedPath === absInstance（旧代码会失败——有效回归护栏） | test:1417 |
| 向后兼容 | ✅ 相对路径判据行为不变；file/grep 语义（目录不算/正则非法 throw）保留 | — |
| 边界/异常 | ✅ 绝对路径文件不存在 → not-pass 非异常；grep 绝对不可读 → throw（与相对同构） | test:575-576 |
| 流程红线 | ✅ coder 未改 .md；测试串行；复用错误码；no-user-path 通过 | — |
| 测试质量 | ✅ 4 用例真断言 + win32 门控跨盘用例（agent-183 补——真区分度断言） | test:1421 + 新增 |

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 处置 |
|---|------|------|
| 🟡-1 | spec §判据表达式未随 plan 51 更新（`file: <相对路径>` 仍写相对——与 §功能范围 15 绝对支持矛盾） | 已修（主 agent）：判据表达式节更新为"相对或绝对路径"（绝对直接用、相对 join cwd） |
| 🟡-2 | 跨盘测试名实不符——:1421 用例同盘（tmpdir）不复现原始跨盘失败，对决策 2 回归不设防 | 已修（agent-183）：补 win32 门控跨盘单元用例（C:\ 判据 + D:\ cwd 字面量——isAbsolute 分支退化防护：② 场景真实存在绝对路径 + 不同盘 cwd 断言 pass）+ 原用例改名"跨目录（同盘）"如实表述 |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-1 | devlog 计数基线过期（82 → 91 应为 87 → 91——plan 50 尾补 5 例后基线） | 已修（主 agent）：devlog 演进里程碑补注基线 87 |
| 💭-2 | 坑记录分流标注口径（🔒 测试 vs 📖 测试——按项目硬规则表测试属 📖） | 已修（主 agent）：devlog 坑记录分流改 📖 |
| 💭-3 | grep 绝对路径不可读无显式用例 | 接受（与相对同构，测试 :583 已覆盖相对） |
| 💭-4 | plan 行号漂移（Step 1 引用旧行号） | 接受（plan 近收尾无执行影响） |

## 验证说明

审查为只读静态核对。处置后主 agent 重跑 `npm run verify` 全绿（exit=0，typecheck + 测试 + check --strict + 解耦断言）；生产入口验证跨盘 `--instance`（Temp C 盘 + cwd D 盘）+ `file: {instance_file}` 判据正常判定（此前假阴性"文件不存在"）。
