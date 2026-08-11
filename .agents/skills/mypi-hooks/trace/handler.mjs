#!/usr/bin/env node
/**
 * trace handler — mypi 内部 hook（observe-only）
 *
 * 订阅 turn_start/turn_end/tool_execution_start/tool_execution_end/context_usage，
 * 用栈重建 round/tool span 树并落盘 `.mypi/traces/agent_core/<traceId>.jsonl`（单 JSONL，每行一个 span）。
 *
 * 语义保证（observe-only）：
 * - 只读事件、只写 span 文件，不拦截、不阻断、不注入模型上下文
 * - 失败仅打印警告，绝不冒泡（不改变 agent loop）
 *
 * 命名对齐：根 span name/kind = round（迭代级，一轮循环，对齐术语表 round；
 * 原 run 改名——run 留给壳会话交互级，见 trace-recorder）。
 * 落盘目录 agent_core/（引擎实例 span 树，目录分层）。
 *
 * 状态说明：栈与序号是模块级（进程内）。mypi 单 agent 进程、事件严格串行，
 * 栈配对安全；多个 run（多次交互）共享递增 spanSeq，spanId 全局唯一。
 */

import { mkdirSync, appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** 项目根：handler 位于 <root>/.agents/skills/mypi-hooks/trace/，向上 4 级 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const TRACE_DIR = join(ROOT, ".mypi", "traces", "agent_core");

/** 当前 span 栈（栈顶 = 最近开启的 span） */
const stack = [];
/** span 递增序号（同进程全局唯一，保证同 trace 内排序稳定） */
let spanSeq = 0;
/** 最近一次 context_usage 的用量（turn_end 时写入 round span attrs） */
let lastUsage = null;

/**
 * @param {{id: string, ts: number, event: import("/src/types.ts").AgentEvent, ctx: {sessionId: string}}} hookEvent
 */
export function handle(hookEvent) {
  const { event, ctx } = hookEvent;
  // traceId 带 agent_ 前缀（对齐 spec agent_<agentId>.jsonl + 消费端 reader 的 slice("agent_".length) 解析）
  const traceId = `agent_${ctx.sessionId || "anonymous"}`;

  try {
    switch (event.type) {
      case "turn_start":
        openSpan(traceId, "round", "round", {});
        break;
      case "tool_execution_start": {
        const span = openSpan(traceId, "tool.exec", "tool", { toolName: event.toolName });
        // 计入所属 round span 的工具数
        const round = findRoundSpan();
        if (round) round.toolCount += 1;
        break;
      }
      case "tool_execution_end": {
        const span = stack.at(-1);
        if (span && span.name === "tool.exec" && span.kind === "tool") {
          stack.pop();
          closeSpan(span, { resultPreview: truncate(event.result, 200), isError: event.isError });
        }
        break;
      }
      case "turn_end": {
        const span = stack.at(-1);
        if (span && span.name === "round" && span.kind === "round") {
          stack.pop();
          closeSpan(span, {
            toolCount: span.toolCount,
            tokens: lastUsage?.tokens,
            percent: lastUsage?.percent,
          });
          lastUsage = null;
        }
        break;
      }
      case "context_usage":
        lastUsage = { tokens: event.tokens, percent: event.percent };
        break;
    }
  } catch (err) {
    console.warn(`[trace] 处理失败: ${String(err)}`);
  }
}

/** 开启 span 并入栈，返回 span（此时不含 endedAt/status，closeSpan 时补全） */
function openSpan(traceId, name, kind, attrs) {
  const parent = stack.at(-1);
  const span = {
    traceId,
    spanId: String(++spanSeq).padStart(4, "0"),
    parentSpanId: parent?.spanId,
    name,
    kind,
    startedAt: Date.now(),
    status: "pending",
    attrs: { ...attrs },
    toolCount: 0,
  };
  stack.push(span);
  return span;
}

/** 结束 span：补 endedAt/duration/status，落盘（不可变写入） */
function closeSpan(span, attrs) {
  if (span.endedAt !== undefined) return; // 防重复 end
  Object.assign(span.attrs, attrs);
  span.endedAt = Date.now();
  span.duration = span.endedAt - span.startedAt;
  span.status = "ok";
  writeSpan(span);
}

/** 找当前栈里最近的 round span（tool span 的归属 round） */
function findRoundSpan() {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].name === "round") return stack[i];
  }
  return undefined;
}

/** 落盘 span：单 JSONL 追加一行（pi 范式——一次读全量，读时容错坏行） */
function writeSpan(span) {
  try {
    const file = join(TRACE_DIR, `${span.traceId}.jsonl`);
    mkdirSync(TRACE_DIR, { recursive: true });
    appendFileSync(file, JSON.stringify(span) + "\n", "utf-8");
  } catch (err) {
    console.warn(`[trace] span 写入失败: ${String(err)}`);
  }
}

function truncate(s, max) {
  if (typeof s !== "string") return s;
  return s.length > max ? s.slice(0, max) + `…(${s.length} chars)` : s;
}
