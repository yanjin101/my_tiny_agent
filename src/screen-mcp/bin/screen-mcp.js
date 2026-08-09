#!/usr/bin/env node
// src/screen-mcp/bin/screen-mcp.js — screen-mcp CLI 入口（CLI Harness 标准：help --json / JSON 输出 / ERR_XXX 错误码）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/bin/screen-mcp.js（参考源 = MYPI_REF），
//   保留 SCREEN_MCP_ROOT 设置逻辑（引擎根 env，src/index.ts cliRoot() 消费）。
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const CLI_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const HELP = {
  version: "0.1.0",
  cli: "screen-mcp",
  description: "自研 screen MCP server — Paddle 批量推理 + Win32 FFI + win OCR 双通道（替代 nuphus-mcp 桌面层）",
  commands: [
    {
      name: "help",
      description: "命令 Schema → JSON",
      params: { type: "object", properties: {} },
    },
    {
      name: "mcp",
      description: "启动 stdio MCP server（小脑工具通道主形态，14 个 screen_* 工具：11 暴露 + 3 内部原语）",
      params: { type: "object", properties: {} },
    },
    {
      name: "self-test",
      description: "闭环验证：性能（全图≤0.5s/聚焦≤1.0s/合并≤1.5s）+ 中文准确率 + 确定性原语 + 工具面覆盖",
      params: { type: "object", properties: {} },
    },
    {
      name: "perf",
      description: "性能基准：固定测试图跑感知链路，输出各环节耗时明细",
      params: { type: "object", properties: {} },
    },
    {
      name: "ffi-smoke",
      description: "Win32 FFI 冒烟：真实 koffi 直调 user32/gdi32（截图/窗口枚举/输入），不 mock",
      params: { type: "object", properties: {} },
    },
  ],
};

function out(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
}

function err(code, message) {
  out({ status: "error", code, message });
}

function runTsx(entry, args) {
  // 依赖解析：优先 CLI 源目录 node_modules，回退 cwd
  const tsxCandidates = [
    join(CLI_ROOT, "node_modules", "tsx", "dist", "cli.mjs"),
    join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"),
  ];
  const tsxCli = tsxCandidates.find((p) => existsSync(p));
  if (!tsxCli) {
    err("ERR_TSX_NOT_FOUND", "找不到 tsx（screen-mcp 目录 node_modules 缺失）——先 npm install");
    return;
  }
  const nodeBin = process.env.npm_node_execpath ?? "node";
  const child = spawn(nodeBin, [tsxCli, join(CLI_ROOT, "src", "index.ts"), entry, ...args], {
    stdio: "inherit",
    cwd: process.cwd(),
    shell: false,
    env: { ...process.env, SCREEN_MCP_ROOT: CLI_ROOT },
  });
  child.on("error", (e) => err("ERR_SCREEN_MCP_SPAWN", String(e.message)));
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "help";

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    out({ status: "ok", data: HELP });
    return;
  }

  if (cmd === "mcp" || cmd === "self-test" || cmd === "perf" || cmd === "ffi-smoke") {
    runTsx(cmd, args.slice(1));
    return;
  }

  err("ERR_SCREEN_MCP_UNKNOWN_COMMAND", `未知子命令: ${cmd}（help --json 查看）`);
}

main().catch((e) => err("ERR_SCREEN_MCP_CLI", String(e?.message ?? e)));
