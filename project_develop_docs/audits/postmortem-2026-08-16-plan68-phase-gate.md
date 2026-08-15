# Postmortem：plan 68 phase 门禁（cu_act 按 phase 限制动作）

> 创建日期: 2026-08-16 00:35
> 场景: plan 68 实施复盘——三分屏确定性验收是环境搭建 phase 的一环（用户拍板），完成才进下一 phase。cu_act 加 phase 门禁：环境准备只允许搭屏动作。审查报告：`audits/review-2026-08-16-plan68-phase-gate.md`（先审查后复盘）。

## 复盘（做什么 + 结果）

1. **phase 门禁落地**：dispatchSingleAction 开头查 phaseGateForCuAct——phase=环境准备 时 cu_act 只放行搭屏白名单（act/click/hotkey/layout/type），非搭屏（scroll/back）拒绝 `ERR_OPENHANDS_TOOLS_PHASE_GATE` + 三分屏诊断。
2. **复用 pit90 诊断**：拒绝时带 checkThreeScreenReady 诊断（缺哪屏/哪窗几何不符）——大脑知道下一步（打开观测页）而非盲目重搭。
3. **向后兼容**：phase=执行/复盘/无状态 → 全放行；测试 makeServer 默认 phase=执行（既有 cu_act 测试聚焦分发不干扰）。
4. **注入模板 + README 同步**：模板补 phase 门禁语义（硬约束），README cu_act 节补门禁说明。

**实机验证**：重启后 cu_act scroll（环境准备）→ `ERR_OPENHANDS_TOOLS_PHASE_GATE ... 诊断: 三分屏未就位（缺 2 屏）：屏「terminal」未找到...；屏「dashboard」未找到...`——门禁 + 诊断完整生效。

## 报错/卡点 + 根因

1. **cu_act 既有测试失败**（st.calls 断言多 screen_screen_size）：phaseGateForCuAct 调 checkThreeScreenReady 触发三分屏验证（先调 screen_screen_size），污染 mock 调用序列。根因：makeServer 写的 brain-session.json 无 phase 字段 → 容错返回环境准备 → 门禁生效。修复：makeServer 默认写 phase=执行（既有测试聚焦分发非门禁）。
2. **cu_status 初始态测试失败**：依赖"有文件无 phase → 环境准备"——makeServer 改了默认。修复：该测试显式写 phase=环境准备。
3. **模板反引号语法错误**（TS1005）：注入模板是模板字符串，裸反引号终止字面量。修复：转义 `\``。**根因：模板字符串内引用错误码要用转义反引号**（同类坑：中文引号嵌套）。

## 决策记录

- 搭屏白名单 = act/click/hotkey/layout/type（type 含：输入观测页 URL 属搭屏必需；非搭屏输入在执行阶段才允许）
- 门禁只挡 cu_act 不挡 cu_observe（观察无害——搭屏需要感知）
- 无 brain-session.json → 全放行（e2e_spawn 总会写状态文件，生产路径门禁必然生效）

## 坑预防分流

| 坑 | 预防 | 去向 |
|----|------|------|
| phase 门禁测试污染 st.calls | makeServer 默认 phase=执行（门禁单独测） | 🔒 测试基建（brain-link.test.ts） |
| 模板字符串裸反引号语法错 | 模板内引用代码/错误码用转义 `\`` | 📖 案例（本文档）——与"中文引号嵌套"同类 |
| cu_act 不查 phase（门禁形同虚设） | phaseGateForCuAct 硬门禁 + 诊断 | 🔒 代码（本 plan） |

## 验证

- typecheck + brain-link 36 测试全绿 + check --strict 25 项通过
- 实机：scroll 环境准备被拒带诊断（缺 terminal/dashboard 2 屏）
