/**
 * src/hooks/registry.ts — Hook 注册表（v2）
 *
 * 管理 Hook 的注册、查询、按事件过滤和按 Matcher 匹配。
 *
 * MVP 范围：仅 typed 定点订阅（一个 hook 绑定一个事件）。
 * 订阅模型简单：Map<name, Hook>，按事件过滤 + matcher 过滤。
 * 若未来需要 wildcard（全量订阅），在此加独立桶，外部接口 findSubscribers 不变。
 */

import type { AgentEvent } from "../types.ts";
import type { Hook, HookEventName } from "./types.ts";

/** 从 AgentEvent 中提取用于 matcher 匹配的字符串字段对 */
function collectMatchableFields(event: AgentEvent): Map<string, string> {
  const fields = new Map<string, string>();
  for (const [key, value] of Object.entries(event)) {
    if (typeof value === "string") {
      fields.set(key, value);
    }
  }
  return fields;
}

export class HookRegistry {
  /** key = `name::event`（多事件展开的同名 hook 可共存；同名同事件才算重复） */
  private hooks = new Map<string, Hook>();

  /**
   * 注册一个 Hook。同名同事件的 hook 会覆盖并打印警告。
   *
   * @param hook  Hook 对象
   */
  register(hook: Hook): void {
    const key = `${hook.name}::${hook.event}`;
    if (this.hooks.has(key)) {
      console.warn(
        `[HookRegistry] 覆盖已注册的 Hook: ${hook.name}@${hook.event}（源: ${hook.sourcePath}）`,
      );
    }
    this.hooks.set(key, hook);
  }

  /**
   * 获取所有已注册的 Hook。
   */
  getAll(): Hook[] {
    return Array.from(this.hooks.values());
  }

  /**
   * 按事件名查找所有绑定了此事件的 hook。
   *
   * @param event  事件名
   * @returns      匹配的 Hook 列表
   */
  findByEvent(event: HookEventName): Hook[] {
    return this.getAll().filter((h) => h.event === event);
  }

  /**
   * 找到事件的所有订阅者（对外查询入口）。
   *
   * 匹配逻辑：
   * 1. 按 event 筛选（typed 定点订阅）
   * 2. 无 matcher → 恒匹配
   * 3. 有 matcher.pattern：field 指定则匹配该字符串字段；
   *    未指定则遍历事件载荷的所有字符串字段，任一匹配即通过
   * 4. 非法正则 → 跳过并警告
   *
   * @param event      事件名
   * @param agentEvent 原始 AgentEvent（bridge 派发时传入）
   * @returns          匹配的 Hook 列表
   */
  findSubscribers(event: HookEventName, agentEvent: AgentEvent): Hook[] {
    return this.findByEvent(event).filter((hook) => this.matches(hook, agentEvent));
  }

  /**
   * 清空所有已注册的 Hook。
   */
  clear(): void {
    this.hooks.clear();
  }

  /**
   * 获取已注册的 Hook 数量。
   */
  get size(): number {
    return this.hooks.size;
  }

  /** matcher 匹配逻辑（field 精确 / 全字段遍历） */
  private matches(hook: Hook, agentEvent: AgentEvent): boolean {
    const matcher = hook.matcher;
    if (!matcher?.pattern) {
      return true; // 无 matcher → 始终匹配
    }

    try {
      const re = new RegExp(matcher.pattern);
      const fields = collectMatchableFields(agentEvent);

      if (matcher.field) {
        const value = fields.get(matcher.field);
        return value !== undefined && re.test(value);
      }

      for (const value of fields.values()) {
        if (re.test(value)) return true;
      }
      return false;
    } catch {
      // 非法正则 → 不匹配
      console.warn(
        `[HookRegistry] 非法 matcher 正则: ${matcher.pattern}（Hook: ${hook.name}）`,
      );
      return false;
    }
  }
}
