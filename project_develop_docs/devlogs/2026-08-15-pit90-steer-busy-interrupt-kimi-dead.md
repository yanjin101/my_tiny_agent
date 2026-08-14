# 坑 90: steer 打断式纠偏在 kimi ACP 上不可用——busy 注入打断 = kimi 死（双实证）

> 创建日期: 2026-08-15 00:15
> 场景: plan 53 第十一轮复测（小脑确定性执行新架构首次跑通）——用户要求 steer 大脑"操作面放右边"（busy 时注入，steer 语义 = 打断式运行时纠偏），大脑被 supersede 打断 → kimi 不响应 → "(No response from ACP server)" + 0 token；随后 hook 注入（小脑第 2 步完成）也无法唤醒，大脑会话报废。

## 现象

- 大脑本轮 >10 分钟不结束（start 阶段连续下发 5-6 个 cu_act，未遵守 AWAIT 纪律"下发后立即结束本轮"）
- 用户要求 steer（busy 打断式纠偏）→ `steer_start` 注入（sendMessage run=true）→ 壳 supersede → interrupt → kimi 被 cancel → **0 token 空完成 "(No response from ACP server)"**
- 死亡后：hook 注入"小脑第 2 步完成"（00:08:33）同时刻到达 → 大脑已死无法响应 → 再次 "(No response from ACP server)"——**会话报废，后续任何注入无法唤醒**

## 根因

1. **busy 打断 kimi = 必死**（双实证：第八轮 hook 撞 busy / 本轮 steer 撞 busy——同机制：壳 supersede→interrupt→ACP session cancel→kimi 不恢复）。方案 C"运行中注入 = supersede 打断（实时 steer）"的假设**不成立**——kimi ACP 打断后不恢复
2. **大脑本轮不结束**：start 阶段连续多动作（cu_act + Read 交替）不遵守 AWAIT 纪律 → 注入窗口必然撞 busy
3. **steer 无 busy 保护**：hook 的 injectBrain 有 Step 13 busy 检查（延迟/跳过），但 steer_start（openhands-mcp 命令面）直接 sendMessage run=true，无保护——busy 时注入即死

## 修复/预防（分流）

- 🔒 候选：**steer_start 加 busy 保护**（与 hook Step 13 一致）——注入前查目标会话 execution_status，RUNNING（busy）→ 等待 IDLE 窗口再注入（排队式，不打断）；steer 语义从"打断式"改"排队式"（plan 53 Step 16 候选）
- 📖 **大脑严格 AWAIT**：每个 cu_act 下发后立即结束本轮（start 阶段同样适用）——GOAL_INSTRUCTION_TEMPLATE 的 AWAIT 纪律强化（大脑 deepseek-v4-flash 未严格执行，需更强措辞/重复强调）
- 📖 主 agent 介入纪律：steer 大脑前必须确认大脑非 busy（查壳实时 execution_status）；busy 时不注入（等 IDLE），防止重演"steer 打断 = 会话报废"

## 关联环境事实

- 大脑会话 907d9aa3（第十一轮）已报废（finished + 0 token）——复测需重建
- 小脑确定性执行新架构（Step 15）本身已验证成功（cu_act 直调 screen-tools 全部 ok，无小脑 LLM）——本次死亡是 steer 打断所致，非新架构缺陷
