# Session 容器模型设计

> 创建日期: 2026-08-02 22:15
> 场景: 实现 specs/session-windows.md（容器模型）——每个 agent 是自包含会话容器，fork = 深拷贝完整快照，废弃多窗口

## 架构

```
~/.mypi/agents/{agentId}/     ← 一个容器 = 一个窗口 = 一个 agent（自包含）
├── meta.json       ← 身份（workspacePath / updatedAt / isPrimary / parentAgentId / inheritedEngramSource）
├── engram.md       ← 经历概况（身份记忆）
└── wire.jsonl      ← 全量对话历史（流水线记忆，恢复重放）
```

**容器自包含**：engram（身份）+ wire（经历）+ meta（身份标识）一体——恢复一个容器 = 加载它的全部。**1 agent : 1 wire**（wire 直接放 agent 目录），无 sessions/ 子目录。

## 核心机制：fork 深拷贝

```
父容器 {agentId=A}                          fork →  子容器 {agentId=B}
├── meta.json  (workspacePath=cwd)     →    meta.json (workspacePath=cwd, parentAgentId=A)
├── engram.md  (概况)                   →    engram.md 复制（inheritedEngramSource=A）
└── wire.jsonl (全量历史)               →    wire.jsonl 复制（fork 时刻的全部历史）
```

- **复制 = 文件拷贝**（engram.md + wire.jsonl 整体复制到新 agentId 目录）
- **新 agentId**（randomUUID），`parentAgentId` + `inheritedEngramSource` 标记血缘（仅审计，不活引用）
- **快照语义**：子容器继承的内容是 fork 时刻的冻结快照——父/子后续写入各自独立（append-only 到各自 wire），互不影响
- **零共享**：fork 后两容器无任何共享资源（meta/engram/wire 全独立）

## 核心类型（改动）

```typescript
// AgentMeta（types.ts 已有，无改动）
// 新增语义：parentAgentId = fork 血缘标记；inheritedEngramSource = engram 快照来源

// fork 逻辑（AgentStore 扩展或 fork 函数内）
forkAgent(cwd, agentsDir):
  parent = AgentStore.findResumeTarget(cwd)
  child = AgentStore.createAgent({ workspacePath: cwd, parentAgentId: parent.agentId })
  复制 parent/engram.md → child/engram.md
  复制 parent/wire.jsonl → child/wire.jsonl   ← 新增（深拷贝完整容器）
  return { childAgentId, parentAgentId }
```

## 关键设计决策

### 决策 1: 废弃多窗口（sessions/ 目录）

上一版实现的 `sessions/{sessionId}/` 多窗口废弃——**容器即窗口**，不需要"同一 agent 下多个 session"。删除：
- `src/memory/session-store.ts`（SessionStore）
- `src/memory/types.ts` 的 `SessionMeta` / `ISessionStore`
- CLI `memory session list/new/switch`
- `src/index.ts` 恢复链的"选窗口"步骤（回到 agent 目录直读 wire）

**理由**：容器模型的 fork 深拷贝天然提供"开新窗口"（完整隔离），多窗口（同身份并列 session）是多余的中间形态——用户心智是"窗口 = 独立容器"，不是"同一身份下切换会话"。

### 决策 2: fork = 完整快照（engram + wire 都复制）

wire 复制使子容器**带 fork 时刻的全部历史**——新窗口无缝延续（能引用之前聊过的内容），符合"拷贝一份现场"的直觉。wire 是 append-only 文件，快照拷贝无风险（不修改父文件）。

### 决策 3: 恢复链保持简单（现状不变）

```
启动（src/index.ts）
  → AgentStore.findResumeTarget(cwd)   // 最近活跃容器（现有，不变）
  → SessionManager(dir = {agentDir})   // 指向 agent 目录（回退旧布局，wire 直读）
  → wire 重放（getWindow/getState）    // 现有，按容器读
```

多窗口引入的"选窗口"步骤移除，恢复链回到**容器直读**——最小化。

### 决策 4: slash 命令机制（Roadmap，不进本实现）

`/fork session`（会话内开新窗口）、`/resume`（恢复历史容器）、启动提示——依赖 slash 命令机制（当前无，`tui.onSubmit` 仅硬编码 exit/quit）。登记待办，slash 机制落地后统一提供交互入口。

## 边界与依赖

| 本模块职责 | 不属于本模块的 |
|-----------|---------------|
| fork 深拷贝（engram + wire 快照） | slash 命令机制（Roadmap，待办） |
| 容器恢复（最近活跃，wire 重放） | 会话内 /resume 选择器（Roadmap） |
| 血缘标记（parentAgentId） | 启动提示 UI（Roadmap） |
| 废弃多窗口清理 | sqlite 结构化增强（Roadmap，不参与恢复） |

## 集成步骤

1. `src/memory/agent-store.ts` / fork 函数：加 wire 快照复制
2. 删除 `src/memory/session-store.ts` + types 的 SessionMeta/ISessionStore + memory/index.ts 导出
3. `src/index.ts`：恢复链移除选窗口步骤（回 agent 目录直读）
4. `built-in-cli/memory`：删除 session 子命令；fork 保持（增强为深拷贝）
5. 测试 + check
