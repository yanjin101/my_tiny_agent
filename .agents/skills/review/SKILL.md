---
name: review
description: 复盘沉淀方法论（闭环复盘三写点）——大脑（被管 agent）完成 goal 闭环后，把过程经验固化为 workflow 修订 / 坑记录 / 审计三写点，经 cu_save_* 命令写入 goal_memory。当大脑闭环完成要做复盘沉淀、或主 agent/子 agent 指导大脑复盘时使用。
type: prompt
whenToUse: 大脑（被管 agent）完成 goal 闭环（结论已出 / errHits 验收通过 / 用户叫停收尾）后做复盘沉淀；或主 agent / 子 agent 指导大脑复盘时加载。与 retrospective（主 agent 开发阶段复盘）互补——本 skill 管"闭环经验写入 goal_memory 三写点"，retrospective 管"主 agent 开发流程复盘（postmortem 到 audits/）"。
---

# 复盘沉淀方法论（闭环三写点）

> 创建日期: 2026-08-13
> 场景: plan 40 收尾——cu_review（brain-link 通用 path 写入口）移除，复盘能力提升为方法论 skill；执行层 = cu_save_* 独立 stdio MCP（命令内写死路径，零逃逸面）。

## 复盘时机（何时做）

大脑完成 goal 闭环后进入复盘沉淀——把"这轮 goal 学到了什么"固化成文件，供下一轮复用：

| 触发点 | 前置条件 | 产出 |
|--------|---------|------|
| goal 闭环完成 | 结论已出（final_response）+ errHits 验收通过 | 三写点（有则写，无则说明） |
| 用户叫停收尾 | stop_goal 命令链完成（大脑停小脑 → 复盘 → finish） | 三写点 + 收尾说明 |

## 复盘流程（读上下文 → 提炼 → 写三写点）

### 1. 读上下文（证据，不凭记忆）

- 本回合事件流（工具调用 / 阶段汇报 / 决策过程——cu_get_events / e2e_events 视角）
- 当前 goalKey 下已有的 workflow-*.md / pitfalls.md（增量原则，不重复记）

### 2. 提炼三写点（对应 cu_save_* 三命令）

| 写点 | 内容（教写什么） | 执行命令（写到哪里） | 写死目标路径 | 写语义 |
|------|-----------------|---------------------|-------------|--------|
| workflow 修订 | 闭环中 workflow 哪些阶段失效/可优化（指令不清晰、步骤缺失、验收标准不准）——迭代出 vN+1 | `cu_save_workflow` | `.mypi/goal_memory/{goalKey}/workflow-{v}.md`（v 命令内扫描递增） | 覆盖新版本（旧版保留） |
| 坑记录 | 踩了什么坑 + 预防（下次怎么避免） | `cu_save_pitfall` | `.mypi/goal_memory/{goalKey}/pitfalls.md` | 追加累积 |
| 审计 | 整体复盘结论（目标达成度 / 过程偏差 / 下一步） | `cu_save_audit` | `.mypi/goal_memory/audits/postmortem-{日期}-{goalKey}.md` | 覆盖写 |

### 3. 写（唯一文件写通道 = cu_save_*）

- 只调三个 `cu_save_*` 命令，参数 = `content` + `goalKey`（goalKey 是路由 key，**非路径**）
- **不调 Bash 写文件**——Bash 被 approval-gate 全拒（大脑文件写唯一通道 = cu_save_*，plan 40）
- 无内容可写的写点不写占位（如无坑可记 → 不调 cu_save_pitfall，可写进审计说明）

## 纪律（热路径 ≤10 条）

1. 复盘基于证据（事件流/阶段汇报），不凭记忆编造过程
2. 三写点各管一事：workflow 修订管"执行契约"、坑记录管"教训+预防"、审计管"整体结论"——不混写
3. 增量原则：pitfalls 追加不覆盖；workflow 递增版本不覆盖旧版
4. goalKey 非路径——只作路由，不传路径（命令内拼接固定结构）
5. 复盘产物是给"下一轮自己 / 主 agent"读的——写得具体可执行，不写空话
6. 命令内写死路径 = 命令集白名单（wrap-before-exposing）——不在工具面外找 path 参数

## 与相关机制关系

| 机制 | 作用 | 关系 |
|------|------|------|
| `cu_save_*`（brain-save-mcp，独立 stdio MCP） | 执行（固定命令，命令内写死路径，随大脑会话 spawn） | 本 skill 是知识（教"复盘要写什么"），cu_save_* 是执行（"写到哪里"）——分层 |
| retrospective skill | 主 agent 开发阶段复盘（postmortem → audits/） | 互补：本 skill 管大脑闭环经验沉淀到 goal_memory；retrospective 管主 agent 开发流程复盘 |
| cu_get_events / e2e_events | 复盘证据源（事件流） | 复盘第一步读上下文用 |
