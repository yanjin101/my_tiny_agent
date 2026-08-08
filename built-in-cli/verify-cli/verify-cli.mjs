#!/usr/bin/env node
// =============================================================================
// 可移植校验: verify-cli — CLI Harness help --json 契约校验器
// 校验任何合规 CLI 的 help --json 是否满足 CLIHelpResponse 契约（src/cli-harness/types.ts）：
//   顶层无 ok() 包裹（scanner.ts 顶层 JSON.parse 直接消费）/ version/cli/description/base_dir 必填
//   / commands 数组 / params.properties 键无 -- 前缀。
// 起源：04-openhands-cli 三审 🔴-1——help 被 ok() 包裹，单测按包裹断言固化了错误实现，
//   进程级契约校验（模拟 scanner 消费路径）独立于单测，契约错当场红。
// 用法：node verify-cli.mjs <executable> [args...]（spawn: <executable> [args...] help --json）
// 退出码：0 通过 / 1 契约违规 / 2 用法错误。
// =============================================================================

import { spawnSync } from "node:child_process";

const [exe, ...cliArgs] = process.argv.slice(2);
if (!exe) {
  console.error("用法: node verify-cli.mjs <executable> [args...]");
  process.exit(2);
}

const fail = (msg) => {
  console.error(`❌ verify-cli: ${msg}`);
  process.exit(1);
};

const r = spawnSync([exe, ...cliArgs, "help", "--json"].join(" "), {
  encoding: "utf-8",
  shell: true, // Windows 下 npm bin 是 .cmd shim，需 shell 执行
  timeout: 30_000,
});

if (r.status !== 0) {
  fail(`CLI 退出码 ${r.status}\n${r.stderr ?? ""}`);
}

let help;
try {
  help = JSON.parse(r.stdout);
} catch {
  fail(`help --json 输出不是合法 JSON: ${(r.stdout ?? "").slice(0, 200)}`);
}

// 顶层契约（scanner.ts 顶层 JSON.parse as CLIHelpResponse，无剥壳）
if ("status" in help) {
  fail(`help 输出被 ok() 包裹（含 status 键）——scanner 顶层解析拿不到字段，必须顶层 CLIHelpResponse`);
}
for (const key of ["version", "cli", "description", "base_dir"]) {
  if (typeof help[key] !== "string" || help[key].length === 0) {
    fail(`${key} 应为非空字符串（scanner 消费必填）`);
  }
}
if (!Array.isArray(help.commands)) {
  fail(`commands 应为数组`);
}

// 命令表契约
for (const c of help.commands) {
  if (typeof c.name !== "string" || c.name.length === 0) fail(`命令缺 name`);
  if (typeof c.description !== "string") fail(`命令 ${c.name} 缺 description`);
  if (c.params === undefined) continue; // params 可选
  if (typeof c.params !== "object" || c.params === null) fail(`命令 ${c.name} params 应为对象`);
  const props = c.params.properties;
  if (props === undefined) continue;
  if (typeof props !== "object" || props === null) fail(`命令 ${c.name} params.properties 应为对象`);
  for (const k of Object.keys(props)) {
    if (k.startsWith("--")) fail(`命令 ${c.name} params.properties 键 "${k}" 带 -- 前缀（JSON Schema 键名契约）`);
  }
}

console.log(`✅ verify-cli: ${help.cli} help --json 契约通过（顶层 CLIHelpResponse / ${help.commands.length} 命令 / params 键无 --）`);
