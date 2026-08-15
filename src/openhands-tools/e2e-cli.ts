// =============================================================================
// src/openhands-tools/e2e-cli.ts — 主 agent e2e 操作 CLI（CLI Harness 标准）
// 统一主 agent e2e 操作双通道：MCP（e2e-mcp 8126，会话内）+ CLI（本文件，脚本/审计/非会话）。
// 6 命令与 e2e-mcp TOOLS 一一对应；**CLI = e2e-mcp 8126 的 HTTP 客户端**（JSON-RPC tools/call——
// 服务进程持有全部 env（OH_BRAIN_MCP_CONFIG 等）+ 会话 registry，CLI 零本地 env 依赖，与 MCP
// 共享会话状态；用户拍板：e2e 操作统一 CLI + MCP，workflow skill 保留知识文档不强制）。
// 输出：help --json（CLIHelpResponse 契约，scanner 消费）/ 命令 JSON（{status:"ok"|"error"} + ERR_XXX）。
// =============================================================================

import http from "node:http";
import type { CLIHelpResponse, ParamSchema } from "../cli-harness/types.ts";

const VERSION = "1.0";
const CLI_NAME = "mytiny-e2e";
const E2E_MCP_PORT = Number(process.env.E2E_MCP_PORT ?? 8126);

/** JSON-RPC tools/call → e2e-mcp 8126（无状态 streamable-http；agent:false 防连接池 400 交替——实测） */
function mcpCall(tool: string, args: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } });
    const req = http.request(
      { hostname: "127.0.0.1", port: E2E_MCP_PORT, path: "/mcp", method: "POST", agent: false, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" } },
      (r) => {
        let d = "";
        r.on("data", (c) => (d += c));
        r.on("end", () => {
          const m = d.match(/data: (\{.*\})/m);
          try {
            const j = JSON.parse(m ? m[1] : d);
            const text = j.result?.content?.[0]?.text;
            if (text !== undefined) {
              resolve(JSON.parse(text));
            } else {
              reject(Object.assign(new Error(String(j.error?.message ?? JSON.stringify(j.error))), { code: "ERR_E2E_CLI_MCP" }));
            }
          } catch (e) {
            reject(e instanceof Error ? e : new Error(String(e)));
          }
        });
      },
    );
    req.on("error", (e) => reject(Object.assign(e, { code: "ERR_E2E_CLI_CONNECT", message: `连不上 e2e-mcp ${E2E_MCP_PORT}：${e.message}` })));
    req.write(body);
    req.end();
  });
}

/** 命令描述（与 e2e-mcp TOOLS 同源——spawn/observe/events/intervene/result/steer） */
interface CliCommandDef {
  name: string;
  description: string;
  params: Record<string, { type: string; description: string; required?: boolean }>;
}

const COMMANDS: CliCommandDef[] = [
  {
    name: "spawn",
    description: "建大脑会话给 goal（观测起点）：注入闭环指令，普通会话纯注入驱动。参数：--goal <任务描述> --acceptance <验收标准> [--workDir <工作目录>] [--mode reuse|new]。返回大脑会话 id。",
    params: {
      goal: { type: "string", description: "任务描述（必填）", required: true },
      acceptance: { type: "string", description: "验收标准（必填，如 errHits 非空）", required: true },
      workDir: { type: "string", description: "工作目录（默认项目根）" },
      mode: { type: "string", description: "会话模式：reuse 复用既有（默认）/ new 强制新建" },
    },
  },
  {
    name: "observe",
    description: "大脑闭环进度快照（观测，无副作用）：execution_status/阶段。参数：--goalId <会话id>（可选，默认最近大脑会话）。返回 {status}。",
    params: { goalId: { type: "string", description: "大脑会话 id（默认最近）" } },
  },
  {
    name: "events",
    description: "大脑闭环事件流（观测，无副作用）：壳事件 API，决策过程审计。参数：--goalId <会话id> [--after <游标>] [--limit <数量>]。",
    params: {
      goalId: { type: "string", description: "大脑会话 id（默认最近）" },
      after: { type: "number", description: "增量游标" },
      limit: { type: "number", description: "事件数量（默认 50）" },
    },
  },
  {
    name: "intervene",
    description: "仅用户叫停时终止大脑闭环：--action stop_goal|abort|finish [--reason <原因>]。stop_goal = 命令链（goal stop + 注入收尾 + 状态核对）。",
    params: {
      action: { type: "string", description: "stop_goal/abort/finish（必填）", required: true },
      reason: { type: "string", description: "原因（可选）" },
    },
  },
  {
    name: "result",
    description: "大脑闭环最终结论（程序判定）：final_response + errHits 确定性验收 + 复盘确认。参数：--goalId <会话id>（可选）。返回 {conclusion, errHits, completed, err_hits_parsed, review_confirmed}。",
    params: { goalId: { type: "string", description: "大脑会话 id（默认最近）" } },
  },
  {
    name: "steer",
    description: "大脑外部注入（纠偏，run=false 纯入队不打断）：--content <纠偏消息> [--goalId <会话id>]。消息不进 brain_link hook 队列（防洗脑）。",
    params: {
      content: { type: "string", description: "纠偏消息（必填）", required: true },
      goalId: { type: "string", description: "大脑会话 id（默认最近）" },
    },
  },
];

