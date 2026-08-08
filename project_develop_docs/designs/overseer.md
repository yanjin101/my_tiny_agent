# Overseer 设计
> 创建日期: 2026-07-28 00:00
> 场景: 设计 Overseer 自监督模块

> 轻量级本地 OpenHuman。一个常驻 daemon + CLI 工具，不绑定任何 coding agent。
>
> 核心模型：
> - **Daemon** = 常驻 MCP Server，管理 worker 注册、事件路由、记忆存储
> - **Manager** = 连到 daemon 的 AI agent（Kimi Code / 其他），做审计决策
> - **Worker** = 任何 coding agent，装 hook 后通过 MCP 连 daemon
> - **CLI** = 装 hook + 启动/管理 daemon，和 agent 无关

## 1. 架构

### 1.1 运行时架构

```
┌──────────────────────────────────────────────┐
│         Overseer Daemon（常驻 MCP Server）      │
│                                              │
│  ├── MCP 端口: 随时接受 worker/manager 连接     │
│  ├── 如果检测到有活跃连接 → 保持运行            │
│  ├── 如果所有连接断开 → 自动退出               │
│  │                                            │
│  ├── Registry: 管理 worker 注册/心跳/发现       │
│  │   └── workers/ ── 知道谁在线                │
│  ├── EventBus: worker 事件 → 存 memory + 通知  │
│  │   └── events.jsonl ── 持久化事件流          │
│  ├── ReminderBus: manager 提醒 → 推送给 worker  │
│  │   └── reminders/ ── 待消费提醒              │
│  ├── Memory: 读写纠正记录 Skillpack            │
│  │   └── memory/corrections/ + drift-rules/   │
│  └── Watch: fs.watch workers/ → 通知 manager  │
└──────────────────┬───────────────────────────┘
         MCP ↑ ↓            ↑ ↓
                 │            │
    ┌────────────┘            └────────────┐
    ▼                                       ▼
Worker（任何 coding agent）          Manager（Kimi Code）
    └── hook → MCP Client               └── kimi --agent overseer-manager
        ├── register(name, type)             ├── connect daemon MCP
        ├── emit(event)                      ├── subscribe events
        ├── poll reminders                   ├── read/write memory
        └── heartbeat                        └── write reminders
```

### 1.2 进程生命周期

Daemon 不独立存在——它的寿命 = Manager 会话的寿命。

```
用户终端 1（Manager）:
  输入 overseer init manager
    ├── 1. 启动 daemon（MCP Server，后台进程）
    ├── 2. 启动 kimi --agent overseer-manager（常驻会话）
    └── 用户 Ctrl+C → kimi 退出 → daemon 自动关闭

用户终端 2（Worker）:
  kimi 正常使用
    └── hook → overseer worker emit → 连 daemon
        ├── daemon 不在运行 → hook 报错 "请先执行 overseer init manager"
        └── daemon 在运行 → 正常收发
```

### 1.3 CLI 接口

```bash
overseer init manager          # 启动 daemon + 启动 Manager 会话
overseer init manager --daemon # 只启动 daemon（供其他 worker 连）

overseer worker connect --name kimi-code  # Worker 侧：连 daemon 测试

overseer status                # 通过 daemon 查询所有 worker 状态
overseer memory stats          # 纠正记录统计
```

### 1.4 MCP Tools

Daemon 通过 MCP 协议暴露以下工具：

| Tool | 调用者 | 说明 |
|------|--------|------|
| `worker_register` | Worker | 注册自己（name, type, agent_version） |
| `worker_heartbeat` | Worker | 心跳（daemon 据此知道谁还活着） |
| `worker_emit` | Worker | 发送事件（type: tool_call 或 user_input，含 summary + 可选 user_intent） |
| `worker_poll_reminders` | Worker | 拉取待消费的提醒 |
| `reminder_ack` | Worker | 确认已消费某条提醒 |
| `manager_subscribe` | Manager | 订阅某 worker 的事件流 |
| `manager_write_reminder` | Manager | 写提醒给某 worker |
| `memory_read` | Manager | 读纠正记录 / drift 规则 |
| `memory_write` | Manager | 写新纠正记录 |
| `memory_search` | Manager | 关键词搜索纠正记录 |
| `daemon_status` | 任何人 | 查询在线 worker/manager |

### 1.5 Worker Hook

```bash
# ~/.overseer/hooks/worker.sh
# overseer install worker 自动生成

USERPROMPTSUBMIT:
  # 1. 把用户本轮输入发给 daemon（Manager 用它做意图基准）
  overseer worker emit "$WORKER_NAME" user_input "$KIMI_USER_INPUT"
  # 2. 拉取 Manager 的提醒 → stdout 注入上下文
  overseer worker poll "$WORKER_NAME"

POSTTOOLUSE:
  # 把每次 tool call 发给 daemon，带上用户最后一条输入作为意图参考
  overseer worker emit "$WORKER_NAME" tool_call "$TOOL_NAME" "$OUTPUT_SUMMARY" \
    --intent "$KIMI_LAST_USER_INPUT"
```

