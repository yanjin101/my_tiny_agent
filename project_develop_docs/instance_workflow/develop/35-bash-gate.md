# Instance Workflow: 35-bash-gate — Bash 门控（manual config + approval-gate 壳回调）+ 决策点审计记录

> 创建日期: 2026-08-12 22:30
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）+ **决策点审计记录**（用户要求：每次做结论落盘，供针对性审计决策点——尤其修 bug 时的方向判断）。
> 关联 plan: `project_develop_docs/plans/35-bash-gate-and-three-screen.md`
> 关联: `src/openhands-client/README.md`「ACP 工具门控机制」节 + `project_develop_docs/audits/2026-08-12-bash-gate-three-screen-review.md` + `-postmortem.md`

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | ✅ 已完成（约束 3 落地登记终局：manual config + approval-gate 壳回调） |
| Design | ✅ 已完成（§4.4.2 终局化） |
| Plan | ✅ 已完成（验收 6 项：1/2/4/5/6 勾 + 3 manual 落地勾） |
| Implement | ✅ 已完成（approval-gate `_tool_name`/`_layout_reject` 修复 + 测试 26 全绿） |
| Review | ✅ 已完成（对抗式审查 agent-129：1🔴 + 5🟡 + 3💭 全部处置） |
| Verify | ✅ 已完成（npm run verify 全绿 + check 25 项 0 错误 + audits 成对落盘） |

## 本任务判据/验收要点（plan 35 聚焦版）

1. Bash 门控生效：manual config + approval-gate 壳回调 → Bash reject（端到端铁证 `Tool "Bash" was not run because the approval request was cancelled.`）
2. `_tool_name`/`_layout_reject` 支持 ACP `ToolCallUpdate`（title/raw_input 提取）
3. manual config 落地（`default_permission_mode = "manual"`，用户拍板直接落地）
4. env.md + SessionStart hook + e2e-mcp 三分屏段（已完成）
5. `npm run verify --strict` 全绿

---

## 📋 决策点审计记录（用户要求：结论落盘，供针对性审计）

> **背景**：plan 35 Bash 门控排查中，我深入 kimi 源码 6 个方向全部误判"kimi 不产 ask / 审批内部闭环"，差点定版软约束。**用户两次关键追问**（"审批机制可以注入吗" + "做小实验验证"）破解真因。本表记录每个决策点：**结论 + 依据 + 环境前提 + 偏离标记**——用户对照审计"哪步偏离了"。

| # | 决策点（结论） | 依据 | 环境前提 | 偏离标记 |
|---|--------------|------|---------|---------|
| D1 | "kimi 不产 ask，壳回调门控对 kimi 无效" | 集成验证：Bash 执行成功，壳日志零 reject | **config 是 yolo 模式**（`default_permission_mode = "yolo"`） | 🔴 **偏离①**：没先确认测试环境 mode——yolo 的 `yolo-mode-approve` 直接 approve 不发 request_permission，结果被当通用结论 |
| D2 | "policy 链应 fallback-ask 产 ask，与实测矛盾 → 怀疑源码" | 源码：manual → fallback-ask 兜底 | 同上（yolo） | 🔴 **偏离②**：源码说 manual 产 ask，实测 yolo 不产——矛盾没触发"检查环境"而是"怀疑源码" |
| D3 | "config manual 不生效 / session-new 无入口 / agent 文件不激活 / disabledTools 不可行"（6 方向全失败） | 各方向独立验证 | 全部在 yolo 环境验证 | 🔴 **偏离③**：每个方向都在错误前提（yolo）下验证——全错的前提，全失败 |
| D4 | "kimi 审批内部闭环，壳无法物理拦截——定版软约束" | 6 方向全失败 + wire 显示 kimi 内部 approved | yolo 环境 | 🔴 **偏离④**：把"yolo 环境下的失败"当成"机制不存在"的终局结论（差点） |
| D5 | （用户追问后）"kimi 产 ask——wire 显示 interaction.request approval" | 小实验：wire.jsonl 铁证 + **manual 模式**验证 | 改 config 为 manual | ✅ **转折**：用户坚持机制存在 → 小实验发现真相 |
| D6 | "壳回调被调但 `_tool_name` 提取空（ACP ToolCallUpdate 无 name/tool）" | CALLED 日志：回调被调，tool 名空 → 判定 pass → auto-approve 放行 | manual 模式 | 🔴 **偏离⑤**：patch 字段 bug 掩盖真相——提取空 → pass，看起来像"门控无效" |
| D7 | "修复 `_tool_name` 后 Bash 被 reject——门控生效" | 端到端铁证：`Tool "Bash" was not run because the approval request was cancelled.` | manual 模式 | ✅ **终局**：机制成立 |
| D8 | （用户追问"per-run config 注入覆盖"后）"sessionMode='default' 会话级注入——主 agent 不受影响" | 源码：`config.set(domain, patch, ConfigTarget.Memory)`（configService.ts:430）+ ACP `set_config_option` mode 分支（server.ts:458）+ openhands `acp_session_mode` → `set_session_mode`（acp_agent.py:2919）；端到端铁证：**yolo config + sessionMode=default → Bash reject** | yolo 模式（config 无关） | ✅ **更优终局**：替代全局 manual config，主 agent 保持 yolo |

