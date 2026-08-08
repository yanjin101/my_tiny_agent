/**
 * src/hooks/bridge.ts — Hook 接线桥（v2）
 *
 * 唯一的接线点：通过 Agent.subscribe() 订阅 AgentEvent 事件流，
 * 按事件 + matcher 派发给注册的 hook handler。
 *
 * 语义保证（observe-only）：
 * - 不拦截、不阻断、不注入：subscribe 回调同步返回，绝不改变 agent loop
 * - 异步执行：handler 并发运行，不阻塞 emit；完成顺序不保证——
 *   顺序信息由 HookEvent.id（evt_N）承载，消费者按 id 排序即可
 * - 失败隔离：handler 抛错/超时只记录日志，不冒泡到 agent
 */

import { pathToFileURL } from "node:url";

import type { AgentEvent } from "../types.ts";
import type {
  Hook,
  HookDispatchContext,
  HookEvent,
  HookHandler,
} from "./types.ts";
import { HookRegistry } from "./registry.ts";

// =============================================================================
// Agent 订阅接口（最小化，避免依赖 Agent 完整类型）
// =============================================================================

/** bridge 需要的 Agent 能力：可订阅 AgentEvent */
export interface HookSubscribable {
  subscribe(listener: (event: AgentEvent) => void): () => void;
}

// =============================================================================
// Bridge 配置与返回
// =============================================================================

export interface HookBridgeOptions {
  /** handler 执行超时（ms），默认 5000 */
  handlerTimeoutMs?: number;
  /** 会话 id（注入 HookEvent.ctx.sessionId，供 hook 消费；缺省为空串） */
  sessionId?: string;
  /** 日志输出，默认 console.warn */
  log?: (message: string) => void;
}

export interface HookBridge {
  /** 解除订阅 */
  unsubscribe(): void;
}

// =============================================================================
// handler 模块加载缓存
// =============================================================================

const moduleCache = new Map<string, Promise<HookHandler | null>>();

/**
 * 加载 handler.mjs 并返回其命名导出 handle。
 * 结果按路径缓存；加载失败返回 null 并记录错误（不抛出）。
 */
function loadHandler(
  handlerPath: string,
  log: (message: string) => void,
): Promise<HookHandler | null> {
  const cached = moduleCache.get(handlerPath);
  if (cached) return cached;

  const pending = (async (): Promise<HookHandler | null> => {
    try {
      const mod = await import(pathToFileURL(handlerPath).href);
      const handle = mod.handle;
      if (typeof handle !== "function") {
        log(`[hooks] ${handlerPath} 缺少命名导出 handle（应为函数）`);
        return null;
      }
      return { handle };
    } catch (cause) {
      log(`[hooks] handler 加载失败 ${handlerPath}: ${String(cause)}`);
      return null;
    }
  })();

  moduleCache.set(handlerPath, pending);
  return pending;
}

// =============================================================================
// Bridge 构造
// =============================================================================

/**
 * 创建 hook 接线桥：订阅 Agent 事件流，按 registry 派发。
 *
 * @param agent    支持 subscribe 的 Agent（或 mock）
 * @param registry 已注册 hook 的 HookRegistry
 * @param options  超时/日志配置
 * @returns        { unsubscribe }
 */
export function createHookBridge(
  agent: HookSubscribable,
  registry: HookRegistry,
  options: HookBridgeOptions = {},
): HookBridge {
  const timeoutMs = options.handlerTimeoutMs ?? 5000;
  const log = options.log ?? ((msg: string) => console.warn(msg));
  const sessionId = options.sessionId ?? "";

  /** 事件 id 递增序列（进程内唯一，幂等键） */
  let eventSeq = 0;

  const unsubscribe = agent.subscribe((event: AgentEvent) => {
    const subscribers = registry.findSubscribers(event.type, event);
    if (subscribers.length === 0) return;

    const hookEvent: HookEvent = {
      id: `evt_${++eventSeq}`,
      ts: Date.now(),
      event,
      ctx: { sessionId },
    };

    // 并发派发：hook 间无依赖（observe-only），顺序由 id 标签承载
    for (const hook of subscribers) {
      void executeHook(hook, hookEvent, log, timeoutMs);
    }
  });

  return { unsubscribe };
}

/** 执行单个 hook：加载 handler → 超时竞速 → 失败记录（不冒泡） */
async function executeHook(
  hook: Hook,
  hookEvent: HookEvent,
  log: (message: string) => void,
  timeoutMs: number,
): Promise<void> {
  const handler = await loadHandler(hook.handlerPath, log);
  if (!handler) return;

  const ctx: HookDispatchContext = { hook, sessionId: hookEvent.ctx.sessionId };

  const task = Promise.resolve().then(() => handler.handle(hookEvent, ctx));
  const timer = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error(`handler 超时（${timeoutMs}ms）`)), timeoutMs);
  });

  try {
    await Promise.race([task, timer]);
  } catch (error) {
    log(`[hooks] ${hook.name} handler 执行失败: ${String(error)}`);
  }
}
