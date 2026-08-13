# plan 45 对抗式审查报告（workflow 委派注入任务实例上下文）

> 创建日期: 2026-08-14 04:00
> 场景: plan 45（workflow 委派注入任务实例上下文——--instance 注入 + step inputs 业务文件声明 + delegate 前能力断言）实现完成后，主 agent 委托 explore 子 agent（agent-163）对抗式审查——结果导向复核已完成改动（假设实现有 bug/漏洞/契约破坏，逐条验证），非取证。
> 审查对象: src/workflow/{types,workflow-loader,workflow-executor,commands/run,cli,workflows/develop,workflow.test}.ts（+13 用例，agent-162 实现）

## 审查结论

**可交付（无 🔴）。** 三特性实现与 spec/design 终态一致，fail-loud 语义与时序正确，测试断言真实行为且覆盖关键路径。4 🟡 + 3 💭 全部处置（见下）。

## 审查范围确认

- 改动文件 12 个（含 2 个新增），与 git diff --stat 一致；`src/capability/` 零改动 ✓
- 测试数 51（38 存量 + 13 新增）✓；develop.md inputs 引用文件（specs/template.md、designs/template.md）真实存在 ✓

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 证据 | 处置 |
|---|------|------|------|
| 🟡-1 | judge 判据的验证委派 task 未注入 instance/inputs 上下文——`buildJudgeTask(step.id, step.task)` 用原始 task，验证子 agent 拿不到任务实例上下文 | workflow-executor.ts:216（修复前） | 已修（agent-164）：改 `buildJudgeTask(step.id, taskWithContext)` 与主委派一致 |
| 🟡-2 | "模块边界 check 强制"声明失实——check.config.json moduleBoundaries 无 workflow 规则，checker 只解析到模块级（resolveModuleTarget 取模块名），拦不了 capability/runtime 子路径 | check.config.json:85-114（修复前）、module-boundaries.ts:138-155 | 已修（主 agent）：加 workflow 模块级红线（check 可拦的做实）+ 注释/agent.md/executor 如实标注"runtime/ 子路径细分 check 拦不了靠自觉" |
| 🟡-3 | parseInputsList 不剥元素引号——`["docs/a.md", "b c.md"]` 元素带引号 → ENOENT → 混淆性失败 | workflow-loader.ts:71-77（修复前） | 已修（agent-164）：剥首尾引号（对齐 parseScalar）+ 补用例 |
| 🟡-4 | spec 示例 / plan Step 5 / 实现分工三方不一致——spec 示例 orient 步 inputs 放 plan 路径（硬编码反模式），实现仅 design 步 inputs 模板路径 | specs/modules/workflow.md 接口定义示例（修复前） | 已修（主 agent）：spec 示例改为分工体现（design 步模板路径）+ 补"分工约定"说明（inputs=通用声明、instance=任务上下文，不硬编码 plan 编号） |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-5 | 测试覆盖缺口：缺"capability 无 outputContract + file/grep/cmd 判据 → 不抛"正向用例 | 已补（agent-164）：加正向用例（非 judge 判据不要求 outputContract） |
| 💭-6 | instance 每步重读 + 无大小/编码防御——大文件 inflate task，GBK/二进制内容静默污染 | 接受现状（任务实例文件是主 agent 产出的 md，规模受控）；后续按需加大小上限 |
| 💭-7 | outputContract 断言为浅检查（仅查非空，不校验与 parseJudgeVerdict 固定 {ok,reason} 契约一致） | 登记已知局限（spec 成功标准 10 字面一致即可）；后续 judge-engine 契约演进时收紧 |

## 审查点逐条核对

1. 注入正确性 ✓（instance 块 + inputs 块 `---` 拼接；无注入原样返回回归；路径 isAbsolute 处理；顺序 instance 先 inputs 后）
2. fail-loud 语义 ✓（buildTaskContext 与 assertCapabilityPrereq 均在 retry 循环与 delegate 之前；测试断言 calls.length===0；错误消息含路径/capability 名）
3. 模块边界 ✓ 代码层（仅 import ../capability/index.ts + types，未碰 runtime/——但文档声明曾失实，见 🟡-2）
4. 能力断言正确性 ✓（outputContract 校验严格限定 judge 判据；全链路 CliOptions→CliContext→run handler→executor 贯通）
5. 开发流程红线 ✓（coder 未碰 .md；测试串行逐 await；错误码 ERR_WORKFLOW_* 风格）
6. spec/design 一致性 ✓（三特性对成功标准 8-10；分工合理——见 🟡-4 文档同步）
7. 测试质量 ✓（mock delegate 断言 task 内容非只查状态码；覆盖不传 instance 回归 / judge 缺 outputContract / judge capability 不存在）

## 验证说明

本报告为只读静态审查（agent-163 未运行测试）。处置后主 agent 重跑 `npm run verify`（typecheck + test + check -- --strict + 解耦断言）全绿（exit=0），测试 53（38 存量 + 13 新增 + 🟡-3/💭-5 补 2）。
