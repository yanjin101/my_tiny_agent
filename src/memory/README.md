# memory

agent 主键的记忆架构——engram（经历概况）+ wire 流水线记忆（恢复重放）+ workspace（绑定维度）。

## 是什么

每个 agent 拥有独立的记忆存储于 `{cwd}/.mypi/agents/{agentId}/`（当前工作目录，不向上找；2026-08-08 用户拍板）：`engram.md`（记忆痕，run 级注入 system prompt）+ `wire.jsonl`（流水线记忆：全量事件日志，恢复靠 wire 重放）。agent 是主键（目录即 agent），workspace 是 meta 字段（恢复匹配，匹配键 = cwd）。

sqlite 结构化增强层（FTS 搜索/聚合）设计见 `designs/memory/architecture.md` Roadmap「记忆增强」——类似做梦机制定时从 wire 凝合，不做实时双写。

## 目录

```
src/memory/
├── types.ts           ← 核心类型（AgentMeta/AgentState/IAgentStore/IEngramStore）
├── agent-store.ts     ← agents/ 目录管理（扫描/匹配/创建，最近活跃恢复）
├── engram-store.ts    ← engram 记忆痕读写（agents/{id}/engram.md）
├── MemoryStore.ts     ← ⚠️ 已归档（plan 36）（plan 36 死代码处置：旧接口适配零运行时引用——代码移 project_develop_docs/archive/2026-08-12-dead-code/，保留 IMemoryStore 类型于 types.ts）
└── index.ts           ← public API
```

wire 重放（getWindow/getState）在 `src/session.ts`（SessionManager）——流水线记忆的消费端。

## 关键 API

- `AgentStore` — `listAgents()` / `findAgentsByWorkspace(cwd)` / `findResumeTarget(cwd)` / `createAgent()`
- `SessionManager`（src/session.ts）— `log(record)` 写 wire / `getWindow(maxRounds)`（wire 重放最近 N 轮）/ `getState()`（wire 重放最后状态）
- `EngramStore` — `read(agentId)` / `append(agentId, content)` / `buildMemoryBlock(agentId)`

## 设计要点

- **wire 唯一事实源**：恢复（窗口 + 状态）走 wire 全量重放，不依赖任何数据库；wire 缺失 → 空启动
- **恢复目标**：最近活跃 agent（`meta.updatedAt`）优先，`isPrimary`（首个创建）兜底
- **窗口**：滑动窗口 = `maxRounds`（15）条 `user_message` 起始的完整消息链（含工具调用配对），对齐 kimi `turn.prompt`
- **state 进 wire**：`state_update` 工具写 wire 状态记录，恢复重放重建
- **存储可插拔**：`MemoryStorage` 接口（EngramStore），默认本地，数据不出本机

## 详细设计

- 架构：`project_develop_docs/designs/memory/architecture.md`
- 规格：`project_develop_docs/specs/memory.md`
