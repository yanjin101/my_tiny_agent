# Overseer — 自监督模块 规格
> 创建日期: 2026-07-28 00:00
> 场景: 编写 Overseer 自监督模块规格说明

> 轻量级本地 OpenHuman。常驻 Daemon + CLI，不绑定任何 coding agent。
>
> 核心模型：
> - **Daemon** = 常驻 MCP Server，管理 worker 注册、事件路由、记忆存储
> - **Manager** = 连到 daemon 的 AI agent（Kimi Code），做审计决策
> - **Worker** = 任何 coding agent，装 hook 后通过 MCP 连 daemon
> - **CLI** = 装 hook + 管理 daemon，和 agent 无关

## 架构

```
Worker（任何 coding agent）
    └── Hook → MCP Client → Daemon（常驻 MCP Server）
                                │
                                ├── Registry: worker 注册/心跳
                                ├── EventBus: 事件 → 持久化 + 通知
                                ├── ReminderBus: 提醒推送
                                └── Memory: 纠正记录 Skillpack
                                │
Manager（Kimi Code custom agent）
    └── 上下文只有 ~/.overseer/manager/state.json（轻量状态）
        ├── 每个 worker 一行：intent + tool_call_count
        ├── count > 阈值 → spawn sub-agent
        └── sub-agent 自己去 daemon 读数据，Manager 上下文不膨胀
```

Daemon 自动管理生命周期：有活跃连接就保持运行，全部断开就自动退出。

## CLI 接口

```bash
overseer init manager          # 启动 daemon + 启动 Manager 会话
overseer init manager --daemon # 只启动 daemon
overseer worker connect        # Worker 侧连 daemon 测试
overseer status                # 查询所有 worker 状态
overseer memory stats          # 纠正记录统计
```

## 核心能力

### 能力一：Daemon（常驻 MCP Server）

Daemon 暴露 MCP tools：

| Tool | 调用方 | 说明 |
|------|--------|------|
| `worker_register` | Worker | 注册 + 心跳 |
| `worker_emit` | Worker | 发送事件 |
| `worker_poll_reminders` | Worker | 拉取提醒 |
| `manager_subscribe` | Manager | 订阅事件流 |
| `manager_write_reminder` | Manager | 写提醒 |
| `memory_read/search/write` | Manager | 管理记忆 |

### 能力二：Worker Hook

任何 coding agent 都能装同一个 hook 脚本。
hook 通过 `overseer worker emit` 将终端输出发给 daemon。

### 能力三：Manager 审计

Manager 通过 MCP 连 daemon，订阅 worker 事件流。
先用 `memory_search` 关键词匹配，可疑时 spawn sub-agent 做 LLM 语义分析。
匹配到纠正记录 → `manager_write_reminder` → daemon 推送给 worker。

### 能力四：Skillpack

纠正记录和 drift 规则作为 Markdown 文件组织在 `memory/` 目录中。
daemon 维护 index.json，用户可直接编辑文件。

## 存储

```
~/.overseer/
├── daemon/
│   ├── pid                ← Daemon PID
│   └── overseer.db        ← SQLite（主存储：workers/events/reminders/corrections）
├── wiki/                   ← 人类可读视图（SQLite 的 .md 导出）
│   ├── events/{name}.md   ← 最近事件（cat 即看）
│   ├── corrections/       ← 纠正记录 Skillpack（可直接编辑）
│   └── drift-rules/       ← Drift 规则 Skillpack
└── daemon.log
```

SQLite 是权威数据源，.md 是用户可读视图。两者自动同步。

## 核心约束

- **Daemon 随 Manager 生、随 Manager 死** — `overseer init manager` = daemon start + kimi session
- **SQLite 是权威数据源** — Manager 的 state.json 只是读缓存，和 SQLite 不一致时以 SQLite 为准
- **tool_call_count 按会话计数** — Worker register 时传 session_id，新 session 从 0 开始
- **CLI 不绑定 agent** — hook 任何 agent 都能装
- **Manager 是 MCP client** — 不限于 Kimi Code，后续可适配其他 agent
