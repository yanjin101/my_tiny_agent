# Postmortem / 审查：openhands-client 核心骨架（2026-08-04）

> 创建日期: 2026-08-04 08:30
> 场景: openhands-client MVP 骨架实施后的 code-review 审查结论（5 支柱框架，develop-workflow 强制）。🔴 已修复；🟡/💭 落盘追踪，待真实 Transport 接入时处理。

## 审查范围

- `src/openhands-client/`（types/fact-log/state/phase/state-machine/events/approval/transport/commands/index/README/test）
- `test/run-all.ts` 注册行

## 审查结论

### 🔴 已修复（阻塞项）

| # | 问题 | 修复 |
|---|------|------|
| 1 | `confirm` 审批放行用 `escalation.reason` 冒充 toolCallId——发真实后端是假 ID（破坏 API 契约） | escalation 增加 `toolCallId?` 字段（审批升级记录真实 tool_call_id；文本声明升级无工具调用回落 reason） |
| 2 | `EventBus.emit` 不隔离订阅者异常——一个 handler 抛错打断其他订阅者并中断事件消费（观察侧不能阻断主流程） | emit 内 try/catch 隔离，错误 console.error 不传播 |

### 🟡 待真实 Transport 接入时处理（建议项）

| # | 问题 | 说明 |
|---|------|------|
| 3 | run 的 sessionNew 成功 + sessionPrompt 失败 → 孤儿会话 | **已修复（2026-08-04 用户拍板）**：`run` 只在 IDLE（第一次）执行 sessionNew，prompt 失败时状态里 session_id 尚未保存（update 在 prompt 之后）→ try/catch 中 `sessionCancel` 清理孤儿（new 很快，不留脏）。**resume 路径不动**——session_id 已保存的既有会话失败时不清理（现场保留可重试，避免复杂同步状态处理）。测试：`命令流：run 的 sessionPrompt 失败 → 清理孤儿会话` |
| 4 | `void transport.approvePermission(...)` fire-and-forget 吞错 | **关闭（2026-08-04 用户拍板）**：computer-use 场景无细粒度逐次确认——白名单 = workflow 人类评审的**粗粒度授权**（评审时已知小脑会调哪些工具），且工具基本只读（感知/滚动/点击）。approvePermission 失败路径几乎不存在，吞错无影响。**若未来接入危险写操作工具或他生态**再评估细粒度审批 |

### 💭 小改进（可选）

| # | 问题 |
|---|------|
| 5 | `FactLog` 构造时全量 `readAll()` 取 lastSeq——日志大时可只读尾行 | **关闭（2026-08-04 用户拍板）**：真实业务场景（OCR/yolo）log 累计 1-2 秒/条，且无长程端到端任务，文件不会积累到影响冷启动的量级——优化不值得做 |
| 6 | 测试未覆盖 `InMemoryTransport.sessionList` / `preloadedSessions` 分支 | **已修复（2026-08-04）**：补 2 测试（预置会话枚举 + run 新增会话；无预置返回空）。`sessionList` = resume 探测能力（查磁盘会话），零覆盖会导致续跑流程改坏无感知 |
| 7 | `isExecutionStatus` 用数组 includes，可换 Set | **跳过（2026-08-04 用户拍板）**：无独立场景，纯风格偏好（8 元素遍历 vs Set，性能无差别），不值得动代码 |

## 修复验证

- `npx tsx test/run-all.ts`：openhands-client 21 passed 0 failed
- `npm run check`：18 项 0 错误（模块配套 spec/design 已补齐）

## 后续

- 🟡3 已修复（run prompt 失败清孤儿，resume 不动）；🟡4 已关闭（粗粒度 workflow 授权场景）；💭5 已关闭（log 增速慢 + 非长程任务）；💭6 已修复（sessionList 测试）；💭7 已跳过（风格偏好无场景）
- **OpenHandsTransport 已实现（2026-08-04）**：`transport-openhands.ts`（agent-server REST/WS client）+ 12 单测全过——见 `audits/2026-08-04-openhands-transport-review.md`
- 真实 agent-server 集成推迟到生产阶段（design §3.5.5 L4 + §11 问题 11）：阻塞 = litellm 无 Windows wheel
