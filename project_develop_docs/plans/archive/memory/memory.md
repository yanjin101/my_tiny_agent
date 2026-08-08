# Plan: Memory 模块实施（agent 主键架构 MVP）

> 创建日期: 2026-08-01 20:30
> 场景: 实现 specs/memory.md + designs/memory/architecture.md——agent 主键记忆架构 MVP（session 数据库 + 恢复入口 + engram 初版 + fork agent）

> 状态：已完成（2026-08-01）
> 实现偏差说明：
> - engram 注入位置：计划写 `src/agent.ts`，实际在 `src/index.ts`（启动时拼入 systemPrompt，行为等效——run 级一次，进程内不变）
> - 恢复降级链：计划写"从 wire 重建 events 表"，实际实现为"窗口 → wire 全量回放 → 空启动"（每层降级保留数据可用性，见 Step 8）

> **Plan 期研究点**（实现前需细化，见对应 Step）：
> 1. `state_update` 工具与 eve defineState 的配合（state 表 MVP 写入机制，见 Step 2）——✅ **已实现**（第二步：state-update.ts 工具 + 恢复注入 state，见 2026-08-01 追加）
> 2. 窗口重建完整实现（events 表 → 最近 maxRounds 轮消息序列，单 tool_call 还原，见 Step 3）——✅ 已实现
> 3. 旧数据迁移路径（`.mypi/session_<uuid>/` 保留可读；`~/.mypi/memory/` 旧记忆并入 engram，见 Step 8）——✅ 已实现（migrateLegacyEngram）

## 变更范围

新增：
```
src/memory/
├── agent-store.ts        — agents/ 目录扫描 + meta.json 读写（恢复匹配、最近活跃判定）
├── session-db.ts         — node:sqlite 数据库（events 表 + state 表 + 窗口查询）
└── engram-store.ts       — engram 读写（agents/{id}/engram.md）
built-in-cli/memory/      — agent 管理 CLI（fork / list / switch）
```

修改：
- `src/memory/MemoryStore.ts` — 存储位置迁移：`~/.mypi/memory/{hash}/MEMORY.md` → `~/.mypi/agents/{agentId}/engram.md`（保留 read/append 接口）
- `src/agent.ts` — engram 注入（run 级，system prompt 组装处）+ round 边界 state 持久化
- `src/index.ts` — 恢复入口（启动扫描 agents/ 匹配 workspacePath === cwd → 恢复最近活跃 agent）
- `src/tools/` — memoryAppendTool 适配 engram 存储（写入位置变更）
- `config.toml` — 可选：agentsDir 配置（默认 `~/.mypi/agents/`）

不改动：
- wire.jsonl（`src/session.ts` SessionManager）——保留作事件总线（唯一事实源）
- compaction / trace / TUI 模块
- 现有 AgentEvent 系统

## 分步执行

### Step 1: agent-store.ts（agent 目录扫描 + meta 读写）

- `meta.json` 结构：`{ workspacePath, parentAgentId?, inheritedEngramSource?, updatedAt, isPrimary }`
- 接口：
  - `listAgents(agentsDir)` → 扫描 `~/.mypi/agents/*/` 返回全部 agentId + meta
  - `findAgentByWorkspace(agentsDir, cwd)` → 匹配 `workspacePath === cwd`，按 `updatedAt` 降序返回（最近活跃优先）
  - `readMeta(agentsDir, agentId)` / `writeMeta(agentsDir, agentId, meta)`
  - `createAgent(agentsDir, { workspacePath, parentAgentId? })` → 新建目录 + 初始化 meta（isPrimary = 首个创建，updatedAt = now）
- 测试：临时目录建多个 agent，验证匹配与活跃排序

### Step 2: session-db.ts（node:sqlite 数据库）

- `DatabaseSync`（Node 24 内置，零依赖），文件 `~/.mypi/agents/{agentId}/session.db`（WAL 模式）
- **表设计**（plan 期研究点 3 落定）：

```sql
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,  -- 顺序保证（wire 重放顺序）
  type TEXT NOT NULL,                     -- WireRecord.type（user_message/tool_call/...）
  payload TEXT NOT NULL,                  -- JSON 序列化的记录体
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS state (
  key TEXT PRIMARY KEY,                   -- 单行 state（'agent'）
  value TEXT NOT NULL                     -- AgentState JSON
);
```

- 接口（按 agentId，从路径派生）：
  - `appendEvent(dbPath, record)` → 写 events 表（wire 为主，db 写失败 → 只写 wire 降级，见 Step 6）
  - `getHistory(dbPath)` → 全量 events（供召回/凝合）
  - `getState(dbPath)` / `setState(dbPath, state)` → state 表读写（round 边界调用）
  - `getWindow(dbPath, maxRounds)` → 最近 maxRounds 轮完整消息序列还原