### 偏离模式总结（根本原因）

**"实测失败" 被当成 "机制不存在"**——而不是"测试环境/方法有问题"。具体 3 个子模式：
1. **环境前提未验证**（D1/D3）：`default_permission_mode` 决定审批流——yolo/auto 直接 approve 不发 request_permission，实验必须在 manual 模式
2. **字段提取 bug 掩盖真相**（D6）：ACP `ToolCallUpdate` 无 name/tool（用 title/raw_input）——提取空 → pass → auto-approve 放行，看起来像"机制无效"
3. **探针不可靠**（D2 前）：独立 spawn `kimi acp` 探针常 end_turn 不触发工具循环——真实链路必须用 openhands 壳建会话

### 用户直觉（正确）vs 我的偏离

- **用户直觉**："openhands-sdk 对 acp 的支持度和 kimi code 的 acp 支持度，必定支持工具门控的注入配置"——✅ **成立**（manual config + approval-gate 最终证明）
- **我的偏离**：把"测试失败"当"机制不存在"，没先验证环境前提——**该向"机制存在"方向求证（源码/小实验），而非向"机制不存在"方向定版**

---

## 关键决策/上下文（防压缩丢失）

- **终局方案**：**per-run 会话级注入**——openhands 建大脑/小脑会话传 `sessionMode: "default"`（ACP modeId → `acpModeToToggles('default').permission = manual`）→ kimi 会话走审批流 + approval-gate 壳回调（`_OpenHandsACPBridge.request_permission` monkey-patch：Bash reject / screen_* approve / 其他放行）。**主 agent 独立会话不传保持 yolo，无需改全局 config**（2026-08-12 端到端铁证：yolo config + sessionMode=default → Bash reject）
- **mode 决定审批流**：manual 产 ask（壳回调被调）/ yolo/auto 直接 approve（`yolo-mode-approve`/`auto-mode-approve` policy 在 fallback-ask 之前）——**测试必须 manual 模式**
- **ACP ToolCallUpdate 字段**：title（"Running: bash -c ..."）/ raw_input / tool_call_id——**无 name/tool**，patch 提取用 title/raw_input
- **Bash 在 kimi 进程内执行**：openhands 壳 `create_terminal` NotImplementedError（未声明 terminal 能力）——壳只能事后收事件，唯一拦截点 = request_permission 回调
- **wire.jsonl 是审批铁证**：`~/.kimi-code/sessions/{wd}/.../agents/main/wire.jsonl`——`interaction.request`（产 ask）/`permission.record_approval_result`（裁决）/`permission.set_mode`（mode）
- **官方文档**：kimi acp `session/request_permission` 标"是"（工具审批通道）；终端 reverse-RPC 标"否"（shell 本地执行）
- **落地代价**：全局 manual 影响主 agent 日常会话（工具产 ask）——用户拍板"运行时用 /yolo 或会话级修改"（2026-08-12）

## 待确认项

- 无（manual config 已落地，plan 35 收尾提交）
