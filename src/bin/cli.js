#!/usr/bin/env node
/**
 * mytiny CLI 入口包装器（Windows cmd / PowerShell / bash 通用）
 * 用 tsx 直接运行 TypeScript 源码，免去编译步骤。
 * 安装方式（全局命令）：
 *   npm link             # 或 npm install -g .（在项目根执行）
 * 之后在任意目录终端敲 mytiny 即可启动 agent。
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// 本文件位于 <项目根>/src/bin/cli.js → dir = <项目根>/src/bin
const dir = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(dir, "..", "..");

// tsx 二进制（Windows 下 npm 生成 .cmd shim；shell: true 确保可执行）
const tsxBin = join(projectRoot, "node_modules", ".bin", "tsx");

// ?raw loader 与本文件同目录（src/bin/register-raw-text-loader.mjs）
const loaderPath = join(dir, "register-raw-text-loader.mjs").replace(/\\/g, "/");

const result = spawnSync(
  tsxBin,
  [
    "--import",
    `file:///${loaderPath}`,
    join(projectRoot, "src", "index.ts"),
    ...process.argv.slice(2),
  ],
  { stdio: "inherit", shell: true }
);

process.exit(result.status ?? 1);
