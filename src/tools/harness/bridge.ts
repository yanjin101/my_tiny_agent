/**
 * CLI Harness → mypi Tool 桥接
 *
 * 将符合 CLI Harness 标准的 CLI 包装为 mypi 的 Tool<A,O>，
 * 自动注册到 ToolRegistry。
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Tool } from "../types/tool.ts";
import type { ToolSchema } from "../types/schema.ts";
import type { ToolCLI, CLICommand, CLIResponse } from "../../cli-harness/types.ts";
import { type ScannerConfig, scan } from "../../cli-harness/scanner.ts";

const exec = promisify(execFile);

/** CLI 参数 Schema → mypi ToolSchema */
function toToolSchema(cmd: CLICommand): ToolSchema {
  const props: ToolSchema["properties"] = {};
  const required: string[] = [];

  if (cmd.params) {
    for (const [key, param] of Object.entries(cmd.params)) {
      props[key] = {
        type: param.type,
        description: param.description ?? "",
        default: param.default,
      };
      if (param.required) {
        required.push(key);
      }
    }
  }

  return {
    type: "object",
    properties: props,
    required: required.length > 0 ? required : undefined,
  };
}

/** 调用 CLI <cmd> --json '<args>' */
async function callCLI(
  executable: string,
  cmd: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const jsonArg = JSON.stringify(args);
  const { stdout, stderr } = await exec(executable, [cmd, "--json", jsonArg], {
    timeout: 30_000,
  });

  const result = JSON.parse(stdout) as CLIResponse;
  if (result.status === "error") {
    throw new Error(`[${result.code}] ${result.message}`);
  }
  return result.data;
}

/** 为一个 CLI 命令生成 Tool<A,O> */
function buildTool(cli: ToolCLI, cmd: CLICommand): Tool {
  return {
    name: `${cli.name}_${cmd.name}`,
    description: cmd.description,
    parameters: toToolSchema(cmd),
    async execute(args) {
      const data = await callCLI(cli.path, cmd.name, args);
      return {
        content: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      };
    },
  };
}

/** 从配置扫描并生成所有 Tool */
export async function registerFromConfig(
  configs: ScannerConfig[],
): Promise<Tool[]> {
  const clis = await Promise.all(configs.map(scan));
  return clis.flatMap((cli) => cli.commands.map((cmd) => buildTool(cli, cmd)));
}
