// =============================================================================
// src/openhands-mcp/main.ts — 入口（被 bin.js 经 tsx spawn）
// 双形态（plan 27 / design v2，用户拍板）：
//   - CLI 形态（默认）：runCli → stdout JSON + exitCode
//   - service 形态（--http --port）：长驻 HTTP JSON API（service manager 托管 8130）——
//     POST /api/command {name,args} → {status,data}；SIGINT/SIGTERM 优雅关闭
// 环境变量：
//   OPENHANDS_STATE_DIR   状态目录（默认 {cwd}/.mypi/openhands——用户拍板，弃 computer-use 遗留命名）
//   OPENHANDS_BASE_URL    设了则用 OpenHandsTransport（真实壳，生产接入），否则 InMemory
// =============================================================================

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { runCli } from "./cli.ts";
import { startHttpApiServer } from "./http-server.ts";

const projectRoot = process.cwd();
const stateDir = process.env.OPENHANDS_STATE_DIR ?? join(projectRoot, ".mypi", "openhands");
mkdirSync(stateDir, { recursive: true });

const args = process.argv.slice(2);

if (args.includes("--http")) {
  // service 形态（长驻，service manager 托管；--port 默认 8130 = service-manager PORTS.openhandsMcp）
  const portIdx = args.indexOf("--port");
  const portRaw = portIdx !== -1 ? args[portIdx + 1] : undefined;
  const port = portRaw !== undefined ? Number(portRaw) : 8130;
  if (!Number.isFinite(port)) {
    process.stderr.write(`[openhands-mcp] --port 非法: ${portRaw}（须为数字）\n`);
    process.exitCode = 1;
  } else {
    const server = await startHttpApiServer({ port, stateDir, projectRoot });
    process.stderr.write(`[openhands-mcp] service 启动 OK port=${server.port}（service 管理生命周期）\n`);
    const shutdown = async () => {
      // 不强制 process.exit——server.close()（含 closeAllConnections）断开全部连接后，
      // 事件循环无活跃 handle 自然退出（Node 宏观 loop 机制；强制 exit 会绕过它，在
      // 异步连接拆除中触发 libuv 断言崩溃——审查 🔴-1）。exitCode 供 service manager 判定。
      await server.close();
      process.exitCode = 0;
    };
    process.on("SIGINT", () => { void shutdown(); });
    process.on("SIGTERM", () => { void shutdown(); });
  }
} else {
  // CLI 形态（默认）
  const result = await runCli(args, { stateDir, projectRoot });
  process.stdout.write(result.out);
  process.exitCode = result.exitCode;
}
