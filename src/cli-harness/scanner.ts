/**
 * CLI Harness 扫描器
 *
 * 扫描注册的 CLI 路径，通过调用 help --json 自动发现子命令。
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CLICommand, ToolCLI, CLIHelpResponse } from "./types.ts";

const exec = promisify(execFile);

/** 扫描配置 */
export interface ScannerConfig {
  /** CLI 可执行路径或 npm bin 名称 */
  executable: string;
  /** 显示名称（可选，默认从 help 读取） */
  label?: string;
  /** 工作目录 */
  cwd?: string;
}

/** 调用 CLI help --json 并解析 */
async function fetchHelp(
  executable: string,
  cwd?: string,
): Promise<CLIHelpResponse> {
  const { stdout } = await exec(executable, ["help", "--json"], {
    cwd,
    timeout: 10_000,
  });
  return JSON.parse(stdout) as CLIHelpResponse;
}

/** 扫描一个 CLI，返回 ToolCLI 实例 */
export async function scan(config: ScannerConfig): Promise<ToolCLI> {
  const help = await fetchHelp(config.executable, config.cwd);
  return {
    name: config.label ?? help.cli,
    path: config.executable,
    baseDir: help.base_dir,
    commands: help.commands,
  };
}

/** 批量扫描多个 CLI */
export async function scanAll(configs: ScannerConfig[]): Promise<ToolCLI[]> {
  return await Promise.all(configs.map(scan));
}
