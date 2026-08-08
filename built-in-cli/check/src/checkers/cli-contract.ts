// =============================================================================
// 可移植 check: cli-contract — 注册 CLI 的 help --json 契约校验（CLI Harness）
// 语义：scanner.ts 顶层 JSON.parse(stdout) as CLIHelpResponse 直接消费——合规 CLI 的
//   help --json 必须顶层输出（无 ok() 包裹）+ version/cli/description/base_dir 必填
//   + commands 数组 + params.properties 键无 -- 前缀。契约错 = scanner 拿不到字段。
// 配置：checks.cliContract.clis = [{ exe, args?: string[] }]（spawn: exe args help --json，cwd=rootDir）
//   未配置 clis → 跳过（可移植：其他项目可用 check 引擎做纯静态检查）。
// 起源：04-openhands-cli 三审 🔴-1——help 被 ok() 包裹，单测按包裹断言固化了错误实现；
//   契约校验并入 check 统一入口（2026-08-09 用户拍板，取代独立 verify-cli 工具）。
// =============================================================================

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

export interface CliUnderTest {
  exe: string;
  args?: string[];
}

/** 校验单个 CLI 的 help --json 契约。返回 { ok, message }；cwd 决定相对路径解析（args 用项目相对路径）。 */
export function validateCliHelp(exe: string, args: string[], cwd: string): { ok: boolean; message: string } {
  // Windows 下 PATH 命令（tsx 等 .cmd shim，无路径无扩展名）需 shell 执行；真实可执行文件（node.exe/含路径）直接 spawn（args 数组安全，exe 含空格不拆碎）
  const needsShell = process.platform === "win32" && !/[/\\]/.test(exe) && !exe.endsWith(".exe");
  const r = needsShell
    ? spawnSync([exe, ...args, "help", "--json"].join(" "), { encoding: "utf-8", shell: true, cwd, timeout: 30_000 })
    : spawnSync(exe, [...args, "help", "--json"], { encoding: "utf-8", cwd, timeout: 30_000 });
  if (r.status !== 0) {
    return { ok: false, message: `CLI 退出码 ${r.status}: ${(r.stderr ?? "").slice(0, 200)}` };
  }

  let help: Record<string, unknown>;
  try {
    help = JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    return { ok: false, message: `help --json 输出不是合法 JSON: ${(r.stdout ?? "").slice(0, 200)}` };
  }

  // 顶层契约（scanner.ts 顶层 JSON.parse as CLIHelpResponse，无剥壳）
  if ("status" in help) {
    return { ok: false, message: "help 输出被 ok() 包裹（含 status 键）——scanner 顶层解析拿不到字段，必须顶层 CLIHelpResponse" };
  }
  for (const key of ["version", "cli", "description", "base_dir"]) {
    if (typeof help[key] !== "string" || (help[key] as string).length === 0) {
      return { ok: false, message: `${key} 应为非空字符串（scanner 消费必填）` };
    }
  }
  if (!Array.isArray(help.commands)) {
    return { ok: false, message: "commands 应为数组" };
  }

  // 命令表契约
  for (const c of help.commands as Array<Record<string, unknown>>) {
    if (typeof c.name !== "string" || (c.name as string).length === 0) {
      return { ok: false, message: "命令缺 name" };
    }
    const params = c.params as Record<string, unknown> | undefined;
    if (params === undefined || typeof params !== "object") continue; // params 可选
    const props = params.properties as Record<string, unknown> | undefined;
    if (props === undefined || typeof props !== "object") continue;
    for (const k of Object.keys(props)) {
      if (k.startsWith("--")) {
        return { ok: false, message: `命令 ${String(c.name)} params.properties 键 "${k}" 带 -- 前缀（JSON Schema 键名契约）` };
      }
    }
  }

  return { ok: true, message: `${String(help.cli)} help --json 契约通过（${(help.commands as unknown[]).length} 命令）` };
}

export const cliContractChecker: Checker = {
  name: "cli-contract",
  description: "注册 CLI 的 help --json 必须满足 CLIHelpResponse 契约（scanner 直接消费）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.cliContract;
    if (!cfg.enabled || (cfg.clis ?? []).length === 0) {
      return { name: "cli-contract", passed: true, diagnostics: [] }; // 未配置 → 跳过（可移植）
    }
    const severity = cfg.severity === "warning" ? "warning" : "error";
    for (const cli of cfg.clis) {
      const args = cli.args ?? [];
      const { ok, message } = validateCliHelp(cli.exe, args, rootDir);
      if (!ok) {
        diagnostics.push({
          code: "CLI_CONTRACT_VIOLATION",
          severity,
          message: `CLI ${cli.exe} ${args.join(" ")} help --json 契约违规: ${message}`,
          sourcePath: join(rootDir, cli.exe),
          docRef: "built-in-cli/check/README.md（cli-contract 检查项流程）",
        });
      }
    }
    return {
      name: "cli-contract",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};
