// =============================================================================
// src/screen-tools/entry.ts — screen 工具服务进程入口（MCP stdio）
// 移植自参考源 openhand_service/tools/entry.ts（参考源 = MYPI_REF），保留逻辑。
// 用途：被 openhands-client（tool-service.ts）spawn 为独立子进程——小脑经壳
//   mcpServers 转发连接本进程的 stdin/stdout（MCP over stdio）。
// stdout 只走协议（server.ts），日志走 stderr。
// =============================================================================

import { startScreenToolService } from "./index.ts";

const { server, bridge } = await startScreenToolService({});

// 进程管控（arch-loop 教训：清理程序化）：工具服务被 openhands-client 显式 stop
// （taskkill /T /F），此处信号处理兜底（防孤儿）。
process.on("SIGINT", () => {
  bridge.close();
  server.close();
  process.exit(0);
});
process.on("SIGTERM", () => {
  bridge.close();
  server.close();
  process.exit(0);
});

// 防未捕获异常静默退出（MCP 协议异常在 server.ts 内已结构化返回）
process.on("uncaughtException", (e) => {
  process.stderr.write(`[screen-tools-entry] uncaught: ${e?.stack ?? String(e)}\n`);
});