/** 解析参数：--flag value / --json '{"k":"v"}' → flags；其余 → positionals（对齐 openhands-mcp parseArgs） */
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
          throw new Error("ERR_E2E_CLI_INVALID_JSON: --json 参数非法 JSON");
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

/** help --json（CLIHelpResponse 契约） */
function buildHelp(baseDir: string): CLIHelpResponse {
  return {
    version: VERSION,
    cli: CLI_NAME,
    description: "主 agent e2e 操作 CLI——spawn/observe/events/intervene/result/steer（与 e2e-mcp MCP 工具一一对应，复用 handleCall 零逻辑分叉；不依赖 workflow 文档模板）。主 agent e2e 操作统一 CLI + MCP 双通道（用户拍板）。",
    base_dir: baseDir,
    commands: COMMANDS.map((c) => ({
      name: c.name,
      description: c.description,
      // CLICommand.params = 参数名 → ParamSchema 映射（原实现错位成 {type/properties/required} 对象——修 typecheck）
      params: Object.fromEntries(
        Object.entries(c.params).map(([k, v]) => [
          k,
          {
            type: v.type as ParamSchema["type"],
            description: v.description,
            ...(v.required !== undefined ? { required: v.required } : {}),
          } satisfies ParamSchema,
        ]),
      ),
    })),
  };
}

/** 主逻辑：help/命令分发 → handleCall → 结构化结果 */
export async function runCli(args: string[], options: { baseDir?: string } = {}): Promise<{ out: string; exitCode: number }> {
  const baseDir = options.baseDir ?? process.cwd();
  if (args.length === 0 || args[0] === "help") {
    return { out: JSON.stringify(buildHelp(baseDir), null, 2), exitCode: 0 };
  }
  const cmdName = args[0]!;
  const def = COMMANDS.find((c) => c.name === cmdName);
  if (!def) {
    return { out: JSON.stringify({ status: "error", code: "ERR_E2E_CLI_UNKNOWN_CMD", message: `未知命令: ${cmdName}（mytiny-e2e help 查看命令表）` }), exitCode: 1 };
  }
  const { flags } = parseArgs(args.slice(1));
  // 必填校验（def.params 里 required=true 且 flags 无值）
  const missingNames = Object.entries(def.params)
    .filter(([k, v]) => v.required && flags[k] === undefined)
    .map(([k]) => k);
  if (missingNames.length > 0) {
    return {
      out: JSON.stringify({ status: "error", code: "ERR_E2E_CLI_MISSING_PARAM", message: `${cmdName}: 缺少必填参数 ${missingNames.join(", ")}` }),
      exitCode: 1,
    };
  }
  // 组装 handleCall 参数（tool 名 = e2e_<cmd>；去掉 CLI 专属）
  const toolName = `e2e_${cmdName}`;
  const argsForTool: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(def.params)) {
    const val = flags[k];
    if (val !== undefined) {
      argsForTool[k] = k === "limit" || k === "after" ? Number(val) : val;
    }
  }
  try {
    const result = await mcpCall(toolName, argsForTool);
    return { out: JSON.stringify({ status: "ok", data: result }, null, 2), exitCode: 0 };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string }).code ?? "ERR_E2E_CLI_CALL";
    return { out: JSON.stringify({ status: "error", code, message: msg }), exitCode: 1 };
  }
}

/** CLI 入口（bin.js 经 tsx spawn） */
export async function main(): Promise<void> {
  const result = await runCli(process.argv.slice(2));
  process.stdout.write(result.out + "\n");
  process.exitCode = result.exitCode;
}

if (import.meta.main) {
  void main();
}
