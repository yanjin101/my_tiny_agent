# Spec: memory（AgentStore / EngramStore 记忆模块）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，内容由 README 覆盖）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

agent 主键的记忆架构——每个 agent 拥有独立记忆存储于 `{cwd}/.mypi/agents/{agentId}/`（2026-08-08 用户拍板：当前工作目录，不向上找）：`engram.md`（记忆痕，run 级注入 system prompt）+ `wire.jsonl`（流水线记忆：全量事件日志，恢复靠 wire 重放）。agent 是主键（目录即 agent），workspace 是 meta 字段（恢复匹配，匹配键 = cwd）。sqlite 结构化增强层（FTS 搜索/聚合）见 `designs/memory/architecture.md` Roadmap「记忆增强」。

## 功能范围

- `AgentStore`：agent 会话存储（目录即 agent，当前目录）
- `EngramStore`：engram.md 记忆痕读写
- wire.jsonl 流水线记忆（会话持久化，恢复重放）

### 什么不做

- 不做 sqlite 实时双写（做梦机制定时凝合，见 design Roadmap）
- 不做跨 agent 共享记忆（按 agent 隔离）

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 存储位置 | `{cwd}/.mypi/agents/{agentId}/`（当前目录不向上找） | 2026-08-08 用户拍板：从哪个目录启动就存哪，重进同目录自动恢复 | README「是什么」 |
| 恢复机制 | wire 重放（流水线记忆） | 全量事件日志恢复，不靠内存 | README「是什么」 |

## 测试接缝

核心测试在 `src/test/`（run-all 聚合）——本模块为存量骨架，详细测试见模块 README。

## 接口定义 / 详细文档

详见模块 README：`src/memory/README.md`（外部认知）+ `src/memory/agent.md`（内部开发指南）+ `designs/memory/architecture.md`（sqlite 增强设计）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-08 用户拍板存储语义 + 2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README，本文件为解释说明）
