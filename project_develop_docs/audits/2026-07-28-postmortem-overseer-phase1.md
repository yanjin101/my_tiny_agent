# Postmortem: Phase 1 — Overseer Daemon + Worker 基础设施
> 场景: 复盘 Overseer Daemon + Worker 基础设施的实现过程

> 时间：2026-07-28
> 工作流：vibe-implement
> 实施人：implementer

## 做了什么

实现了 Overseer Phase 1 基础设施，基于已有的 spec 和 design：

- `overseer/` 独立项目（Node.js + SQLite + MCP Server）
- `db.ts` — sql.js 实现的 SQLite 存储（workers/events/reminders/corrections/drift_rules）
- `mcp-server.ts` — MCP Server（10 tools）
- `daemon.ts` — 进程生命周期管理（PID 文件防重复）
- `reflex.ts` — 60s heartbeat 自动检查 tool_call_count > 8
- `cli.ts` — CLI 入口（init-manager/status/worker/memory）
- `wiki-sync.ts` — SQLite → .md 同步
- `test-basic.ts` — 5 项核心功能测试通过
- 集成测试：daemon 启动 → worker emit → status 查询全链路通过

## 自检结果

| 检查项 | 结果 | 说明 |
|--------|------|------|
| AGENTS.md 更新 | ✅ | mypi AGENTS.md 不包含 overseer（独立项目） |
| README 更新 | ✅ | `overseer/README.md` |
| spec/design 一致 | ⚠️ | 存储改用 sql.js 而非 better-sqlite3（原生模块 Windows 编译失败） |
| 测试覆盖 | ✅ | 核心 CRUD + 集成测试 |
| package.json 依赖 | ✅ | sql.js + @modelcontextprotocol/sdk |

## 发现的问题

### 🔴 better-sqlite3 在 Windows 上无法编译

`npm install better-sqlite3` 在 Windows 上需要 C++ 编译工具链（node-gyp + VS Build Tools），当前环境没有。用纯 JS 的 `sql.js` 替代。

**影响：** sql.js 是异步初始化（加载 WASM），所有 db 函数改为 async。和 design 中的同步 API 不一致。

**修复：** 在 `daemon.ts` 的 `startDaemon()` 中先 `await initDb()` 再启动 MCP Server，运行时感知不到异步。

### 🟡 `node dist/cli.js` 路径依赖工作目录

package.json 的 `bin` 字段指向 `./dist/cli.js`。`node dist/cli.js` 从 mypi 项目根运行时会解析到 `D:/learn/mypi/dist/cli.js`（不存在）。

**当前的变通方案：** 用绝对路径 `node D:/learn/mypi/overseer/dist/cli.js` 或先 `cd overseer`。

**最终方案：** `npm link` 或 `npm i -g` 后 `overseer` 命令可用。

### 🟡 test-basic.ts 放在项目根，不是标准的 `src/**/*.test.ts`

这是临时验证脚本，不是正式测试框架。正式测试后续用 `vitest` 或 `node:test` 加。

## 改进措施

1. Windows 上避免依赖原生 Node.js 模块（node-gyp 编译），优先纯 JS 方案
2. CLI 工具的 `bin` 路径在开发和全局安装时表现不同，`npm link` 是标准做法
3. 异步 API 会传播到所有调用者——设计时就要考虑同步/异步 API 的选择
