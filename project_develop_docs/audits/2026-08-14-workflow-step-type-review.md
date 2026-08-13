# plan 48 对抗式审查报告（workflow step 类型化 + 2 bug 修复）

> 创建日期: 2026-08-14 10:20
> 场景: plan 48（workflow step 类型化——判据门禁混合型 self/delegate）+ 2 个 bug 修复（cmd 判据 Windows shim ENOENT / 超时配置）实现完成后，主 agent 委托 explore 子 agent（agent-174）对抗式审查——结果导向复核已完成改动，非取证。
> 审查对象: src/workflow/{types,workflow-loader,workflow-executor,judge-engine,workflows/develop,workflow.test}（plan 48 增量 + 2 bug 修复）

## 审查结论

**可交付（零 🔴）。** 核心实现（step 类型化三决策 + 两个 bug 修复）语义正确、测试扎实、向后兼容回归覆盖到位，无功能性缺陷。4 🟡 + 4 💭 全部处置（见下）。

## 审查重点逐条核对

| 对抗点 | 结论 | 证据 |
|--------|------|------|
| self 纯门禁 | ✅ 零 delegate 调用、StepResult 无 delegation、judge pass→next/done + fail→retry/abort；self 无 capability + judge 必填 shape 校验；测试 calls.length===0 真断言 | executor:224-240 + loader:228-234 + test:1099-1251 |
| 缺省 delegate 向后兼容 | ✅ `?? "delegate"`；capability 必填校验 delegate 分支生效；assertCapabilityPrereq 补 undefined 防御；回归测试 2 处 | executor:194/116 + loader:227 + test:407,1244 |
| fatal/null 二分 | ✅ 两分支 evaluate 异常包 JUDGE_FAILED throw；委派失败走 fail 分支 | executor:218-222,277-281 |
| bug ① ENOENT | ✅ `EINVAL \|\| (ENOENT && hasCmdShimOnPath)`；EINVAL 保留；真命令不存在仍穿透；2 用例真实复现 | judge-engine:109 + test:544-588 |
| bug ② 超时 | ✅ 优先级 `judgeTimeoutMs ?? timeoutMs ?? 60_000`；loader 正整数校验；executor 两分支透传；5 用例 | judge-engine:166 + test:590-622,1253 |
| develop.md 标注 | ✅ orient/design/test/verify = self + implement = delegate；test/verify judge-timeout-ms 300000 | develop.md + test:487-504 |
| 流程红线 | ✅ 改动文件集与 plan 范围一致；测试串行；复用 ERR_WORKFLOW_*；无硬编码路径 | — |
| 测试质量 | ✅ ~11 新增用例全真断言行为；ENOENT/超时连 mock 调用次数与参数都断言 | — |

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 处置 |
|---|------|------|
| 🟡-1 | self 步骤 judge 判据能力断言缺口——`judge: judge: ghost` 被当业务失败反复 retry 而非 CAPABILITY_PREREQ | 已修（agent-175）：assertJudgePrereq 抽独立函数 self/delegate 共用——self 步骤 judge 判据前断言（不满足 fail-loud 不进判据）+ 2 用例 |
| 🟡-2 | design §类型定义块未同步 timeoutMs/judgeTimeoutMs（"原文落盘"链断裂） | 已修（主 agent）：design 补两字段 |
| 🟡-3 | spec 示例 self 步骤带 capability: coder（照抄被 loader 拒） | 已修（主 agent）：删 self 示例 capability 行 |
| 🟡-4 | judge-timeout-ms 新字段无用户文档（写新声明不知道存在，60s 老坑复踩） | 已修（主 agent）：spec 接口定义 + README 补字段说明 |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-5 | 判据级 timeoutMs 在声明语言中不可达（只能程序化构造） | 接受（步骤级覆盖实际需求；文档注明"判据级仅程序化，声明用步骤级"） |
| 💭-6 | executor self/delegate 双分支代码重复（"无逻辑分叉"靠人工维持） | 接受（当前 40 行重复可控；将来改 retry 语义时抽公共 helper——devlog 登记） |
| 💭-7 | self 分支 evaluate 后无 timedOut() 复查 | 接受（与 delegate 分支行为一致，非回归） |
| 💭-8 | judge-timeout-ms 对非 cmd 判据静默忽略 | 接受（低影响；文档已注明"仅对 cmd 判据生效"） |

## 验证说明

审查为只读静态核对。处置后主 agent 重跑 `npm run verify` 全绿（exit=0，typecheck + 70 workflow 测试 + check -- --strict + 解耦断言）；生产入口 `workflow run --file develop --step orient` 五步全链路真实跑通（self 门禁 + 真实 coder 委派 305s + npm test/verify 判据，completed）。
