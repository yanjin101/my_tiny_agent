# 坑 89: WS 事件流断连无自动重连 + dispatchSingleAction 读本地镜像判状态（第九轮闭环卡死）

> 创建日期: 2026-08-14 23:15
> 场景: plan 53 第九轮端到端复测（Step 13 修复后）——大脑第 1 轮下发 screen_windows_list → hook 注入唤醒 → 第 2 轮下发 screen_perceive 但**小脑没收到**，闭环卡死（大脑 finish 正常等注入，注入永不触发）。实测根因 = WS 事件流断连（第六轮已暴露未修）+ 本地镜像 engine.state 滞后导致状态误判，两坑叠加。

## 坑 A: WS 事件流断连无自动重连——完成信号/状态同步永久丢失

### 现象

- 小脑第 1 步 screen_windows_list completed（22:58:10）到达 brain-link 事件缓冲（seq 1-7），hook 注入大脑成功
- 小脑 run 结束（壳 22:58:13 finished）→ 壳发 state_update finished → **brain-link 没收到**（缓冲停在 seq 7），本地镜像 engine.state 停在 running
- 第六轮已暴露同症状（transport 无自动重连，ws.onclose 只清引用），未修，第九轮复现

### 根因

- `src/openhands-client/transport-openhands.ts:374-382`：`ws.onclose` 只清 `ws`/`wsSessionId` 引用，**不重连**（注释"断线重连预留，真实接入时补"）
- 壳在会话 run 结束时关闭 WS（或中途断）→ brain-link 事件流永久断 → 后续所有壳事件（state_update/tool_call 完成信号）都不再到达 → hook 检测不到完成信号、状态同步丢失
- 修复状态机依赖该事件流（commands.ts:684-708 state_update → 镜像进 engine.state）：WS 断 = 状态同步断

### 修复/预防（分流）

- 🔒 候选：transport `ws.onclose` 加自动重连（延迟 1s + 指数退避，保留 wsSessionId 目标，onopen 重发 auth）——事件流是状态同步/完成信号唯一通道，断连必须自愈（登记 transport-openhands 待办，plan 53 Step 14）
- 📖 端到端复测前置：确认 brain-link 事件缓冲持续增长（cu_get_events 查 seq），发现停更先查 WS 连接（netstat 8000 ESTABLISHED），不盲目重跑

## 坑 B: dispatchSingleAction 用本地镜像 engine.state 判小脑状态——滞后 → running 误判 → 拒绝注入下一步

### 现象

- 大脑第 2 次 cu_act（22:58:22 screen_perceive）**completed 但小脑没执行**（小脑会话无新注入事件）
- 本地镜像 `.mypi/openhands/brain-link-cerebellum/engine.state` 显示 running，壳实时显示 finished（滞后）
- dispatchSingleAction 走 RUNNING 分支（"动作在途，不打断不抢跑"）→ 不注入，只返回快照
- 大脑误以为"已下发第 2 步"（[AWAIT_CEREBELLUM] 结束本轮）→ 实际小脑没收到 → 无完成信号 → 闭环永久卡死

### 根因

- `src/openhands-tools/brain-link.ts:436`：`dispatchSingleAction` 用 `c.status()`（本地镜像 engine.state）判断小脑状态——镜像滞后（坑 A 的 WS 断导致 state_update 收不到 → 镜像不更新）→ RUNNING 误判
- 本地镜像语义 = "壳状态镜像"（D-T-4 状态同步落地），**不是权威**；权威在壳（交接笔记既有经验："e2e_observe 读本地镜像可能滞后——用 curl 查壳实时"）
- 状态误判的后果比事件丢失更严重：**错误地吞掉了大脑的下发动作**（大脑以为下了，实际没下）

### 修复/预防（分流）

- 🔒 候选：`dispatchSingleAction` 状态判断改查**壳实时** execution_status（`GET /api/conversations/{id}`，确定性检查；或复用 sessionOps 新增的壳实时查询）——不再依赖本地镜像判分支（登记 brain-link 待办，plan 53 Step 14）
- 📖 若保留镜像判断：必须在每次 cu_act 前先同步镜像（拉壳实时刷新）再判分支；端到端复测中"cu_act completed 但小脑无动作"= 先查本地镜像 vs 壳实时差异

## 关联环境事实（第九轮复测补记）

- Step 13 修复（AWAIT_CEREBELLUM 纪律 + injectBrain busy 检查）**验证通过**：大脑下发后立即结束本轮（[AWAIT_CEREBELLUM] 标记）、hook 注入不再打断（无 "(No response from ACP server)"）——坑 89 是 Step 13 之外的独立缺陷
- 大脑会话 112f16c8 / 小脑会话 2fedafe8（max_iterations=1，第 1 步完成后 WS 断）
- 壳实时状态查询：`curl -s http://127.0.0.1:8000/api/conversations/{id}` 的 `execution_status` 字段（权威）；本地镜像 `.mypi/openhands/brain-link-cerebellum/engine.state`（可能滞后）
