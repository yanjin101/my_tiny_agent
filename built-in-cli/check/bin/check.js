#!/usr/bin/env node
// =============================================================================
// 可移植项目规范检查 CLI 入口（纯 JS，供 tsx / node 运行）
// 用法: check [--json] [--strict] [--root <path>] [--config <path>]
//       check help --json
// =============================================================================

import { runChecks, listChecks } from "../src/runner.ts";

const args = process.argv.slice(2);

// help --json（CLI Harness 标准）
if (args.includes("help") || args.includes("--help")) {
  const help = {
    name: "check",
    description: "可移植项目规范检查 CLI",
    commands: [
      { name: "check", description: "运行全部检查", params: {
        "--json": "JSON 输出",
        "--strict": "有 error 时退出码 1",
        "--root <path>": "指定项目根目录",
        "--config <path>": "指定配置文件",
        "--checks <n1,n2>": "只运行指定检查项（逗号分隔，如 root-directory-whitelist,doc-completeness）",
      }},
      { name: "list", description: "列出所有检查项（名称/自述/启用状态），agent 可用它了解每个 check 是做什么的", params: {
        "--json": "JSON 输出",
        "--root <path>": "指定项目根目录",
        "--config <path>": "指定配置文件",
      }},
    ],
  };
  console.log(JSON.stringify(args.includes("--json") ? { status: "ok", data: help } : help));
  process.exit(0);
}

// 解析参数
function parseArg(name) {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const options = {
  strict: args.includes("--strict"),
  json: args.includes("--json"),
  root: parseArg("--root"),
  config: parseArg("--config"),
  checks: parseArg("--checks")?.split(",").map((s) => s.trim()).filter(Boolean),
};

// list：列出所有检查项（CLI 确定性契约，agent 通过它了解 check 检查什么）
if (args.includes("list")) {
  const checks = listChecks(options);
  if (options.json) {
    console.log(JSON.stringify({ status: "ok", data: { checks } }));
  } else {
    for (const c of checks) {
      console.log(`${c.enabled ? "[on] " : "[off]"} ${c.name} — ${c.description}`);
    }
  }
  process.exit(0);
}

runChecks(options).catch((err) => {
  console.error(`[Fatal] check 执行失败: ${err.message}`);
  process.exit(1);
});
