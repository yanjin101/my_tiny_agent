// =============================================================================
// src/openhands-cli/main.ts — 控制面 CLI 入口（被 bin.js 经 tsx spawn）
// 环境变量：
//   OPENHANDS_STATE_DIR   状态目录（默认 {cwd}/.mypi/openhands——2026-08-08 用户拍板，弃 computer-use 遗留命名）
//   OPENHANDS_BASE_URL    设了则用 OpenHandsTransport（真实壳，生产接入），否则 InMemory
// =============================================================================

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { runCli } from "./cli.ts";

const projectRoot = process.cwd();
const stateDir = process.env.OPENHANDS_STATE_DIR ?? join(projectRoot, ".mypi", "openhands");
mkdirSync(stateDir, { recursive: true });

const args = process.argv.slice(2);
const result = await runCli(args, { stateDir, projectRoot });

process.stdout.write(result.out);
process.exitCode = result.exitCode;
