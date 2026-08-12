# 坑 81: 曲解 kimi ACP 审批源码——yolo 模式实验误导 + patch 字段 bug 掩盖真相

> 创建日期: 2026-08-12 22:40
> 场景: plan 35 Bash 门控——深入 kimi 源码 6 个方向全部误判"kimi 不产 ask / 审批内部闭环"，差点定版软约束。用户两次关键追问（"审批机制可以注入吗" + "做小实验验证"）破解真因。

## 现象

- approval-gate（壳 `_OpenHandsACPBridge.request_permission` monkey-patch）对 Bash 拦截失败——Bash 照常执行
- 深入 kimi 源码 6 个方向（config/session-new/agent 文件/disabledTools/壳拦截/回调门控）全部验证"无效"
- 一度下结论"kimi 审批内部闭环，壳无法物理拦截"→ 差点定版软约束

## 根因（3 个子问题叠加）

1. **yolo 模式实验误导**：测试时 `~/.kimi-code/config.toml` 是 `default_permission_mode = "yolo"`——`yolo-mode-approve` policy（fallback-ask 之前）直接 approve，kimi **不发 request_permission**（壳回调零调用）。误以为"kimi 内部 auto-approve 闭环"——实际是 yolo 模式特性，**manual 模式 kimi 产 ask + 发 request_permission + 壳回调被调**（CALLED 日志实证）
2. **patch 字段提取 bug 掩盖真相**：`_tool_name`/`_layout_reject` 只提取 `name`/`tool`，但壳回调收到 ACP SDK `ToolCallUpdate`（字段 `title`/`raw_input`/`tool_call_id`，**无 name/tool**）→ 提取空 → 判定 pass → 调原方法 auto-approve 放行（Bash 照常执行，看起来像"机制无效"）
3. **探针不可靠**：独立 spawn `kimi acp` 的探针 prompt 常 `end_turn` 不触发工具循环——探针场景 kimi 不执行工具，无法验证审批

## 修复

- `_tool_name` 支持 title（"Running: bash -c ..." 前缀首词）/ raw_input（command 首词）提取；`_layout_reject` 组合 title+name+raw 判定
- 端到端铁证：manual 模式 Bash reject（`Tool "Bash" was not run because the approval request was cancelled.`）

## 预防（分流）

- 📖 **bug-fix-workflow Step 2 前提检查**：定位根因前先确认测试环境/配置前提（行为受 mode/开关控制时——审批门控受 kimi `default_permission_mode` 控制，manual 才产 ask）
- 📖 **bug-fix-workflow "实测失败 ≠ 机制不存在"判定**：否定机制必须源码级证据（grep/官方文档），先向"机制存在"方向求证（源码/小实验），不凭实测失败定版
- 📖 **bug-fix-workflow Step 2.5 结论落盘实例文件**：每次做结论落盘实例 workflow「决策点审计记录」节（结论 + 依据 + 环境前提 + 偏离标记），供用户针对性审计
- 📖 `src/openhands-client/README.md`「ACP 工具门控机制」节（完整机制 + 验证方法论）
- 📖 `src/openhands-client/agent.md` 纪律 11 条（ACP 门控测试必须 manual 模式 + ToolCallUpdate 字段）
- 📖 `.agents/agents/openhandsclient-reviewer.md`（manual 模式前提 + ToolCallUpdate 已知坑）

## 关键教训

**"实测失败" 不能被当成 "机制不存在"**——先排查测试环境/方法/字段提取是否掩盖真相，再考虑"机制不支持"。用户直觉"机制必存在"往往是正确的，先向"机制存在"方向求证。
