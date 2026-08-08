#!/usr/bin/env node
/**
 * mypi CLI 入口包装器
 * 使用 tsx 直接运行 TypeScript 源码，免去编译步骤
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
const result = spawnSync(
  join(dir, "..", "node_modules", ".bin", "tsx"),
  [
    "--import", "file:///" + join(dir, "register-raw-text-loader.mjs").replace(/\\/g, "/"),
    join(dir, "..", "src", "index.ts"),
    ...process.argv.slice(2)
  ],
  { stdio: "inherit", shell: true }
);
process.exit(result.status ?? 1);
