/**
 * src/hooks/compat.ts — kimi-code 兼容事件映射层（v3）
 *
 * 双端兼容 hook（hook.md 的 ## On 声明 kimi-code 事件，如 UserPromptSubmit/Stop）
 * 在 mypi 运行时没有对应事件源，由本层在等价触发点显式驱动：
 *
 * | kimi-code 事件 | mypi 触发点 | mypi 端语义 |
 * |---------------|-------------|------------|
 * | UserPromptSubmit | 用户提交输入（agent.run 前） | observe-only 信息提示 |
 * | Stop | agent_end | 不阻断；记录检查结果到审计日志，由人/check CLI 处置 |
 *
 * 与普通 hook 的差异：不走 AgentEvent 派发，由 index.ts 在业务时序点主动调用
 * fireUserPromptSubmit / fireStop。handler 仍是同一份双模式 check.mjs
 * （mypi 端 import 导出 handle；kimi-code 端 CLI 拉起读 stdin）。
 */

import { pathToFileURL } from "node:url";
import type { Hook, HookHandler } from "./types.ts";

export interface CompatDispatcherOptions {
  /** 会话 id（注入 hookEvent.ctx.sessionId） */
  sessionId: string;
  /** 当前工作目录（注入 UserPromptSubmit 事件的 cwd 字段） */
  cwd?: string;
  /** 日志输出，默认 console.warn */
  log?: (message: string) => void;
}

export interface CompatDispatcher {
  /** 用户提交输入时调用（index.ts tui.onSubmit，agent.run 前） */
  fireUserPromptSubmit(input: string): void;
  /** agent_end 时调用（observe-only：不阻断，由 handler 决定是否记录审计） */
  fireStop(): void;
}

/** handler 模块加载缓存（与 bridge 独立，避免跨模块耦合） */
const moduleCache = new Map<string, Promise<HookHandler | null>>();

function loadHandler(
  handlerPath: string,
  log: (message: string) => void,
): Promise<HookHandler | null> {
  const cached = moduleCache.get(handlerPath);
  if (cached) return cached;

  const pending = (async (): Promise<HookHandler | null> => {
    try {
      const mod = await import(pathToFileURL(handlerPath).href);
      if (typeof mod.handle === "function") return { handle: mod.handle };
      log(`[compat] ${handlerPath} 缺少命名导出 handle`);
      return null;
    } catch (cause) {
      log(`[compat] handler 加载失败 ${handlerPath}: ${String(cause)}`);
      return null;
    }
  })();

  moduleCache.set(handlerPath, pending);
  return pending;
}

/** 对订阅指定兼容事件的 hook 派发一个兼容事件 */
async function dispatch(
  compatibleHooks: Hook[],
  eventName: string,
  makeEvent: () => { type: string; [k: string]: unknown },
  sessionId: string,
  log: (message: string) => void,
): Promise<void> {
  const targets = compatibleHooks.filter((h) => h.event === eventName);
  for (const hook of targets) {
    const handler = await loadHandler(hook.handlerPath, log);
    if (!handler) continue;
    try {
      await handler.handle(
        {
          id: `compat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          ts: Date.now(),
          event: makeEvent() as never,
          ctx: { sessionId },
        },
        { hook, sessionId },
      );
    } catch (err) {
      log(`[compat] ${hook.name} handler 执行失败: ${String(err)}`);
    }
  }
}

/**
 * 创建双端兼容派发器。
 *
 * @param compatibleHooks  loadHooks 返回的 result.compatible（On 节声明 kimi-code 事件的 hook）
 * @param options          会话上下文
 * @returns                派发器（fireUserPromptSubmit / fireStop）
 */
export function createCompatDispatcher(
  compatibleHooks: Hook[],
  options: CompatDispatcherOptions,
): CompatDispatcher {
  const log = options.log ?? ((msg: string) => console.warn(msg));
  const { sessionId } = options;
  const cwd = options.cwd ?? process.cwd();

  return {
    fireUserPromptSubmit(input: string) {
      void dispatch(
        compatibleHooks,
        "UserPromptSubmit",
        () => ({ type: "UserPromptSubmit", input, cwd }),
        sessionId,
        log,
      );
    },
    fireStop() {
      void dispatch(
        compatibleHooks,
        "Stop",
        () => ({ type: "Stop", cwd }),
        sessionId,
        log,
      );
    },
  };
}
