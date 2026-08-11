# Instance Workflow: 30-trace-restructure — trace 模块重构（目录分层 + span 命名对齐 + 原始事件落盘）

> 创建日期: 2026-08-11 20:47
> 场景: 任务级执行依据（develop-workflow Step 0 实例化）——plan ticket 管项目级状态，本文件管任务级执行聚焦（防丢失/防跑偏）。

## 当前阶段

| 阶段 | 状态 |
|------|------|
| Spec | ✅ 已完成（specs/trace.md 更新：目录分层 + span 命名 + 记录端 C，check 通过） |
| Design | ✅ 已完成（designs/trace.md 更新：决策 8-11，check 通过） |
| Plan | ✅ 已完成（plan 30 批准 + 认领 + 标"已完成"） |
| Implement | ✅ 已完成（coder A 记录端 + coder B 消费端 + 主 agent handler 前缀修复/归档/文档同步） |
| Review | ✅ 已完成（agent-105/106 对抗式审查，🔴 无，🟡/💭 全处置） |
| Verify | ✅ 已完成（verify --strict 全绿 + postmortem 成对落盘） |

## 本任务判据/验收要点

1. `.mypi/traces/` 下三个子目录：`conversations/`（壳会话 span 树）、`agent_core/`（引擎实例 span 树）、`events/`（原始事件）
2. TraceRecorder：traceId 前缀 `computer-use-` → `conversation-`，根 span kind `subagent` → `run`（壳会话一次 run()，交互级），落盘 `conversations/`
3. trace hook：run span 名 `run` → `round`（迭代级，对齐术语表），落盘 `agent_core/`
4. brain-dashboard：新增原始事件落盘 `events/{sessionId}.jsonl`（agent-server WS 事件原样 JSONL，不加工）
5. CLI：reader 遍历子目录 + ls 分组展示（conversations/agent_core/events 三类）
6. judge：`--trace` 引用前缀改 `conversation-`
7. 存量 `computer-use-*.jsonl` / `agent_*.jsonl` / `traces-*.html` 归档
8. 术语表已登记（`event`/`conversation`/`agent core`，check 通过）✅
9. 全量 `npm run check` + 测试 + verify --strict 全绿

## 关键决策/上下文（防压缩丢失）

- **拍板（2026-08-11 用户）**：
  - trace 两种机制并存：机制一 = span 树（结构化转录，judge/review 读）；机制二 = 原始事件（审计/重放）
  - brain-dashboard 落盘原始事件（原样，不加工）；不补历史数据，重跑 e2e 再生成；存量归档
  - 目录三分类：`conversations/` + `agent_core/` + `events/`
  - TraceRecorder 根 span `subagent` → `run`；trace hook run span → `round`
  - 术语表先登记：`event`（原始事件，对齐 openhands-sdk EventLog）/ `conversation`（壳会话，openhands-sdk BaseConversation，≠ session）/ `agent core`（本项目 src/agent.ts 引擎，≠ agent runtime = kimi 小脑，禁用 agent_runtime 目录名）
- **语义取证**：
  - openhands-sdk `run()` = 交互级（local_conversation.py:1808 "Runs the conversation until the agent finishes"）；`iteration` = 迭代级（while 循环一圈 = 一次 agent.step()，max_iteration_per_run）
  - openhands-sdk `conversation` = 一个 agent 的完整交互容器（1 agent + workspace + 8 态 + 事件流 + 审批 + 持久化）
  - TraceRecorder 的 `subagent` 根 span 实为"壳会话一次 RUNNING→FINISHED 执行"（trace-recorder.ts:134-140 onState），非真子 agent
  - trace hook 的 run span = turn_start（src/agent.ts `for (round...)` 内 emit）压入 = 迭代级
- **术语表过程纠错**：第一版误把 `session` 填 conversation 禁用词列（session 是已有合法规范词）→ 81 处误报 → 修正为禁用词留空、语义列说明

## 待确认项

- review 复盘聚合器是否本次一并补（原项目 review.ts 未移植，用户说"这个是要的"但未定本次范围）
