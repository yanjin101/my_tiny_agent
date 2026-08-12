// =============================================================================
// src/openhands-mcp/cli.ts — 控制面 CLI 主逻辑（纯逻辑，可测试）
// 移植自参考源 openhand_service/cli.ts（参考源 = MYPI_REF），适配：
//   - 门面签名 03 修正（createOpenHandsClient({dir, workflowRef?, transport?})，无 allowPrefixes）
//   - spawn/mcp-config/readWorkflowVersion 完全裁剪（tool-service 未移植外设，用户拍板）
//   - 命令分发 = 注册表（开闭原则，无 if (cmd ===) 链）
//   - help --json 契约对齐 cli-harness scanner（version/base_dir + params 键无 --）
// =============================================================================

import { createOpenHandsClient, OpenHandsTransport } from "../openhands-client/index.ts";
import type { OpenHandsClient } from "../openhands-client/index.ts";
import { buildRegistry } from "./registry.ts";
import { buildHelpData } from "./commands/help.ts";
import { err } from "./output.ts";
import type { CliOptions, CliResult, CommandResult } from "./types.ts";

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
          (e as { code?: string }).code = "ERR_OPENHANDS_MCP_INVALID_PARAMS";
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
        // 无值 flag = 键存在但无值（本项目命令参数均需值，无 boolean flag；undefined 让 handler 的 ?? fallback 生效）
        flags[key] = undefined;
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

/** 组装 client（可插拔 transport：OPENHANDS_BASE_URL → OpenHandsTransport 真实壳，否则 InMemory 骨架/测试）。
 *  export：http-server 的 goal 会话级 client 特判复用（plan 32，goal-session.ts）——CLI 模式仍是内部调用。 */
export function makeClient(options: CliOptions): OpenHandsClient {
  if (options.clientFactory !== undefined) {
    return options.clientFactory({ dir: options.stateDir, workflowRef: null });
  }
  const baseUrl = process.env.OPENHANDS_BASE_URL;
  const transport =
    baseUrl !== undefined && baseUrl.length > 0
      ? new OpenHandsTransport({
          baseUrl,
          workspacePath: options.projectRoot ?? process.cwd(),
          acpCommand: ["kimi", "acp"],
        })
      : undefined;
  return createOpenHandsClient({
    dir: options.stateDir,
    ...(transport !== undefined ? { transport } : {}),
  });
}

/** 主逻辑：命令查表 → 执行 → 结构化结果（CLI 与 HTTP 共享，零逻辑分叉）。
 *  handler 经 ok()/err() 返回 {exitCode, out(JSON 字符串)}——解析回结构化对象给两个入口消费；
 *  makeClient + close 在此完成（client 是 call 级：命令完成即释放 transport——04 三审 🔴-2）。 */
export async function runCommand(
  name: string,
  flags: Record<string, string | undefined>,
  positionals: string[],
  options: CliOptions,
): Promise<CommandResult> {
  const log = options.log ?? ((msg: string) => process.stderr.write(msg + "\n"));
  const registry = buildRegistry(options);
  const entry = registry.get(name);
  if (entry === undefined) {
    return { status: "error", code: "ERR_OPENHANDS_MCP_UNKNOWN_CMD", message: `未知命令: ${name}（help 查看命令表）` };
  }

  try {
    const client = makeClient(options);
    const ctx = { positionals, flags, client, log };
    try {
      const result = await entry.handler(ctx);
      return JSON.parse(result.out) as CommandResult;
    } finally {
      // client 是 call 级：命令完成即释放 transport 连接（WS keep-alive 否则挂住进程——04 三审 🔴-2）
      await client.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code =
      e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_OPENHANDS_MCP";
    return { status: "error", code, message };
  }
}

/** CLI 入口：解析参数 → runCommand → JSON 输出（exitCode + out；help 别名特判保留在此） */
export async function runCli(args: string[], options: CliOptions): Promise<CliResult> {
  const cmd = args[0] ?? "help";

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    // help --json = 顶层 CLIHelpResponse（scanner.ts 顶层 JSON.parse 直接消费，不走 ok() 包裹——04 三审 🔴-1 修正）
    const help = buildHelpData([...buildRegistry(options).values()], options);
    return { exitCode: 0, out: JSON.stringify(help, null, 2) + "\n" };
  }

  let positionals: string[];
  let flags: Record<string, string | undefined>;
  try {
    ({ positionals, flags } = parseArgs(args.slice(1)));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code =
      e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : "ERR_OPENHANDS_MCP";
    return err(code, message);
  }

  const result = await runCommand(cmd, flags, positionals, options);
  return result.status === "ok"
    ? { exitCode: 0, out: JSON.stringify({ status: "ok", data: result.data }, null, 2) + "\n" }
    : { exitCode: 1, out: JSON.stringify({ status: "error", code: result.code, message: result.message }, null, 2) + "\n" };
}
