# Memory 模块规格

> 创建日期: 2026-07-31 11:50
> 场景: 补配套 spec（入口文档，架构详述见 designs/memory/architecture.md）
> 更新: 2026-08-01（agent 主键架构重写，承接旧 MemoryStore 设计）
> 更新: 2026-08-02（恢复走 wire 全量重放，删除 sqlite session-db；sqlite 结构化增强层保留 Roadmap「记忆增强」）

## 业务场景

Agent 会话结束后信息丢失，跨会话无记忆。memory 模块建立 **agent 主键的记忆架构**：每个 agent 拥有独立的 engram（经历概况）与 wire 流水线记忆（全量事件日志），跨启动恢复身份、状态与最近上下文，实现跨会话连续性。

## 核心定义（本体论）

| 概念 | 语义 | 存储 |
|------|------|------|
| **agent** | 生命（身份），**主键**——目录即 agent | `~/.mypi/agents/{agentId}/` |
| **workspace** | 环境——工作目录 + skill/hook/cli 动态资产 | `meta.json#workspacePath` |
| **session** | 工作记忆（流水线）——全量历史 + 状态 + 最近窗口，恢复靠 **wire 重放** | `wire.jsonl` |
| **engram** | 经历概况——阶段重要记忆凝合后的记忆痕，run 级注入 system prompt | `engram.md` |

- **记忆 4 层架构**：app / workspace / session / agent（user 是特殊 workspace，app 层暂不实现）
- **绑定关系**：每个 agent 绑定一个 workspace 与一个 session；fork 允许同一 workspace 衍生多个 agent，恢复默认最近活跃（`meta.updatedAt`），`meta.isPrimary` 兜底
- **粒度术语**（中英对照，术语表见 `project_develop_docs/specs/project/terminology.md`）：交互级 `run()` / 迭代级 `round` / 事件级 `record` / 会话级 `session`

## 存储模型

```
~/.mypi/agents/{agentId}/
├── meta.json        ← { workspacePath, parentAgentId?, inheritedEngramSource?, updatedAt, isPrimary }
├── engram.md        ← engram 记忆痕（独立实体，MVP 为手动写入条目）
└── wire.jsonl       ← 流水线记忆（全量事件日志，唯一事实源，恢复靠重放）
```

- **wire 唯一事实源**：恢复（getState/getWindow）走 wire 全量重放——对齐 kimi code"记录永远完整（低抽象层），状态永远可重建（重放），AI 只看到高抽象层"；wire 缺失 → 空启动
- **sqlite 结构化增强层（Roadmap）**：FTS 搜索/聚合类似做梦机制定时从 wire 凝合，不做实时双写（删除 session-db，设计保留）
- **存储可插拔**（隐私安全）：定义 `MemoryStorage` 接口（EngramStore），默认本地实现，数据不出本机；可换外部存储

## 接口

| 接口 | 说明 |
|------|------|
| `SessionManager`（src/session.ts）：`log(record)` / `getWindow(maxRounds)` / `getState()` | wire 写入 + 重放（最近 maxRounds 轮窗口、最后 state_update 状态） |
| `engram`：`read(agentId)` / `append(agentId, entry)` | 记忆痕读写（run 级注入 system prompt） |
| `MemoryStorage` 接口 | EngramStore，存储可插拔 |
| CLI：`memory fork` / `memory list` / `memory switch` | agent 管理（fork 入口 + 恢复选择） |
| 恢复入口 | 启动扫描 agents/ 匹配 workspacePath === cwd → 恢复最近活跃 agent → wire 重放 |

## 注入与持久化

- **engram 注入**：run 级（`agent.run()` 开始一次），system prompt 层（用户决策）
- **state 持久化**：`state_update` 工具写 **wire 状态记录**（`type: "state_update"`），恢复重放重建——对齐 kimi"状态记录进事件日志"；round 边界（迭代级）写入语义见 design
- **窗口**：滑动窗口 = 最近 `maxRounds`（15）条 `user_message` 起始的完整消息链（含工具调用配对，串行顺序配对），从 wire 重放还原（并行 tool_calls 还原见 Roadmap）

## 详细文档

- 架构（本体论/语义/存储/控制）：`designs/memory/architecture.md`
- 会话内记忆（Runtime Context/Compaction/Session Persistence）：`designs/memory/short-term.md`
- 术语约定（粒度中英语义）：`project_develop_docs/specs/project/terminology.md`
- 相关研究：`research/2026-08-01-0159-eve-memory-mechanism.md`、`research/2026-08-01-1946-agent-record-granularity.md`、`research/2026-08-02-0940-pi-agent-memory.md`
