# 坑 71：Windows process.exit(0) + keep-alive 连接 → libuv 断言崩溃

> 创建日期: 2026-08-10 22:30
> 场景: plan 27（openhands-mcp service 级）http-server 测试起真实 node server + fetch keep-alive，`process.exit(0)` 时偶发 libuv 断言崩溃（exit 127 无 JS 错误输出）；审查 🔴-1 抓取 + 用户批评初修方案（100ms drain hack）

## 模块

openhands-mcp service（http-server/main.ts）+ 测试基建（run-all.ts）

## 输入

- http-server.test.ts 起真实 node http server（端口 0）+ undici fetch（默认 keep-alive）
- main.ts shutdown / run-all --only 路径调 `process.exit(0)`

## 输出问题

- 全量测试偶发 exit 127（libuv `UV_HANDLE_CLOSING` 断言，崩溃点难定位——重定向全缓冲）
- `--only http-server` 也偶发同崩

## 根因

- `process.exit(0)` 在异步连接拆除中强制退出 → libuv 断言崩溃
- 初修"exit 前 100ms drain"是 hack（用户批评）：延迟硬编码、模块细节处写等待逻辑、CPU 不足时不健壮

## 修复

- **不强制 process.exit**：main.ts shutdown 只 `await server.close()`（含 closeAllConnections）+ `process.exitCode = 0`——事件循环无活跃 handle 自然退出（Node 宏观 loop 机制）
- run-all --only：命中设 matched + exitCode + **return 停止执行**；未命中 exitCode=1（原 process.exit(1) 是残留崩溃源）
- http-server.test.ts fetch 加 `connection: close`（防 keep-alive 堆积）

## 预防

- 📖 **openhands-mcp/agent.md 纪律 13**：不强制 process.exit，事件循环自然退出 + connection: close（已登记）
- 📖 **退出语义交给宏观 loop**：不写自定义延迟 hack/loop；资源正确关闭（closeAllConnections）让事件循环自然空转
- 案例：audits/2026-08-10-postmortem-openhands-mcp-service.md（坑 1）
