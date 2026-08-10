# 坑 67：check 假绿 + 审查建议盲信（验证闭环盲区）

> 创建日期: 2026-08-10 02:55
> 场景: plan 19（AgentThoughtChunk 透传验证 + 消费层投影）闭环——验收"npm run check 全绿"与对抗式审查建议落地

## 模块

- check 引擎（built-in-cli/check runner：默认不 --strict，error 时 exit 恒 0）
- 对抗式审查落地流程（主 agent 处置审查建议）

## 输入

- plan 19 验收 4："全量 `npm run test` + `npm run check` 全绿"
- 文档审查 agent 断言："`turn-step.ts` 反引号包裹即命中 term-consistency 内置豁免 1"
- 主 agent 照该建议改：`` `turn-step.ts` ``（反引号包裹文件名）

## 输出问题

- **check 假绿**：`npm run check` 实报 3 error（plan 19 日期格式 + 禁用词 turn ×2）但 **exit code 恒 0**——按"退出码判绿"被误导，肉眼核对输出才知道有 error（"勾了验收但 check 实际红"的高危走过场后门）
- **审查建议落地后仍报错**：按"反引号即豁免"改完 `turn-step.ts` 重跑 check，turn 禁用词仍报 error——豁免条件实际是"引号/反引号**直接包裹词本身**"（`turn-step` 后接 `-`，prev 是反引号但 next 是 `-` → 不豁免），审查 agent 断言不准确

## 根因

- runner.ts 只在 `options.strict` 时 `process.exit(1)`，check.js 默认不传 `--strict`——"全绿"不可机械拦截，靠调用方自觉核对
- 审查建议**照单全收未自证**：豁免条件是 checker 源码 `term-consistency.ts:190-197`（quoted = prev 反引号 && next 反引号），审查 agent 没细看、主 agent 也没重跑 check 验证

## 修复

- plan 19 验收 4 改 `npm run check -- --strict`（error 时 exit 1，可机械拦截）——闭环实测 strict check exit 0
- `turn-step.ts` 改用完整源码路径 `` `packages/agent-core/src/loop/turn-step.ts` ``（`/` 前缀触发内置豁免 2 pathRef），重跑 strict check 确认 0 error
- postmortem 登记"审查建议落地必重跑 check 自证"纪律

## 预防

- 🔒 check `--strict` 用于闭环验证（plan 19 验收已固化；**待办**：check skill / develop-workflow 文档补"闭环验证用 --strict"提示——不能只靠单个 plan 记住）
- 📖 对抗式审查建议落地 = 改完必重跑 check/test 自证（本次教训：审查 agent 也是 agent，断言可能有误；处置闭环以**工具实测结果**为准，不是以审查文字为准）
- 📖 引用外部/代码路径含禁用词时，用完整路径（`/` 前缀触发 pathRef 豁免）而非反引号包裹裸文件名（反引号豁免仅对词本身生效）
