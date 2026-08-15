# 审查报告：plan 68 phase 门禁（cu_act 按 phase 限制动作）

> 创建日期: 2026-08-16 00:30
> 场景: plan 68（phase 门禁——三分屏确定性验收是环境搭建 phase 的一环，完成才进下一 phase）实现后审查。单点改动（brain-link.ts dispatchSingleAction + 注入模板 + 测试 + README），轻量审查（主 agent 自查 + 边界验证）。

## 结论：通过（无阻断）

核心机制（phaseGateForCuAct + 白名单 + 诊断复用）正确，边界用例全过，向后兼容保持，测试 36 全绿 + check 25 项通过 + 实机验证生效。

## 审查点核对

| 审查点 | 结果 | 证据 |
|--------|------|------|
| phase 门禁生效 | ✅ dispatchSingleAction 开头查 phaseGateForCuAct——phase=环境准备 只放行搭屏白名单 | brain-link.ts phaseGateForCuAct |
| 搭屏白名单合理性 | ✅ act/click/hotkey/layout/type（搭屏最小集——act 激活/click 点图标/hotkey 贴屏/type 输入观测页 URL/layout 排布）；scroll/back 拒（阅读/后退非搭屏） | allow 列表 |
| 诊断复用 | ✅ 拒绝时带 checkThreeScreenReady 诊断（缺哪屏）——大脑知道下一步 | phaseGateForCuAct 调 checkThreeScreenReady |
| 向后兼容 | ✅ phase=执行/复盘/无状态 → 全放行（行为不变）；测试改 makeServer 默认 phase=执行，既有 cu_act 测试不受门禁干扰 | brain-link.test.ts |
| 错误码 | ✅ ERR_OPENHANDS_TOOLS_PHASE_GATE（新前缀，符合规范） | dispatchSingleAction |
| 注入模板同步 | ✅ computer-use-user-interact 补 phase 门禁语义（转义反引号修复） | 模板 L88-91 |
| 测试 | ✅ 新增 2 专项（环境准备拒 scroll/放行 act+type + 执行全放行）+ 36 全绿 | brain-link.test.ts |
| 实机验证 | ✅ 重启后 scroll → ERR_OPENHANDS_TOOLS_PHASE_GATE + 缺 2 屏诊断 | curl 实测 |

## 观察（不修）

- **白名单含 type**：type 用于输入观测页 URL（搭屏必需），但也可能被误用输路径——靠描述/纪律约束（注入模板已说明"搭屏用 type 输 URL"，非搭屏输入在执行阶段才允许）
- **门禁只挡 cu_act，不挡 cu_observe**：环境准备阶段 cu_observe 全放行（观察无害——大脑搭屏需要感知）——设计如此
- **无 brain-session.json 时全放行**：readBrainSessionFile 容错返回 null → phaseGateForCuAct 返回 null（全放行）——e2e_spawn 总会写状态文件，生产路径门禁必然生效

## 验证

- typecheck 通过 + brain-link 36 测试全绿 + check --strict 25 项通过
- 实机：cu_act scroll（环境准备）→ ERR_OPENHANDS_TOOLS_PHASE_GATE + 三分屏诊断（缺 terminal/dashboard 2 屏）