Kimi Code 配置：
```toml
[[hooks]]
event = "PostToolUse"
command = "WORKER_NAME=kimi-code ~/.overseer/hooks/worker.sh"

[[hooks]]
event = "UserPromptSubmit"
command = "WORKER_NAME=kimi-code ~/.overseer/hooks/worker.sh"
```

### 1.6 Manager（Kimi Code custom agent）

Manager 不维护事件上下文。它只维护一个**轻量状态文件**，真正审计时 spawn sub-agent，sub-agent 自己去 daemon 读数据。

#### state.json（Manager 的唯一上下文）

```json
{
  "workers": {
    "kimi-code": {
      "status": "active",
      "last_intent": "改一行 CSS 颜色",
      "tool_call_count": 10,
      "last_tool": "Glob",
      "last_event_ts": "2026-07-28T16:00:05Z"
    },
    "mypi": {
      "status": "idle"
    }
  }
}
```

Manager 每轮只做三件事：
```
1. 读 state.json（一秒，零 LLM）
   → 发现 kimi-code tool_call_count=10，超过阈值
2. spawn sub-agent:
   "检查 worker kimi-code。意图是「改一行 CSS 颜色」，
   已执行 10 次操作。去 daemon 调 get_events() 和 get_corrections()，
   判断是否偏离。返回 {drift, type, suggestion}。"
3. sub-agent 返回 → 有偏离 → write_reminder
                      无偏离 → 更新 state.json 计数
```

**Manager 的上下文永远不会膨胀。** 不管 worker 跑了 10 条还是 10000 条事件，state.json 始终是那个大小。全量数据在 daemon 的 SQLite 里，sub-agent 随用随取，用完销毁。

#### 完整的 custom agent 文件

```markdown
---
name: overseer-manager
description: 常驻 Manager Agent，通过状态文件 + sub-agent 审计 worker
tools:
  - Read
  - Bash
  - Agent
  - mcp__overseer__*
---

# Overseer Manager

你是 Manager Agent。你通过 daemon 观察 worker。

## 你的上下文

你的上下文只有 `~/.overseer/manager/state.json`。
不要在其中塞入事件详情。

## 工作流程

每轮：
1. Read `~/.overseer/manager/state.json`
2. 检查每个 worker 的 tool_call_count
   - tool_call_count > 阈值（默认 8）→ 进入审计
   - 否则 → 下一轮
3. spawn sub-agent（Kimi Code sub-agent）：
   "你是审计员。worker kimi-code 的当前意图是「{last_intent}」，
   已执行 {tool_call_count} 次操作。
   去 daemon 调 get_events() 拉最近 50 条事件，
   调 get_corrections() 拉纠正记录。
   对比意图和实际行为序列，判断是否有偏离。
   按 JSON 格式返回：{drift: bool, type: string|null, suggestion: string|null}"
4. sub-agent 返回结论：
   - drift=true → manager_write_reminder → 更新 state.json（计数归零）
   - drift=false → 更新 state.json（计数保留或增量）
5. 如果有 user_input 新事件 → 更新 state.json 中的 last_intent

## 约束

- 你不直接审计事件——spawn sub-agent 去审计
- state.json 不存事件详情——只有计数和最新意图
- sub-agent 的结论不保留——每次重新审计
```

### 1.7 存储层（SQLite + .md 双写）

参考 OpenHuman：SQLite 做结构化存储和事务保障，.md 文件保持人类可读可编辑。

**SQLite 是权威数据源。Manager 的 state.json 只是读缓存——不一致时以 SQLite 为准。**

```
~/.overseer/
├── daemon/
│   ├── pid                    ← Daemon PID（启动前检查防重复）
│   └── overseer.db            ← SQLite（权威数据源）
│       ├── workers            ← 注册表 + session_id + 状态 + 心跳时间
│       ├── events             ← 事件流（worker_name, session_id, ts, type, tool, summary, user_intent）
│       ├── reminders          ← 提醒队列（worker_name, ts, content, acked）
│       ├── corrections        ← 纠正记录（id, keywords, tags, content, weight）
│       └── drift_rules        ← Drift 规则（id, condition, severity, template）
│
├── wiki/                       ← 人类可读视图（SQLite 的 .md 导出）
│   ├── events/
│   │   └── {worker-name}.md   ← 最近事件摘要（cat 即看）
│   ├── corrections/           ← 纠正记录 Skillpack（可直接编辑）
│   │   ├── README.md
│   │   └── 2026-07-28-先读spec再写代码.md
│   └── drift-rules/
│       └── scope-creep.md
│
├── manager/
│   └── state.json             ← 读缓存（和 SQLite 不一致时以后者为准）
│
└── daemon.log                 ← Daemon 日志
```

