import { spawn } from "node:child_process";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import { getShellEnv } from "../../helpers/bash-env.ts";
import desc from "../../docs/bash.md?raw";

/**
 * 通过 Git Bash 直接执行命令（spawn，不走 cmd.exe）
 * 避免 cmd.exe 的 GBK 编码问题和引号解析差异
 */
function bashExec(command: string, timeout: number): Promise<string> {
  const { shellPath } = getShellEnv();
  return new Promise((resolve, reject) => {
    const child = spawn(shellPath, ["-c", command], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0", // 防止 git 弹认证框
      },
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeout);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`命令超时（${timeout / 1000}秒）:\n${stdout}${stderr}`));
        return;
      }
      if (code !== 0) {
        reject(Object.assign(new Error(`退出码: ${code}`), { stdout, stderr, status: code }));
        return;
      }
      resolve(stdout || stderr || "(命令执行完成，无输出)");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

interface BashArgs {
  command: string;
  timeout?: number;
}

export const bashTool: Tool<BashArgs, string> = {
  name: "bash",
  description: "执行 shell 命令。详细用法见 bash.md",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "要执行的 shell 命令" },
      timeout: { type: "number", description: "超时秒数（可选，默认 30）" },
    },
    required: ["command"],
  },
  capabilities: { scope: "system", latency: "slow", requiresConfirmation: true },
  async execute(args, _ctx: ToolCallContext) {
    const command = args.command;
    const timeout = typeof args.timeout === "number" ? args.timeout * 1000 : 30_000;
    try {
      const stdout = await bashExec(command, timeout);
      return { data: stdout || "(命令执行完成，无输出)", isError: false };
    } catch (err: unknown) {
      const error = err as { message?: string; stdout?: string; stderr?: string; status?: number };
      const stderr = error.stderr || "";
      const stdout = error.stdout || "";
      const parts: string[] = [];
      if (stdout) parts.push(stdout);
      if (stderr) parts.push(stderr);
      if (error.message) parts.push(`错误: ${error.message}`);
      if (error.status !== undefined) parts.push(`退出码: ${error.status}`);
      return { data: parts.join("\n") || `命令执行失败: ${error.message || "未知错误"}`, isError: true };
    }
  },
};
