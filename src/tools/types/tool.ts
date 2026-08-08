import type { ToolSchema } from "./schema.ts";
import type { ToolCapabilities } from "./capabilities.ts";
import type { ToolCallContext } from "./context.ts";
import type { ToolOutput } from "./output.ts";

/** 工具参数基类型 */
export type ToolArgs = Record<string, unknown>;

/**
 * 工具开发接口 — 工具作者实现这个泛型接口。
 *
 * @template A 参数类型（默认 Record<string, unknown>）
 * @template O 输出数据类型（默认 string）
 */
export interface Tool<A = ToolArgs, O = string> {
  name: string;
  description: string;
  parameters: ToolSchema;
  capabilities?: ToolCapabilities;
  /** 类型安全的执行入口 */
  execute(args: A, ctx?: ToolCallContext): Promise<ToolOutput<O>>;
}

/**
 * 类型擦除接口 — 运行时使用的 JSON-in/JSON-out 形式。
 * 框架自动为每个 Tool<A,O> 生成 ToolDyn 实现。
 */
export interface ToolDyn {
  name: string;
  description: string;
  parameters: ToolSchema;
  capabilities: ToolCapabilities;
  /** JSON-in/JSON-out */
  executeRaw(
    args: Record<string, unknown>,
    ctx: ToolCallContext,
  ): Promise<ToolOutput<unknown>>;
}

/** 将类型安全的 Tool<A,O> 转为运行时 ToolDyn */
export function toToolDyn<A, O>(tool: Tool<A, O>): ToolDyn {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    capabilities: tool.capabilities ?? {},
    async executeRaw(args, ctx) {
      return await tool.execute(args as unknown as A, {
        cwd: ctx?.cwd ?? process.cwd(),
        abortSignal: ctx?.abortSignal,
        source: ctx?.source,
      });
    },
  };
}
