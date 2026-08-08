/**
 * ToolRegistry — 类型安全的工具注册表。
 *
 * 注册 ToolDyn，支持按 scope 过滤、context 注入、OpenAI format 输出。
 */

import type { ToolDyn, ToolCallContext } from "./types/index.ts";
import type { ToolOutput } from "./types/output.ts";

export class ToolRegistry {
  private tools = new Map<string, ToolDyn>();

  /** 注册一个工具。同名工具会覆盖并打印警告。 */
  register(tool: ToolDyn): void {
    if (this.tools.has(tool.name)) {
      console.warn(
        `[ToolRegistry] 覆盖已注册的工具: ${tool.name}`,
      );
    }
    this.tools.set(tool.name, tool);
  }

  /** 按名称查找工具 */
  get(name: string): ToolDyn | undefined {
    return this.tools.get(name);
  }

  /** 列出所有已注册工具 */
  list(): ToolDyn[] {
    return Array.from(this.tools.values());
  }

  /** 按 scope 筛选工具 */
  listByScope(
    scope: NonNullable<ToolDyn["capabilities"]["scope"]>,
  ): ToolDyn[] {
    return this.list().filter((t) => t.capabilities.scope === scope);
  }

  /** 执行工具调用 */
  async execute(
    name: string,
    args: Record<string, unknown>,
    ctx?: Partial<ToolCallContext>,
  ): Promise<ToolOutput<unknown>> {
    const tool = this.tools.get(name);
    if (!tool) {
      const available = this.list().map((t) => t.name).join(", ");
      return {
        data: `错误：未知工具 "${name}"，可用工具: ${available}`,
        isError: true,
        errorMessage: `未知工具 "${name}"`,
        modelOutput: [{ type: "text", text: `未知工具 "${name}"` }],
      };
    }

    const fullCtx: ToolCallContext = {
      cwd: ctx?.cwd ?? process.cwd(),
      abortSignal: ctx?.abortSignal,
      source: ctx?.source,
    };

    try {
      return await tool.executeRaw(args, fullCtx);
    } catch (err) {
      return {
        data: `工具 "${name}" 执行异常: ${(err as Error).message}`,
        isError: true,
        errorMessage: (err as Error).message,
        modelOutput: [
          { type: "text", text: `错误: ${(err as Error).message}` },
        ],
      };
    }
  }

  /** 生成 OpenAI function calling 格式的 tool 定义 */
  getOpenAITools() {
    return this.list().map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters as unknown as Record<string, unknown>,
      },
    }));
  }

  /** 生成 XML 格式的工具描述（注入 system prompt） */
  getToolDescriptions(): string {
    return this.list()
      .map(
        (t) =>
          `- ${t.name}: ${t.description}\n  参数: ${JSON.stringify(t.parameters)}`,
      )
      .join("\n");
  }
}
