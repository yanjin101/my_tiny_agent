#!/usr/bin/env node
/**
 * service 全局命令入口包装器（Windows cmd / PowerShell / bash 通用）
 * 用 tsx 直接运行 TypeScript 源码，免去编译步骤（对齐 src/openhands-cli/bin.js 模式）。
 * 用法：
 *   node built-in-cli/service/bin.js start|stop|status|help --json
 * 环境变量：
 *   SERVICE_PROJECT_ROOT       项目根（缺省自动探测：本文件上溯 3 级）
 *   SERVICE_AGENT_SERVER_PY    agent-server python 解释器（未设 → 跳过该服务）
 *   SERVICE_AGENT_SERVER_CWD   agent-server 工作目录
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// 本文件位于 <项目根>/built-in-cli/service/bin.js → dir = <项目根>/built-in-cli/service
const dir = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(dir, "..", "..");

// tsx 二进制（Windows 下 npm 生成 .cmd shim；shell: true 确保可执行）
const tsxBin = join(projectRoot, "node_modules", ".bin", "tsx");

const result = spawnSync(
  tsxBin,
  [join(dir, "service-manager.ts"), ...process.argv.slice(2)],
  { stdio: "inherit", shell: true }
);

process.exit(result.status ?? 1);
