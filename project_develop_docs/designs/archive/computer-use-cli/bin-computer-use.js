#!/usr/bin/env node
/**
 * mypi 本体 control-use 控制面 CLI（openhands-client）
 * 主 agent（大脑）经此 CLI 操控被管会话（design §4 控制面 API 形态：CLI 壳）。
 * 命令：help / run / resume / pause / status / abort / confirm / cleanup。
 * 注意：与 built-in-cli/computer-use/bin/computer-use.js（kimi 插件旧引擎 CLI）不同——
 *   本入口是 mypi 本体能力（src/openhands-client/），插件版在 built-in-cli/ 下。
 * 用法：node bin/computer-use.js run --workflow <f> | status | cleanup ...
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
const result = spawnSync(
  join(dir, "..", "node_modules", ".bin", "tsx"),
  [
    "--import", "file:///" + join(dir, "register-raw-text-loader.mjs").replace(/\\/g, "/"),
    join(dir, "..", "src", "openhands-client", "cli-main.ts"),
    ...process.argv.slice(2)
  ],
  { stdio: "inherit", shell: true }
);
process.exit(result.status ?? 1);