- **窗口还原**（plan 期研究点 2）：从 events 按 seq 逆序取最近 maxRounds 轮的记录（一轮 = 一次 round 的 user/assistant/tool 记录），还原为 `Message[]`（user/assistant/reasoning/tool_call/tool_result 全量），MVP 支持单 tool_call
- 测试：临时目录建 db，验证 events 追加/窗口还原/state 读写

### Step 3: engram-store.ts + MemoryStore 迁移

- `engram-store.ts`：`read(agentsDir, agentId)` / `append(agentsDir, agentId, entry)`——读写 `agents/{id}/engram.md`（`- [YYYY-MM-DD] content` 格式沿用）
- `MemoryStore.ts` 迁移：构造改为接收 agentId（或 agent 目录），`buildMemoryBlock()` 生成 run 级注入块
- `memoryAppendTool` 写入目标改为 `agents/{id}/engram.md`
- 测试：append 后 read 返回完整内容；迁移后旧 `~/.mypi/memory/{hash}/` 数据读入新位置

### Step 4: 恢复入口（index.ts + agent.ts）

- `src/index.ts` main() 启动时：
  1. `findAgentByWorkspace(agentsDir, cwd)` → 找到最近活跃 agent；无则 `createAgent` 新建
  2. 加载该 agent 的 session-db + engram
  3. 组装恢复上下文：engram 注入块 + `getWindow` 最近窗口（替代现状 `loadMessages()` 全量回放）
- `src/agent.ts`：`run()` 开始时把 engram 注入块拼入 system prompt（run 级一次）；恢复窗口作为 existingMessages
- 降级：session.db 打开失败/损坏 → 回退 wire 重放 → 空启动
- 测试：两次运行（同 workspace）恢复同一 agent；窗口/engram 正确注入

### Step 5: fork agent（built-in CLI）

- `built-in-cli/memory/` 新增 CLI（遵守 CLI Harness 标准）：`memory fork`
  - 语义：基于当前 workspace 的 agent 创建子 agent——新 agentId + 复制父 engram 快照（`inheritedEngramSource` 标记）+ 独立可写
  - `meta.parentAgentId` 记录父；子 agent `isPrimary=false`，但 `updatedAt=now`（恢复时最近活跃优先可选中）
- 测试：fork 后 agents/ 有两个目录，子 engram = 父 engram 快照

### Step 6: 事件双写 + 降级（wire 为主）

- agent 循环每轮事件：写 wire（现有 SessionManager.log，保留）+ 写 session-db events（新增）
- **db 写失败 → 降级只写 wire**（catch + 标记 degraded，本次 run 不再尝试写 db）；恢复时 db 损坏 → 从 wire 重建 events 表（replay）
- wire 是唯一事实源：db 可从 wire 重建，wire 不可从 db 重建
- 测试：模拟 db 写失败（只读权限/坏路径）→ agent 循环不受影响，wire 完整

### Step 7: agent 管理 CLI（list / switch）

- `memory list` → 列举 agents/（agentId + workspace + updatedAt + isPrimary + parent）
- `memory switch <agentId>` → 设置恢复目标（写 `meta.updatedAt` 为 now 或显式标记）
- 测试：list 输出格式；switch 后恢复目标变化

### Step 8: 验证与数据迁移

- 迁移：`.mypi/session_<uuid>/` 保留可读（历史回放，不迁移）；`~/.mypi/memory/{hash}/MEMORY.md` 内容并入新 agent 的 engram.md（一次性迁移脚本或手动）
- 闭环验证：`npm test` + `npm run check` + 手动跑一次对话 → 重启 → 确认上下文恢复（engram 注入 + 最近窗口 + state）
- 删除 baseline 过渡条目 `workflow-completeness/MODULE_WRONG_ORDER/plan-before-design/memory`（新 plan 时序正确，违规已修复）

## 验证

- `npm test`（新增 session-db/agent-store/engram-store 测试套件）
- `npm run check`（14 项全绿，含 term-consistency）
- 手动闭环：`npm run dev` → 对话 → 退出 → 重启 → 恢复同一 agent（engram + 窗口可见）

## 遗留（不在 MVP）

- dream 凝合、遗忘机制、记忆召回（FTS）、engram 状态语义、round 级刷新（迭代级）——见 design Roadmap
- `state_update` 工具：MVP 若时间不足可先只建 state 表（setState 接口就绪），工具接入放第二步（plan 期研究点 1）
