// =============================================================================
// src/workflow/cli.ts — CLI 主逻辑（纯逻辑，可测试）
//   - 命令分发 = 注册表（开闭原则，无 if (cmd ===) 链）
//   - help --json 契约对齐 cli-harness scanner（顶层 CLIHelpResponse，不走 ok() 包裹）
//   - 参数解析：--flag value / --json '{"k":"v"}'（键无 --）→ flags；其余 → positionals
// 委派通道：同进程 capability 服务（ctx.capabilities.delegate），测试注入 delegate。
// =============================================================================

import { join } from "node:path";

import { DEFAULT_WORKFLOWS_DIR } from "./workflow-loader.ts";
import { buildRegistry } from "./registry.ts";
import { buildHelpData } from "./commands/help.ts";
import { err } from "./output.ts";
import { WORKFLOW_ERROR_CODES, WORKFLOW_ERROR, WORKFLOW_UNKNOWN_CMD, type CliCommand, type CliContext, type CliOptions, type CliResult, type CommandResult } from "./types.ts";

/** 解析参数：--flag value / --flag（boolean）/ --json '{"k":"v"}'（键无 --）→ flags；其余 → positionals */
function parseArgs(args: string[]): { positionals: string[]; flags: Record<string, string | undefined> } {
  const positionals: string[] = [];
  const flags: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (key === "json") {
        const raw = next ?? "{}";
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          const e = new Error("--json 参数非法 JSON");
          (e as { code?: string }).code = WORKFLOW_ERROR_CODES.INVALID_PARAMS;
          throw e;
        }
        for (const [k, v] of Object.entries(parsed)) {
          if (v !== undefined) flags[k] = String(v);
        }
        i++;
        continue;
      }
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = undefined;
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

/** 主逻辑：命令查表 → 执行 → 结构化结果（CLI 与将来 HTTP 共享，零逻辑分叉） */
export async function dispatchCommand(
  name: string,
  flags: Record<string, string | undefined>,
  positionals: string[],
  options: CliOptions,
): Promise<CommandResult> {
  const log = options.log ?? ((msg: string) => process.stderr.write(msg + "\n"));
  const registry = buildRegistry();
  const entry = registry.get(name);
  if (entry === undefined) {
    return { status: "error", code: WORKFLOW_UNKNOWN_CMD, message: `未知命令: ${name}（help 查看命令表）` };
  }

  try {
    const ctx: CliContext = {
      positionals,
      flags,
      workflowDir: options.workflowDir ?? DEFAULT_WORKFLOWS_DIR,
      stateDir: options.stateDir ?? join(process.cwd(), ".mypi", "workflow"),
      delegate: options.delegate,
      loadCapability: options.loadCapability,
      log,
    };
    const result = await entry.handler(ctx);
    return JSON.parse(result.out) as CommandResult;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : WORKFLOW_ERROR;
    return { status: "error", code, message };
  }
}

/** CLI 入口：解析参数 → dispatchCommand → JSON 输出（exitCode + out；help 别名特判保留在此） */
export async function runCli(args: string[], options: CliOptions): Promise<CliResult> {
  const cmd = args[0] ?? "help";

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    // help --json = 顶层 CLIHelpResponse（scanner 顶层 JSON.parse 直接消费，不走 ok() 包裹）
    const help = buildHelpData([...buildRegistry().values()], options);
    return { exitCode: 0, out: JSON.stringify(help, null, 2) + "\n" };
  }

  let positionals: string[];
  let flags: Record<string, string | undefined>;
  try {
    ({ positionals, flags } = parseArgs(args.slice(1)));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : WORKFLOW_ERROR;
    return err(code, message);
  }

  const result = await dispatchCommand(cmd, flags, positionals, options);
  return result.status === "ok"
    ? { exitCode: 0, out: JSON.stringify({ status: "ok", data: result.data }, null, 2) + "\n" }
    : { exitCode: 1, out: JSON.stringify(result, null, 2) + "\n" };
}
