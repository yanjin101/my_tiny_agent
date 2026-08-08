import type { Tool } from "../../types/index.ts";
import type { SessionManager } from "../../../session.ts";
import type { AgentState } from "../../../memory/types.ts";

interface StateUpdateArgs {
  /** 当前任务描述（省略则保留原值） */
  currentTask?: string;
  /** 进行步骤/待办（整体替换） */
  progress?: string[];
  /** 临时数据（合并进 tempData） */
  tempData?: Record<string, unknown>;
  /** 清除全部状态（重新开始） */
  clear?: boolean;
}

/**
 * state_update — LLM 自报任务状态（工作记忆写入）
 *
 * 语义（designs/memory/architecture.md「state」节，决策 A）：
 * state 属于 session 工作记忆，**持久化在 wire（状态记录 type: "state_update"）**，
 * 恢复时 wire 重放重建——对齐 kimi"状态记录进事件日志"。
 * - 模型写入：LLM 每轮可调本工具更新"正在做什么"（currentTask/progress/tempData）
 * - 运行中不可见：state 不注入当前上下文（eve defineState 语义，避免重复）
 * - 恢复时可见：下次启动 getState（wire 重放）注入 system prompt（"你上次的任务是 X"）——任务连续性
 *
 * 解耦改造（scope 原语）：SessionManager 句柄由装配层注入（per-Session），
 * 工具不再自探测 agent/session（原 `new AgentStore()` + `findResumeTarget(cwd)` 自探测
 * 属 App 级隐式持有反模式——已移除）。
 */
export interface StateUpdateResult {
  ok: boolean;
  message: string;
}

/**
 * 核心逻辑（可测试）：更新 agent 的工作记忆。
 * session 句柄由调用方注入（工具闭包持有，属 Session scope）。
 */
export async function applyStateUpdate(
  session: SessionManager,
  args: StateUpdateArgs,
): Promise<StateUpdateResult> {
  if (args.clear) {
    await session.log({ type: "state_update", state: { updatedAt: Date.now() }, time: Date.now() });
    return { ok: true, message: "✅ 已清除工作记忆" };
  }

  const current = (await session.getState()) ?? { updatedAt: 0 };
  const next: AgentState = { ...current, updatedAt: Date.now() };
  if (args.currentTask !== undefined) next.currentTask = args.currentTask;
  if (args.progress !== undefined) next.progress = args.progress;
  if (args.tempData !== undefined) {
    next.tempData = { ...(current.tempData ?? {}), ...args.tempData };
  }
  await session.log({ type: "state_update", state: next, time: Date.now() });
  return {
    ok: true,
    message: `✅ 工作记忆已更新${next.currentTask ? `：${next.currentTask}` : ""}`,
  };
}

/**
 * 工厂：创建绑定指定会话（Session scope）的 state_update 工具。
 * 装配层注入 getter（活引用）——/resume /fork /new 切换容器时 session 变量被重新赋值，
 * getter 每次 execute 求值当前句柄，工具始终写当前容器（scope 原语：状态归属 Session，
 * 由装配层维护"当前会话"指针，工具不自探测）。
 */
export function createStateUpdateTool(getSession: () => SessionManager): Tool<StateUpdateArgs, string> {
  return {
    name: "state_update",
    description:
      "更新你的工作记忆（当前任务/进度/临时数据）——跨启动保留，下次会话开始时你会看到。currentTask: 当前任务描述; progress: 进行步骤/待办列表; tempData: 临时数据; clear: 清除全部状态",
    parameters: {
      type: "object",
      properties: {
        currentTask: { type: "string", description: "当前任务描述" },
        progress: { type: "array", description: "进行步骤/待办（整体替换）" },
        tempData: { type: "object", description: "临时数据（合并）" },
        clear: { type: "boolean", description: "清除全部状态" },
      },
    },
    async execute(args) {
      const result = await applyStateUpdate(getSession(), args);
      return { data: result.message, isError: !result.ok };
    },
  };
}
