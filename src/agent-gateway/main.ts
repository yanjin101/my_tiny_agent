// =============================================================================
// src/agent-gateway/main.ts — 入口（被 bin.js 经 tsx spawn）
// CLI 形态：runCli → stdout JSON + exitCode（本地一次性委派，跑完退出，网关不常驻）
// =============================================================================

import { runCli } from "./cli.ts";

const result = await runCli(process.argv.slice(2), {});
process.stdout.write(result.out);
process.exitCode = result.exitCode;
