# agent.md: memory（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是 agent 主键的记忆架构——engram（经历概况）+ wire 流水线记忆（恢复重放）+ workspace（绑定维度）。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/memory.md`（决策表/存储模型——本文件引用不复制）
> 关联 README: `src/memory/README.md`（外部认知——API/用法）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| AgentStore（agent-store.ts） | App（单例 registry） | `agents/` 目录索引 + meta.json 读写（keyed by agentId）；index.ts 装配一次 |
| meta.json（AgentMeta） | Agent（keyed by agentId） | 目录即 agent；workspacePath 是绑定 meta（恢复匹配键 = cwd）；isPrimary 兜底 |
| EngramStore（engram-store.ts） | App（工厂） | engram.md 记忆痕读写（agents/{agentId}/），run 级注入 system prompt（index.ts:136/299） |
| MemoryStore（MemoryStore.ts） | Agent（构造持 agentId） | ⚠️ 已归档（plan 36：旧接口适配零运行时引用，代码移 archive/2026-08-12-dead-code/；IMemoryStore 类型保留于 types.ts） |
| wire（SessionManager，src/session.ts） | Session（工作记忆） | wire.jsonl 全量事件日志；恢复 getState/getWindow 走重放；agent 主键模式下物理落 agents/{agentId}/ |

> 明细见 spec §核心定义 + §存储模型；改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**类型** → `types.ts`（AgentMeta/AgentState/IAgentStore/IEngramStore/MemoryStorage——单一事实源）
- 新增**agent 目录管理** → `agent-store.ts`（IAgentStore 实现：扫描/匹配/创建/meta 读写）
- 新增**记忆痕能力** → `engram-store.ts`（IEngramStore 实现：read/append/buildMemoryBlock）
- 新增**记忆工具** → `src/tools/builtins/data/memory-append.ts` + `state-update.ts`（模式：装配层注入句柄 + getter 活引用，工具不自探测）
- wire 写入/重放**不属于本模块** → `src/session.ts` SessionManager（本模块只定义 AgentState；state_update 工具写 wire 状态记录）
- 存储可插拔 → `MemoryStorage` 接口（默认本地实现，换存储只改实现不改运行时）

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. agentId 外部输入必须先过 `isValidAgentId`（`/^agent_[a-f0-9]+$/`）再拼路径——防路径穿越（agent-store.ts:17）
2. agents 目录默认 `{cwd}/.mypi/agents/`（defaultAgentsDir）——不向上找项目根，换目录即换记忆空间
3. 恢复/使用 agent 先 `touch()` 更新 updatedAt；恢复目标 = 最近活跃（updatedAt>0 最新）优先，isPrimary 兜底（findResumeTarget）
4. wire 是唯一事实源：恢复（getState/getWindow）走 wire 全量重放——禁止引数据库双写；wire 缺失 → 空启动
5. state 持久化走 wire 状态记录（`type: "state_update"`，决策 A）——运行中模型不可见（不注入当前上下文），恢复时重放注入（任务连续性）
6. engram 是凝合概况（run 级注入 system prompt），MVP 手动写入（"写入才是承诺"）；sqlite 增强层留 Roadmap，不做实时双写
7. 记忆工具句柄由装配层注入（getter 活引用，容器切换后仍指向当前 agent/session）——禁止工具内 `new AgentStore()` 自探测（App 级隐式持有反模式）
8. 迁移幂等：migrateLegacyEngram 仅当目标 engram 为空时执行；失败不抛异常、不阻塞启动
9. fork 语义：meta 记 parentAgentId + inheritedEngramSource；engram 快照复制由调用方完成，子代完全独立
10. 新增持久化字段 → types.ts + 恢复端（index.ts 装配 / session.ts 重放）三处齐改，不留单边

## 文档地图

- spec: `project_develop_docs/specs/memory.md`（决策表/存储模型/注入与持久化）
- design: `project_develop_docs/designs/memory/architecture.md`（本体论/存储可插拔）+ `short-term.md`（会话内记忆）
- README: `src/memory/README.md`（外部认知）
- 测试: `src/memory/agent-store.test.ts` + `src/memory/engram-store.test.ts`
- 术语表: `project_develop_docs/specs/project/terminology.md`（run/round/record/session 粒度）
