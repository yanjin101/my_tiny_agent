# Plan: 记忆重构——恢复走 wire 重放 + 删除 sqlite（session-db）

> 创建日期: 2026-08-02 10:00
> 场景: 依据三个样本研究（kimi wire-only 重放 / pi JSONL-only 全量加载 / eve 记忆在框架外）确认：砍 sqlite、恢复完全走 wire 全量重放（滑动窗口 + 摘要 + 初衷），sqlite 记忆增强设计保留 Roadmap「记忆增强」（类似做梦机制）
> 依据: `designs/memory/architecture.md`（记忆分层：wire 流水线 / sqlite 结构化增强 / engram 概况）、`research/2026-08-02-0940-pi-agent-memory.md`

> 状态：已完成（2026-08-02）
> 实现偏差说明：
> - 恢复范式：实现为"读 wire 全量 + 内存扫描定位"（pi 范式），未做 kimi 式逐条重放状态机
> - 窗口边界：`user_message` 起始，最近 maxRounds 条 user_message 及其完整消息链；tool_call/tool_result 按串行顺序配对（call_N）
> - state 持久化：`state_update` 工具写 wire 状态记录；getState 重放取最后一条
> - trace 思维链（原 Step 4）：**删除**——思维链已在 wire（assistant_thinking 记录），trace 不重复记（单一事实源，对齐 pi）

## 设计取舍记录（供执行者理解，design 只写终态）

- **恢复范式**：mypi 走"读 wire 全量进内存 + 扫描定位"（pi 范式），非 kimi 式"逐条重放分发到子系统"——wire 量级 KB~MB，全量加载 + 内存定位窗口足够，不做复杂状态机
- **轮边界** = `user_message` 记录（对齐 kimi `turn.prompt`）：一条用户输入开启一轮，窗口 = 最近 maxRounds 条 user_message 及其完整消息链
- **state 进 wire**（对齐 kimi 状态记录进事件日志）：`state_update` 工具写 wire 状态记录，恢复重放重建——不再有 sqlite state 表
- **trace 双写**：wire（内容，恢复事实源）+ trace（性能 + 结构，可观测消费）——trace 是观察记录，不参与状态恢复
- **思维链留在 wire（对齐 pi）**：mypi wire 已有 `assistant_thinking` 记录（完整思维链）——trace hook **不重复记 thinking**（避免双份，单一事实源）；hook 分析异常时经 traceId = sessionId 关联读 wire 的思维链

## 变更范围

**删除：**
```
src/memory/session-db.ts        — sqlite 数据库（events/state 表 + 窗口查询）
src/memory/session-db.test.ts   — 配套测试
src/memory/index.ts 的 SessionDb 导出
```

**修改：**
```
src/session.ts                    — 新增 wire 重放：getWindow（user_message 起始最近 maxRounds 轮完整链）+ getState（最后 state_update 记录）；复用 loadMessages 消息重建逻辑
src/index.ts                      — 删 SessionDb 实例化 + 5 处 appendEvent 双写；恢复入口改 session.getWindow/getState（wire）
src/tools/builtins/data/state-update.ts  — SessionDb → 写 wire 状态记录（session.log({type:"state_update"})）
```

**文档：**
```
AGENTS.md                  — 删 session-db 引用（若结构树有）
src/memory/README.md       — 更新（wire 重放 + 删 db）
specs/memory.md            — 更新（恢复走 wire 重放、删 sqlite）
designs/memory/architecture.md — 已更新（记忆分层 + MVP + trace 定位）
```

## 分步实施

### Step 1 — session.ts 新增 wire 重放

- `getWindow(maxRounds: number): Promise<Message[]>`：读 wire 全量 → 从后往前找最近 maxRounds 条 `user_message` → 重建这些轮次的完整消息链（user/assistant/reasoning/tool_call/tool_result 配对）——复用/提取 `loadMessages` 的重建逻辑
- `getState(): Promise<AgentState | null>`：读 wire → 最后一条 `type: "state_update"` 记录 → 解析 AgentState（`{currentTask, progress, tempData, updatedAt}`）
- 从 `src/memory/types.ts` 移入 `AgentState` 类型（或 session.ts 引用）
- **验证**：单测——构造 wire（2 轮 + state_update）→ getWindow 返回最近 2 轮完整链、getState 返回最后状态

### Step 2 — 删除 session-db + index.ts 改造

- 删 `src/memory/session-db.ts`、`session-db.test.ts`、`index.ts` 的 SessionDb 导出
- `src/index.ts`：
  - 删 `SessionDb` import + 实例化（86 行）
  - 删 5 处 `sessionDb.appendEvent`（只保留 `session.log`）
  - 恢复入口：`sessionDb.getState(agentId)` → `await session.getState()`；`sessionDb.getWindow(agentId, maxRounds)` → `await session.getWindow(appConfig.maxRounds)`
  - 注意：`session.init()` 在 agent 创建后；getState/getWindow 需要 session 实例就绪后调用
- **验证**：typecheck；index.ts 无 `sessionDb` 残留

### Step 3 — state_update 工具改写 wire

- `applyStateUpdate`：不再用 `SessionDb`，改为 `new SessionManager(process.cwd(), { dir: join(agentsDir, agentId) }).log({ type: "state_update", ... })`
- 读当前状态：`session.getState()`（wire 重放）
- clear → 写空 state_update 记录
- **验证**：单测——applyStateUpdate 写 wire → wire 含 state_update 记录；getState 读回

### Step 4 — 文档收敛 + 全量验证

- AGENTS.md / memory/README / specs/memory.md 同步
- `npm run typecheck` + `npm test` + `npm run check` 全绿
- grep 机检：`src/` 无 `session-db` / `SessionDb` / `appendEvent` / `db.setState` 残留（除已删）

## 验证策略（闭环）

1. 每 Step 末尾独立验证（见各 Step）
2. 最终：typecheck + test + check 14 项全绿
3. grep：`SessionDb` / `session-db` 在 src/ 零残留
4. 手动闭环：启动 mypi → 对话 → 重启 → 恢复窗口/状态正确（wire 重放）

## 风险与注意

- **删除要彻底**：删 session-db 时 grep 全 src/ 找所有引用（`session-db` / `SessionDb` / `appendEvent` / `setState` / `getState` / `getWindow`）——含 src/memory/index.ts 导出、src/tools/builtins/data/state-update.ts、src/index.ts、测试，一处不留
- **SessionManager 位置**：state_update 工具需要定位 agent → 写 wire（复用 AgentStore.findResumeTarget + SessionManager）
- **窗口边界**：user_message 起始，中断轮次（无 agent_end）也要完整还原
- 不引入新依赖（node:fs/node:path 即可）
