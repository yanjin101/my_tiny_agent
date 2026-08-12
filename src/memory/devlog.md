# devlog: memory（模块过程记忆——决策/坑/演进/未决）

> 本文件是 memory 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **sqlite 结构化增强层（Roadmap）**：FTS 搜索/聚合设计见 `designs/memory/architecture.md` Roadmap「记忆增强」——类似做梦机制定时从 wire 凝合，**不做实时双写**（MVP 后按需实施）。
- **IMemoryStore 类型残留**：memory/types.ts 接口声明保留（无实现，仅类型）——如需彻底清理由主 agent 定。

## 决策记录

- **agent 主键架构**（2026-08-08 用户拍板）：目录即 agent（`{cwd}/.mypi/agents/{agentId}/`），workspace 是 meta 字段（恢复匹配键 = cwd）；`defaultAgentsDir()` 用当前工作目录**不向上找项目根**——换目录即换记忆空间。
- **wire 唯一事实源**（决策 A）：恢复（getState/getWindow）走 wire 全量重放，不依赖任何数据库；state 持久化走 wire 状态记录（`type: "state_update"`，工具写、恢复重放注入）——**禁止数据库双写**；wire 缺失 → 空启动。
- **engram 是凝合概况**：run 级注入 system prompt；MVP 手动写入（"写入才是承诺"）。
- **存储可插拔**：MemoryStorage 接口（默认本地实现）——换存储只改实现不改运行时，数据不出本机。
- **恢复目标**：最近活跃（meta.updatedAt > 0 最新）优先，isPrimary（首个创建）兜底。
- **迁移幂等**：migrateLegacyEngram 仅当目标 engram 为空时执行；失败不抛异常、不阻塞启动。

## 坑记录

- **坑：MemoryStore 死代码**（plan 36 归档）：旧接口适配层零运行时引用（新架构走 wire + AgentStore/EngramStore）——实现+测试全绿但无消费方。预防：README/agent.md 标注 ⚠️ 已归档，从 archive 取回勿从零重写。
- **坑：记忆工具自探测反模式**（plan 01 改造）：`new AgentStore()` 模块级隐式持有 = App 级隐式状态泄漏——改造为装配层注入句柄（getter 活引用，容器切换后仍指向当前 agent/session）。

## 演进里程碑

- **2026-08-12（plan 36）**：MemoryStore.ts 归档（保留 IMemoryStore 类型于 types.ts）
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植 + 用户拍板 agent 主键（defaultAgentsDir 改 `{cwd}/.mypi/agents`）；state/memory 工具注入句柄改造
- **2026-07-24 ~ 08-01（旧 mypi）**：记忆架构研究（research memory-system / kimi-code-memory-vs-grok-build）+ agent 主键 MVP（postmortem-memory-mvp 2026-08-01）
