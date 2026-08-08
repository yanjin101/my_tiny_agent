#!/usr/bin/env node
/**
 * overseer handler — mypi 内部 hook（observe-only）
 *
 * 订阅 tool_execution_end：每次工具调用结束累计计数；
 * 计数超过 DRIFT_LIMIT（8）时记录一次"范围漂移"观察（同一轮去重）。
 *
 * 语义保证（observe-only）：
 * - 只读事件、只写日志/状态文件，不拦截、不阻断、不注入模型上下文
 * - 失败仅打印警告，绝不冒泡（不改变 agent loop）
 */

import { appendFileSync, mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DRIFT_LIMIT = 8;         // 工具调用超过此数触发 drift 观察
const EXPIRY_MS = 30 * 60_000; // 计数 30 分钟过期自动归零（跨会话残留防护）

/** 项目根：handler 位于 <root>/.agents/skills/mypi-hooks/overseer/，向上 4 级 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const STATE_DIR = join(ROOT, ".mypi", "overseer", ".state");
const DRIFT_DIR = join(ROOT, ".mypi", "overseer");
const STATE_FILE = join(STATE_DIR, "tool_call_count");
const DRIFT_FILE = join(DRIFT_DIR, "drift.jsonl");

/**
 * @param {{id: string, ts: number, event: import("/src/types.ts").AgentEvent}} hookEvent
 */
export function handle(hookEvent) {
  const { event } = hookEvent;
  if (event.type !== "tool_execution_end") return;

  try {
    const count = incrementCount();
    if (count === DRIFT_LIMIT) {
      // 恰好达到阈值时记录一次（同轮后续调用不再重复记录）
      recordDrift(count, hookEvent.id);
    }
  } catch (err) {
    console.warn(`[overseer] 处理失败: ${String(err)}`);
  }
}

/** 累计工具调用计数（带时间戳，30 分钟过期），返回累计后的值 */
function incrementCount() {
  const current = readCount();
  const next = current + 1;
  writeCount(next);
  return next;
}

function readCount() {
  try {
    if (!existsSync(STATE_FILE)) return 0;
    const raw = readFileSync(STATE_FILE, "utf-8").trim();
    const [countStr, tsStr] = raw.split("|");
    const ts = parseInt(tsStr, 10);
    if (!isNaN(ts) && Date.now() - ts > EXPIRY_MS) return 0;
    return parseInt(countStr, 10) || 0;
  } catch {
    return 0;
  }
}

function writeCount(n) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STATE_FILE, `${n}|${Date.now()}`);
  } catch (err) {
    console.warn(`[overseer] 计数写入失败: ${String(err)}`);
  }
}

/** 记录 drift 观察（observe-only：只写 .mypi/overseer/，不注入上下文） */
function recordDrift(count, eventId) {
  try {
    mkdirSync(DRIFT_DIR, { recursive: true });
    const record = {
      id: eventId,
      ts: Date.now(),
      type: "scope_drift",
      toolCallCount: count,
      limit: DRIFT_LIMIT,
      message: `工具调用 ${count} 次超过阈值 ${DRIFT_LIMIT}，可能存在范围漂移`,
    };
    appendFileSync(DRIFT_FILE, JSON.stringify(record) + "\n", "utf-8");
    console.warn(`[overseer] ${record.message}`);
  } catch (err) {
    console.warn(`[overseer] drift 记录失败: ${String(err)}`);
  }
}
