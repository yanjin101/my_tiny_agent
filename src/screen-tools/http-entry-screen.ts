// =============================================================================
// src/screen-tools/http-entry-screen.ts — screen-tools http 长驻进程入口
// 移植自参考源 openhand_service/tools/http-entry-screen.ts（参考源 = MYPI_REF），
//   保留逻辑。形态：service 拉起的 http 长驻 MCP server（替代 stdio entry.ts——
//   stdio 由 kimi spawn 导致孤儿，坑 51-55）。kimi 会话经壳 mcpServers 的 url
//   连接本进程。
// 用法：node tsx <本文件> --port <port>
// 进程生命周期由 service 管理（pid 文件 + taskkill /T）；信号处理兜底（防孤儿）。
// =============================================================================

import { startScreenToolServiceHttp } from "./index.ts";

// CLI 参数
const args = process.argv.slice(2);
const argVal = (n: string, d: string): string => {
  const i = args.indexOf(n);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const PORT = Number(argVal("--port", "8123"));

const { server, bridge } = await startScreenToolServiceHttp({ port: PORT });

console.error(`[screen-tools-http] 启动 OK port=${server.port}（service 管理生命周期）`);

// 信号兜底（防孤儿，坑 51）：service stop 的 taskkill /T 是主路径，此处兜底
process.on("SIGINT", async () => {
  bridge.close();
  await server.close();
  process.exit(0);
});
process.on("SIGTERM", async () => {
  bridge.close();
  await server.close();
  process.exit(0);
});
process.on("uncaughtException", (e) => {
  process.stderr.write(`[screen-tools-http] uncaught: ${e?.stack ?? String(e)}\n`);
});
