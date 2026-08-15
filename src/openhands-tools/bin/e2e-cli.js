#!/usr/bin/env node
/**
 * mytiny-e2e 全局命令入口包装器（Windows cmd / PowerShell / bash 通用）
 * 用 tsx 直接运行 TypeScript 源码，免去编译步骤（对齐 src/bin/cli.js mytiny 模式）。
 * 安装方式（全局命令）：
 *   npm run setup    # 在项目根执行（npm install && npm link）
 * 之后在任意目录终端敲 mytiny-e2e 即可操控 e2e 观测（spawn/observe/events/intervene/result/steer）。
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// 本文件位于 <项目根>/src/openhands-tools/bin → dir = <项目根>/src/openhands-tools/bin
const dir = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(dir, "..", "..", "..");

// tsx 二进制（Windows 下 npm 生成 .cmd shim；shell: true 确保可执行）
const tsxBin = join(projectRoot, "node_modules", ".bin", "tsx");

const result = spawnSync(
  tsxBin,
  [join(projectRoot, "src", "openhands-tools", "e2e-cli.ts"), ...process.argv.slice(2)],
  { stdio: "inherit", shell: true },
);

process.exit(result.status ?? 1);
