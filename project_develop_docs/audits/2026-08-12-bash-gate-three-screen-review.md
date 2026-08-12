# 对抗式审查报告：plan 35 Bash 门控 + 三分屏收尾

> 创建日期: 2026-08-12 22:00
> 场景: plan 35（约束 3 Bash 门控 + 三分屏环境准备）收尾对抗式审查——approval-gate `_tool_name` 修复 + manual config 终局方案 + 文档一致性
> 审查方式: 后台 explore 子 agent（agent-129，新实例非 resume）→ 主 agent 逐项处置 → verify 全绿
> 结论: 需修（1 🔴 + 5 🟡 + 3 💭）→ 已全部修复验证全绿

## 背景（本次收尾改动）

plan 35 Bash 门控历经 6 方向曲解源码后终局定位（2026-08-12）：**manual config + approval-gate 壳回调**。关键修复：
- `_tool_name`/`_layout_reject` 支持 ACP `ToolCallUpdate`（title/raw_input 提取，初版只提取 name/tool → 空 → pass → auto-approve 放行）
- 端到端铁证：manual 会话 Bash reject（`Tool "Bash" was not run because the approval request was cancelled.`）

## 审查发现与处置

### 🔴 必须修（1 项，已修复）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🔴-1 | design §4.4.2 | **design 未同步终局**——仍是初版方案（`acp_session_mode=manual`/`ACPAgent.request_permission`/`acpHookPatchCode`/`acp-hook.ts` 全部旧符号，引用已删除文件）；"不依赖改 kimi config"/"主 agent 零影响"与终局矛盾 | ✅ 重写 §4.4.2 为终局方案（manual config + `_OpenHandsACPBridge` + `approvalGatePatchCode` + mode 决定审批流 + ToolCallUpdate 字段），三件套一致 |

### 🟡 建议修（5 项，已同批修复）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🟡-2 | README:107 | 旧结论"门控不可绕过"缺 manual 限定（yolo 模式可绕过） | ✅ 句尾加"（yolo/auto 不产 ask，门控不参与）" |
| 🟡-3 | plan:51 前置条件 | "不依赖改 kimi config"已勾但与终局矛盾 | ✅ 标注"初判被 Step 3 实证修订：manual config 是必要前提" |
| 🟡-4 | plan Step 0 | 初判"无需改 session_mode"被 Step 3 修正但无注记 | ✅ 加"⚠️ Step 3 修正：Step 0 在 yolo 模式实测，误判" |
| 🟡-5 | approval-gate.test.ts | 只断言提取函数"存在"不断言"行为"（防不住提取逻辑 bug——正是本轮修复那类） | ✅ 加行为断言（title 前缀元组/startswith/首词提取/raw_input 命令首词） |
| 🟡-6 | service-manager.ts 注释 | 3 处 `ACPAgent.request_permission`（实际 patch `_OpenHandsACPBridge`——打错类已知坑） | ✅ 统一改 `_OpenHandsACPBridge.request_permission` |

### 💭 小改进（3 项，已同批修复）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 💭-7 | approval-gate.ts/README | title 示例 "Running: echo ..." 提取首词是 echo（不命中 Bash），真实形态 "Running: bash -c ..." | ✅ 示例改真实形态 |
| 💭-8 | approval-gate.test.ts:233 | no-op 断言用旧名 `_apply_acp_hook`（恒真弱断言） | ✅ 改 `_apply_approval_gate` 验证 no-op 真生效 |
| 💭-9 | devlog | 引用"纪律 12 条"（实际 11 条，10/11 合并） | ✅ 改"纪律 11 条" |

## 合规确认（做得对的）

- **术语一致**：approval-gate 统一（acp-hook 仅历史语境 + 括号注现名）；manual/yolo 用词正确；无"对 kimi 无效"错误残留
- **代码与文档一致**：三态门控/DeniedOutcome(cancelled)/SelectedOutcome(selected)/幂等/fail-open/APPROVAL_GATE_ENABLED 与 README 逐项吻合；wrapper 生成与 service README 一致
- **测试实证**：26 项实测全绿；新增 title/raw_input 行为断言
- **plan 状态准确**：验收 3（manual config 落地）、6（verify --strict）未勾，checklist 未全勾——"进行中"合法

## 修复后验证

- `npm run verify`（typecheck + test + check --strict + 解耦/存储断言）全绿——25 项检查 0 错误
- approval-gate 单测 26 项全绿（含新增 title/raw_input 行为断言）