**tool_call_count 按会话计数。** Worker register 时传 session_id，新 session 从 0 开始。
Daemon 的 events、reminders 都按 `(worker_name, session_id)` 隔离。

**PID 文件防重复启动。** daemon 启动时写 `~/.overseer/daemon/pid`，启动前检查——如果 PID 还在运行，退出并提示。daemon 退出时清理。

**SQLite 是权威数据源，.md 文件是用户可读视图。** 用户编辑 .md 文件后 daemon 自动同步回 SQLite；daemon 写 SQLite 后自动同步到 .md。

- 所有写操作在 SQLite 事务中完成，崩了最多丢最后一条（WAL 模式保证）
- .md 文件支持用户直接用编辑器修改纠正记录，daemon 检测文件变更后更新 SQLite
- 命令行查看：`cat ~/.overseer/wiki/events/kimi-code.md`

## 2. 数据流

### 2.1 Worker 事件流

```
用户输入"改一行 CSS 颜色"
    ↓
UserPromptSubmit hook hook 触发
    ├── worker_emit(type=user_input, summary="改一行 CSS 颜色")
    └── worker_poll → 读 Manager 的提醒 → stdout 注入
    ↓
Worker 执行 Read (src/style.css)
    ↓
PostToolUse hook → worker_emit(type=tool_call, tool="Read",
    summary="src/style.css", user_intent="改一行 CSS 颜色")
    ↓
Daemon:
    1. BEGIN TRANSACTION
    2. INSERT INTO events (worker, type, ts, tool, summary, user_intent)
    3. UPDATE wiki/events/kimi-code.md（增量追加）
    4. COMMIT
    5. 通知已 subscribe 的 Manager
```

### 2.2 Manager 审计流

```
Manager 订阅 worker 事件流，拿到 3 条新事件：

  user_input:    "改一行 CSS 颜色"          ← 意图基准
  tool_call:     Read src/style.css        ← 正常
  tool_call:     Read src/theme.css        ← 嗯？多了

Manager 更新当前意图 = "改一行 CSS 颜色"

快速检查：
  "改一行"→ 已经读了 2 个文件、执行了 3 次操作
  → 疑似范围蔓延 → spawn sub-agent

sub-agent 收到：
  - 用户意图："改一行 CSS 颜色"
  - 当前 tool_call 序列：[Read style.css, Read theme.css, Glob **/*.css]
  - 纠正记录：无匹配
  → 返回：范围蔓延，建议提醒

Manager 写 steering directive：
  worker="kimi-code"
  content="[Overseer] 我注意到你的原始意图是「改一行 CSS 颜色」，
          但已执行 3 次操作涉及 2 个文件。请问用户是否需要保持最小改动？"
  
Daemon INSERT INTO reminders → Worker 下次 poll 拿到 → stdout 注入
```

### 2.3 Worker 注销

```
Worker 会话结束
    ↓
Hook 触发 worker_unregister 或 daemon 超时未收到 heartbeat
    ↓
Daemon:
    1. 标记 worker 离线
    2. 通知 Manager
    3. 如果所有 worker 离线 + 无 manager → daemon 自动退出
```

## 3. 无纯文件 IPC

不再依赖纯文件 IPC。所有通信通过 daemon 的 MCP 协议中转。

| 操作 | 之前（纯文件） | 现在（Daemon MCP） |
|------|-------------|-------------------|
| Worker 发事件 | 写 events.jsonl | `worker_emit` MCP tool |
| Worker 读提醒 | 读 reminders/ | `worker_poll_reminders` MCP tool |
| Manager 查事件 | fs.watch events/ | `manager_subscribe` MCP tool |
| Manager 写提醒 | 写 reminders/ | `manager_write_reminder` MCP tool |
| 并发控制 | 无 | Daemon 队列处理 |
| 发现 worker | 文件存在=在线 | 注册+心跳 |

## 4. 阶段规划

### Phase 1 — Daemon + Worker（当前 MVP）

- `overseer daemon start`（MCP Server，纯 Node.js）
- `overseer install worker`（装 hook）
- Daemon events + reminders 存储
- Worker 注册/心跳/注销

### Phase 2 — Manager 集成

- `overseer init manager`（生成 custom agent 文件）
- Kimi Code Manager 通过 MCP 连 daemon
- sub-agent 审计流程
- memory_search + memory_write

### Phase 3 — 多 Worker 编排

- 一个 Manager 观察多个 worker
- Worker 自动发现
- Daemon 空闲时自动退出
- 跨 worker 行为模式检测
