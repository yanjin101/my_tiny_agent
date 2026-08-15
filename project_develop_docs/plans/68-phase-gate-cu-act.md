# Plan: phase 门禁——cu_act 按 phase 限制动作（环境准备只允许搭屏动作）

> 创建日期: 2026-08-16 00:10
> 场景: e2e 第 3 轮实测发现——三分屏确定性验收已存在（plan 66 决策 6 + pit90 诊断），但 **cu_act 不查 phase**：大脑在 phase=环境准备（三分屏未就位）时仍可执行任意动作（打开文件/乱点/重搭布局），验收门禁形同虚设。用户拍板：**三分屏确定性验收是环境搭建 phase 的一环，只有完成才进下一个 phase**——需把 phase 做成 cu_act 的硬门禁。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/modules/brain-tool-minimal.md`（决策 3/6——phase 由确定性工程维护 + 惰性验证）
> 关联 research: `project_develop_docs/research/2026-08-15-1640-dsh-anchored-standard.md`（深度逆向二+三：phase 门控"可见面"——工具可见性 + 注入内容按 phase）
> Blocked by: 无——可立即开工（用户拍板 phase 门禁方向）

## 变更范围

- 修改：`src/openhands-tools/brain-link.ts`（dispatchSingleAction 加 phase 门禁——环境准备阶段只允许搭屏相关 command；cu_status 诊断已有）
- 修改：`src/openhands-tools/brain-link.test.ts`（phase 门禁测试：环境准备时非搭屏 command 被拒 + 搭屏 command 放行 + 执行阶段全放行）
- 修改：`src/openhands-tools/computer-use-user-interact.ts`（注入模板明确 phase 门禁语义——环境准备只搭屏）
- 修改：`src/openhands-tools/README.md`（cu_act phase 门禁说明）
- 不改动：screen-tools/screen-mcp 引擎、e2e-mcp（e2e_result 已修）、brain-save-mcp

## 验收标准（必填，可验证）

- [x] phase=环境准备 时：cu_act 搭屏 command（act/click/hotkey/layout/type）放行，非搭屏 command（scroll/back）被拒（返回 `ERR_OPENHANDS_TOOLS_PHASE_GATE` + 三分屏诊断）
- [x] phase=执行 时：cu_act 全部 command 放行（行为不变）
- [x] 无 brain-session.json / phase 缺省 → 视为环境准备（门禁生效——readBrainSessionFile 容错返回环境准备）
- [x] 大脑搭屏完成（三分屏验收通过）→ phase 自动转执行 → 非搭屏动作可执行（实机验证：scroll 环境准备被拒带诊断）
- [x] npm test 全绿（brain-link 36）+ npm run check --strict 全绿（25 项）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（brain-tool-minimal.md 补 phase 门禁决策）
- [x] 对抗式审查已执行（审查报告落盘 `audits/review-2026-08-16-plan68-phase-gate.md`，结论通过）
- [x] postmortem 已落盘 audits/（`audits/postmortem-2026-08-16-plan68-phase-gate.md`——先审查后复盘）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-tools README cu_act phase 门禁）
- [x] AGENTS.md 结构树 + 移植节奏同步（无新增条目——cu_act 门禁属既有工具增强）

## 前置条件

- [x] 用户拍板：三分屏确定性验收 = 环境搭建 phase 的一环，完成才进下一 phase
- [x] pit90 诊断已实现（验收失败给"缺哪屏"）

## 分步执行

### Step 1: dispatchSingleAction 加 phase 门禁

- 文件：`src/openhands-tools/brain-link.ts`
- 改动：
  - dispatchSingleAction 开头读 brain-session.json phase（复用 readBrainSessionFile）
  - phase=环境准备 时：定义**搭屏白名单 command**（act/click/hotkey/layout/list/perceive——搭屏需要的最小集；含 win,right 贴屏、Ctrl+O 打开观测页 URL 输入等），非白名单 command → 返回 `[error: ERR_OPENHANDS_TOOLS_PHASE_GATE ... 环境准备阶段只允许搭屏动作（command 白名单: ...），三分屏就位后 phase 自动转执行]`
  - phase=执行/复盘 或 无状态文件 → 全放行（行为不变）
- 验证：单测——环境准备 mock（brain-session.json phase=环境准备）+ cu_act type → 拒绝；cu_act layout → 放行
- 回滚方式：git revert 本步 commit

### Step 2: 注入模板明确 phase 门禁

- 文件：`src/openhands-tools/computer-use-user-interact.ts`
- 改动：COMPUTER_USE_USER_INTERACT_TEMPLATE 补 phase 门禁语义——"phase=环境准备 时 cu_act 只允许搭屏动作（act/click/hotkey/layout/list/perceive），非搭屏动作会被拒绝；三分屏就位（cu_status ready=true）后 phase 自动转执行，此时才允许打开文件/阅读"
- 验证：grep 模板含 phase 门禁说明
- 回滚方式：git revert 本步 commit

### Step 3: 测试 + README + 全量验证

- 文件：`src/openhands-tools/brain-link.test.ts` + `src/openhands-tools/README.md`
- 改动：phase 门禁测试（环境准备拒非搭屏/放行搭屏/执行全放行）；README cu_act 节补 phase 门禁
- 验证：`npm test` + `npm run check -- --strict` + `npm run verify` 全绿
- 回滚方式：git revert 本步 commit
