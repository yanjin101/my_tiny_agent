// =============================================================================
// src/screen-mcp/src/index.ts — screen-mcp CLI 命令分发
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/index.ts（参考源 = MYPI_REF），
//   适配：resolveModelsDir import 改 ../ocr/paddle.ts；删 ocr-smoke 分支
//   （ocr.smoke.ts 属 vision 层自测，不重复移植——复用 src/ocr/）。
// 子命令：mcp（stdio MCP server）/ self-test（闭环验证）/ perf（性能基准）
// =============================================================================

import { fileURLToPath } from "node:url";

import { resolveModelsDir, type ModelPaths } from "../../ocr/paddle.ts";

export interface CliResult {
  status: "ok" | "error";
  code?: string;
  message?: string;
  data?: unknown;
}

function out(obj: CliResult): void {
  process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
}

function err(code: string, message: string): void {
  out({ status: "error", code, message });
}

export function cliRoot(): string {
  return process.env.SCREEN_MCP_ROOT ?? new URL("..", import.meta.url).pathname;
}

/** mcp 子命令：stdio MCP server（小脑工具通道） */
async function cmdMcp(): Promise<void> {
  const { startMcpServer } = await import("./mcp-server.ts");
  try {
    await startMcpServer();
  } catch (e) {
    err("ERR_SCREEN_MCP_SERVER", `MCP server 启动失败: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** self-test 子命令：闭环验证（性能 + 准确率 + 确定性原语 + 工具面） */
async function cmdSelfTest(): Promise<void> {
  const { runSelfTest } = await import("./self-test.ts");
  const result = await runSelfTest();
  out(result);
}

/** perf 子命令：性能基准（固定测试图，各环节耗时明细） */
async function cmdPerf(): Promise<void> {
  const { runPerf } = await import("./self-test.ts");
  const result = await runPerf();
  out(result);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "help";

  if (cmd === "mcp") {
    await cmdMcp();
    return;
  }
  if (cmd === "self-test") {
    await cmdSelfTest();
    return;
  }
  if (cmd === "perf") {
    await cmdPerf();
    return;
  }
  if (cmd === "ffi-smoke") {
    const { runFfiSmoke } = await import("./win32/ffi.smoke.ts");
    out(runFfiSmoke() as CliResult);
    return;
  }
  // ocr-smoke 分支已删：ocr.smoke.ts 属 vision 层自测，不重复移植（复用 src/ocr/）

  // 模型路径可用性探测（help 的附加信息）
  let models: ModelPaths | null = null;
  try {
    models = resolveModelsDir();
  } catch {
    models = null;
  }
  out({
    status: "ok",
    data: {
      cli: "screen-mcp",
      models_ready: models !== null,
      models: models ?? null,
      hint: "子命令: mcp / self-test / perf（help --json 查看完整 Schema）",
    },
  });
}

main().catch((e) => err("ERR_SCREEN_MCP_MAIN", String(e?.message ?? e)));
