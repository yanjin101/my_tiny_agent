# Postmortem：plan 35 Bash 门控——曲解源码 6 方向 + 测试方法错误

> 创建日期: 2026-08-12 22:10
> 场景: plan 35（约束 3 Bash 门控）从初版到终局的排查过程复盘——深入 kimi 源码 6 个方向全部误判，差点定版软约束；用户两次关键追问（"审批机制可以注入吗" + "做小实验验证"）破解真因。
> 关联: `project_develop_docs/audits/2026-08-12-bash-gate-three-screen-review.md`（对抗式审查）+ `src/openhands-client/README.md`「ACP 工具门控机制」节 + `src/openhands-client/devlog.md` 坑记录

## 过程时间线

1. **初版**（plan 35）：壳回调门控——approval-gate patch `_OpenHandsACPBridge.request_permission`，Bash reject / 白名单 approve
2. **误判 1**（集成验证）：Bash 照常执行 → 以为"kimi 不产 ask / 审批内部闭环"→ 试 config/session-new/agent 文件/disabledTools/壳拦截 5 个方向全失败
3. **终局定位**（用户追问"审批机制可以注入吗" + "做小实验验证"）：wire.jsonl 铁证发现 kimi **产 ask**（interaction.request approval）→ 手动验证确认 **manual 模式壳回调被调**（CALLED 日志）→ 定位 `_tool_name` 提取 ACP `ToolCallUpdate` 字段 bug（只查 name/tool，实际 title/raw_input）→ 修复后 Bash reject 铁证

## 根因分析（为什么曲解源码）

| 根因 | 说明 |
|------|------|
| **yolo 模式测试** | 测试时 `~/.kimi-code/config.toml` 是 `default_permission_mode = "yolo"`——`yolo-mode-approve` policy 直接 approve，kimi 不发 request_permission（壳回调零调用）。误以为"kimi 审批内部闭环"——实际是 yolo 模式特性，与 manual 完全不同 |
| **patch 字段提取 bug 掩盖真相** | `_tool_name` 只提取 `name`/`tool`，但壳回调收到 ACP SDK `ToolCallUpdate`（字段 title/raw_input/tool_call_id，无 name/tool）→ 提取空 → 判定 pass → 调原方法 auto-approve 放行（Bash 照常执行，看似"门控无效"） |
| **探针不可靠** | 独立 spawn `kimi acp` 的探针 prompt 常 `end_turn` 不触发工具循环——探针场景 kimi 不执行工具，无法验证审批 |
| **未先确认 mode** | 任何审批实验前没查 config 的 `default_permission_mode`——yolo 结果被当通用结论 |

## 教训（预防）

1. **改审批/门控代码前先查 mode**：`~/.kimi-code/config.toml` `default_permission_mode`——manual 才测试审批流（yolo/auto 直接 approve 不产 ask）
2. **patch 提取 ACP 字段用 title/raw_input**：壳回调收到 `ToolCallUpdate`（无 name/tool）——勿用 name/tool 提取
3. **端到端验证加 CALLED 日志**：patch 开头无条件记录调用——区分"回调被调但放行" vs "从未被调"（本次靠它定位真因）
4. **真实链路用 openhands 壳建会话**：探针独立 spawn 不可靠（end_turn 不触发工具）
5. **wire.jsonl 是审批铁证**：`~/.kimi-code/sessions/{wd}/.../agents/main/wire.jsonl`——`interaction.request`（产 ask）/`permission.record_approval_result`（裁决结果）/`permission.set_mode`（mode）是审批链唯一可靠证据
6. **官方文档佐证**：kimi acp 官方文档说 `session/request_permission` 标"是"（工具审批通道）——协议方法存在，实际审批策略受 mode 控制

## 预防分流

- 📖 `src/openhands-client/README.md`「ACP 工具门控机制」节（完整机制 + 验证方法论 + 部署注意）
- 📖 `src/openhands-client/agent.md` 纪律 11 条（ACP 门控测试必须 manual 模式 + ToolCallUpdate 字段）
- 📖 `.agents/agents/openhandsclient-reviewer.md`（manual 模式前提 + ToolCallUpdate 字段已知坑）
- 📖 `src/openhands-client/devlog.md` 坑记录（本次坑）

## 待办

- manual config 落地（`default_permission_mode = "manual"`）——plan 35 验收 3，需用户确认全局影响（主 agent 用 /yolo 覆盖）
