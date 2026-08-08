import type { Tool } from "../../types/index.ts";
import type { IEngramStore } from "../../../memory/types.ts";

interface MemoryAppendArgs {
  content: string;
}

/**
 * memory_append — 向跨会话记忆（engram）追加一条信息
 *
 * 解耦改造（scope 原语）：engram 句柄 + agentId getter 由装配层注入（per-Agent），
 * 工具不再自探测 agent（原 `new AgentStore()` + `findResumeTarget(cwd)` 自探测
 * 属 App 级隐式持有反模式——已移除）。
 * getter（活引用）：/resume /fork /new 切换容器时 currentAgentId 被重新赋值，
 * 每次 execute 求值当前 agent，工具始终写当前容器的 engram。
 */
export function createMemoryAppendTool(
  engramStore: IEngramStore,
  getAgentId: () => string,
): Tool<MemoryAppendArgs, string> {
  return {
    name: "memory_append",
    description: "向跨会话记忆追加一条信息，下次启动时自动可见。content: 要记住的内容",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "要记住的内容，用简洁的陈述句描述关键信息",
        },
      },
      required: ["content"],
    },
    async execute(args) {
      const content = args.content?.trim();
      if (!content) {
        return { data: "错误：记忆内容不能为空", isError: true };
      }
      engramStore.append(getAgentId(), content);
      return { data: `✅ 已记住: ${content}`, isError: false };
    },
  };
}
