# Plan: Phase 1 — Overseer Daemon + Worker 基础设施
> 创建日期: 2026-07-28 00:00
> 场景: 制定 Overseer Daemon 与 Worker 基础设施实现计划

> 状态：待实施
> 基于：`project_develop_docs/specs/modules/overseer.md` + `project_develop_docs/designs/overseer.md`

## 变更范围

### 新增文件

```
overseer/                          ← 独立项目（不嵌入 mypi）
├── package.json
├── src/
│   ├── cli.ts                     ← CLI 入口（init-manager, status, memory）
│   ├── daemon.ts                  ← Daemon 进程管理（PID 文件、启动/停止）
│   ├── mcp-server.ts             ← MCP Server（worker_register, worker_emit, ...）
│   ├── db.ts                     ← SQLite schema + CRUD
│   ├── reflex.ts                 ← 60s reflex heartbeat（heuristic 检查）
│   ├── wiki-sync.ts              ← SQLite → .md 同步
│   ├── hook.sh                   ← Worker hook 脚本（模板）
│   └── manager-agent.md          ← Manager custom agent 文件（模板）
├── tsconfig.json
└── README.md (overseer CLI usage)
```

### 不改动

- `D:/learn/mypi/` 下的任何文件
- `built-in-cli/teach/`
- `user_data/`

## 分步执行

### Step 1: 项目脚手架

初始化 overseer 独立项目：

```bash
mkdir -p overseer/src
cd overseer
npm init -y
npm install @modelcontextprotocol/sdk better-sqlite3
npm install -D @types/better-sqlite3 typescript
```

`package.json`:
```json
{
  "name": "overseer",
  "version": "0.1.0",
  "type": "module",
  "bin": { "overseer": "./dist/cli.js" },
  "scripts": {
    "build": "tsc",
    "dev": "npx tsx src/cli.ts"
  }
}
```

验证：`npm run build` 通过

### Step 2: SQLite 数据库

`src/db.ts` — 在 `~/.overseer/daemon/overseer.db` 初始化 SQLite。

表结构：

```sql
-- Workers 注册表
CREATE TABLE workers (
  name TEXT NOT NULL,
  session_id TEXT NOT NULL,
  status TEXT DEFAULT 'active',     -- active | idle | offline
  agent_type TEXT,
  last_heartbeat TEXT,
  tool_call_count INTEGER DEFAULT 0,
  last_intent TEXT,
  PRIMARY KEY (name, session_id)
);

-- 事件流
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  worker TEXT NOT NULL,
  session_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,               -- user_input | tool_call
  tool TEXT,
  summary TEXT,
  user_intent TEXT
);
CREATE INDEX idx_events_worker ON events(worker, session_id, ts);

-- 提醒队列
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  worker TEXT NOT NULL,
  ts TEXT NOT NULL,
  content TEXT NOT NULL,
  acked INTEGER DEFAULT 0
);
CREATE INDEX idx_reminders_worker ON reminders(worker, acked);

-- 纠正记录
CREATE TABLE corrections (
  id TEXT PRIMARY KEY,
  keywords TEXT NOT NULL,           -- JSON array
  tags TEXT NOT NULL,               -- JSON array
  content TEXT NOT NULL,
  weight REAL DEFAULT 1.0,
  created TEXT NOT NULL
);

-- Drift 规则
CREATE TABLE drift_rules (
  id TEXT PRIMARY KEY,
  condition TEXT NOT NULL,
  severity TEXT NOT NULL,
  template TEXT NOT NULL
);
```

验证：`tsx src/db.ts` 创建文件并初始化表

### Step 3: MCP Server

`src/mcp-server.ts` — 基于 `@modelcontextprotocol/sdk` 实现。

Server 用 stdio 传输，暴露 tools：

```typescript
// Tool 签名（简化）
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "worker_register",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          session_id: { type: "string" },
          agent_type: { type: "string" }
        },
        required: ["name", "session_id"]
      }
    },
    {
      name: "worker_emit",
      inputSchema: {
        type: "object",
        properties: {
          worker: { type: "string" },
          session_id: { type: "string" },
          type: { type: "string", enum: ["user_input", "tool_call"] },
          tool: { type: "string" },
          summary: { type: "string" },
          user_intent: { type: "string" }
        },
        required: ["worker", "session_id", "type"]
      }
    },
    {
      name: "worker_poll_reminders",
      inputSchema: {
        type: "object",
        properties: {
          worker: { type: "string" }
        },
        required: ["worker"]
      }
    },
    {
      name: "manager_write_reminder",
      inputSchema: {
        type: "object",
        properties: {
          worker: { type: "string" },
          content: { type: "string" }
        },
        required: ["worker", "content"]
      }
    },
    {
      name: "manager_subscribe",
      inputSchema: {
        type: "object",
        properties: {
          worker: { type: "string" },
          since_id: { type: "number" }
        },
        required: ["worker"]
      }
    },
    {
      name: "memory_search",
      inputSchema: {
        type: "object",
        properties: {
          keywords: { type: "array", items: { type: "string" } }
        },
        required: ["keywords"]
      }
    }
  ]
}));
```

