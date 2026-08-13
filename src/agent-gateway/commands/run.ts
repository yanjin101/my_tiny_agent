// =============================================================================
// src/agent-gateway/commands/run.ts — 委派执行命令
// 加载 capability 声明 → provider.run(decl, task, {cwd, timeoutMs}) → 结构化结论
// 错误路径错误码：capability 不存在（UNKNOWN_CAPABILITY）/ provider 错误透传（TIMEOUT/KIMI_UNAVAILABLE/...）
// =============================================================================

import { loadCapability } from "../capability-loader.ts";
import { err, ok } from "../output.ts";
import { GATEWAY_ERROR_CODES, GATEWAY_ERROR, type CliCommand, type RunResult } from "../types.ts";

/** run 命令（委派执行——返回结构化结论 JSON） */
export function runCommand(): CliCommand {
  return {
    name: "run",
    description: "委派执行——按 capability profile 加载声明，spawn kimi 独立进程跑任务，返回结构化结论 JSON",
    params: {
      type: "object",
      properties: {
        capability: { type: "string", description: "capability profile 名（如 coder）" },
        task: { type: "string", description: "委派任务书（子 agent 要执行的目标 + 边界）" },
        cwd: { type: "string", description: "委派工作目录（默认当前目录）" },
        "timeout-ms": { type: "string", description: "等待超时毫秒（默认 capability timeoutMs / 配置值）" },
      },
      required: ["capability", "task"],
    },
    handler: async (ctx) => {
      const capability = ctx.flags["capability"] ?? ctx.positionals[0];
      const task = ctx.flags["task"];
      if (capability === undefined || capability.length === 0) {
        return err(GATEWAY_ERROR_CODES.INVALID_PARAMS, "run 需要 --capability <name>（capability profile 名）");
      }
      if (task === undefined || task.length === 0) {
        return err(GATEWAY_ERROR_CODES.INVALID_PARAMS, "run 需要 --task \"<任务书>\"");
      }
      const timeoutRaw = ctx.flags["timeout-ms"];
      let timeoutMs: number | undefined;
      if (timeoutRaw !== undefined) {
        timeoutMs = Number(timeoutRaw);
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
          return err(GATEWAY_ERROR_CODES.INVALID_PARAMS, `--timeout-ms 必须是正数（收到 ${timeoutRaw}）`);
        }
      }

      const decl = loadCapability(capability, ctx.capabilityDir);
      if (decl === undefined) {
        return err(GATEWAY_ERROR_CODES.UNKNOWN_CAPABILITY, `capability 不存在: ${capability}（list 查看可用 profile）`);
      }

      let result: RunResult;
      try {
        result = await ctx.provider.run(decl, task, {
          ...(ctx.flags["cwd"] !== undefined ? { cwd: ctx.flags["cwd"] } : {}),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const code = e instanceof Error && "code" in e ? String((e as { code: unknown }).code) : GATEWAY_ERROR;
        return err(code, message);
      }

      if (result.ok && result.error === undefined) {
        return ok({
          ok: true,
          output: result.output,
          sessionDir: result.sessionDir,
          exitCode: result.exitCode,
          elapsedMs: result.elapsedMs,
        });
      }
      // 失败分支：错误响应带 sessionDir/output（result.json/stdout/stderr 已落盘，调用方拿路径定位失败会话）
      const failure = result.error ?? { code: GATEWAY_ERROR, message: "委派失败（provider 未给出原因）" };
      return err(failure.code, failure.message, {
        sessionDir: result.sessionDir,
        output: result.output,
      });
    },
  };
}