实现各 handler，调用 `db.ts` 的 CRUD 函数。

验证：MCP Inspector 连上后能调所有 tool

### Step 4: Daemon 进程管理

`src/daemon.ts` — 启动/停止/状态检查。

```typescript
// PID 文件管理
const PID_PATH = join(homedir(), '.overseer', 'daemon', 'pid');

function checkExistingDaemon(): boolean {
  // 读 PID 文件 → 检查进程是否存在 → 存在则退出提示
}

function writePid(): void { ... }
function cleanupPid(): void { ... }

export async function startDaemon(): Promise<void> {
  checkExistingDaemon();  // 防重复
  writePid();
  // 启动 MCP Server（stdio）
  // 启动 reflex tick
  // 注册进程退出清理
}
```

验证：`tsx src/daemon.ts` 启动，检查 PID 文件，`Ctrl+C` 后清理

### Step 5: Reflex Heartbeat

`src/reflex.ts` — 简单的定时器循环。

```typescript
export function startReflexTick(db: Database): void {
  setInterval(() => {
    // 1. 查所有 active worker 的 tool_call_count
    const workers = db.queryToolCallCounts();
    // 2. 检查是否超过阈值（默认 8）
    for (const w of workers) {
      if (w.tool_call_count > THRESHOLD) {
        // 3. 写一条模板提醒
        db.insertReminder({
          worker: w.name,
          content: buildTemplateReminder(w),
          ts: new Date().toISOString()
        });
      }
    }
  }, 60_000);  // 60 秒
}
```

模板内容：
```
[Overseer] 你已执行 {count} 次操作，最初的需求是「{intent}」。
是否需要确认当前方向？
```

验证：模拟插入超过阈值的 worker → 等 60s → 检查 reminders 表

### Step 6: CLI 入口

`src/cli.ts` — 命令路由。

```typescript
import { Command } from 'commander';  // 或用简单的 arg 解析

const program = new Command();

program
  .command('init-manager')
  .description('启动 daemon + 启动 Manager 会话')
  .action(async () => {
    // 1. 启动 daemon（后台子进程）
    // 2. 等待 daemon ready
    // 3. 启动 kimi --agent overseer-manager
    // 4. 注册退出时关闭 daemon
  });

program
  .command('status')
  .description('查看 worker/manager 状态')
  .action(async () => {
    // 连 daemon → daemon_status → 打印
  });

program.parse(process.argv);
```

验证：`npm run build && node dist/cli.js --help` 显示所有命令

### Step 7: Worker Hook 脚本

`src/hook.sh` — 作为模板代码，`overseer init-manager` 时复制到 `~/.overseer/hooks/`。

Kimi Code 配置模板——打印到 stdout 让用户参考或自动追加。

验证：手动触发 hook 脚本，确认能连上 daemon

### Step 8: Manager Custom Agent 文件

`src/manager-agent.md` — 模板文件，`overseer init-manager` 时复制到 `~/.kimi-code/agents/overseer-manager.md`。

内容已在 design 中完成。

验证：`kimi --agent overseer-manager` 能启动

### Step 9: 集成测试

测试序列：

```bash
# 1. 启动 Manager（自动启动 daemon）
overseer init-manager

# 2. 另一个终端，模拟 Worker
overseer worker emit kimi-code tool_call "Read file.ts" --intent "改个bug"

# 3. 查状态
overseer status

# 4. 模拟超过阈值
for i in $(seq 1 10); do
  overseer worker emit kimi-code tool_call "Edit file$i.ts" --intent "改个bug"
done

# 5. 等 60s → daemon reflex 写提醒

# 6. Worker poll 确认收到提醒
overseer worker poll kimi-code
```

## 验证清单

- [ ] `npm run build` 无错误
- [ ] `overseer init-manager` 启动 daemon + Kimi Code 会话
- [ ] daemon 的 PID 文件正确，防重复
- [ ] Worker register + emit + poll 连通
- [ ] SQLite 中 events 和 reminders 表有数据
- [ ] 60s reflex tick 写入模板提醒
- [ ] Wiki .md 文件自动同步（events 摘要可读）
- [ ] Manager custom agent 文件正确
- [ ] `Ctrl+C` 退出时 daemon 自动关闭、PID 文件清理
