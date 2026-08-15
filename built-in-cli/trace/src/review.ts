/**
 * built-in-cli/trace/src/review.ts — review 复盘聚合（plan 31）
 *
 * analyzeTrace(spans)：纯函数聚合 trace 的重要信息指标（workflow 迭代闭环的"证据"，
 * design §8.6 策略迭代闭环）——只做指标记录，不做 C1/C4 程序预判、不做跨轮对比
 * （混合驱动边界：聚合 = 确定性工程；判定 = Agent 动态决策）。
 *
 * 移植自参考源 openhand_service/review.ts（参考源 = MYPI_REF），适配：
 *   - 输入改为 span 数组（纯函数，不读文件）
 *   - 根 span 找法 kind === "run"（plan 30 命名对齐；原 review.ts 按 "subagent"）
 *   - traceId 取自 spans[0].traceId（纯函数无文件路径入参）
 *   - failedTools.statuses 仅收 error span 的 status（顶层 span.status + attrs.status 合并去重）；
 *     参考源无条件收所有 span 的 attrs.status（与 failed 计数解耦）——语义收窄为"错误工具的状态集合"，
 *     避免 ok span 的状态混入（测试已固化 ["error","failed"]：顶层状态 + 业务状态合并）
 */

import type { Span } from "./types.ts";

/** 复盘聚合结果（大脑 C1-C4 判定的输入，workflow 迭代闭环证据） */
export interface ReviewResult {
  /** 本次分析是否成功（空 span 输入 → false + error） */
  ok: boolean;
  error?: string;
  traceId: string;
  /** workflow 版本（run 根 span attrs.workflowVersion，旧 trace 无此字段则 undefined） */
  workflowVersion?: string;
  /** 总耗时 ms（run 根 span duration；无根 = 首末 span 时间差） */
  totalMs: number;
  /** 工具步数（tool span 数） */
  stepCount: number;
  /** 每步平均耗时 ms（totalMs / stepCount，无工具步则为 0） */
  avgStepMs: number;
  /** 最慢工具 top5（按平均耗时降序） */
  slowestTools: Array<{ tool: string; count: number; avgMs: number; totalMs: number }>;
  /** 失败工具（status=error 的聚合，count + 状态集合） */
  failedTools: Array<{ tool: string; count: number; statuses: string[] }>;
  /** 感知质量（screen_perceive* 的 attrs 指标） */
  perceiveQuality: {
    perceiveCount: number;
    /** 平均 ocr_count（越大 = OCR 识别条目越多，未必准） */
    avgOcrCount: number;
    /** errHits 非空次数（报错命中的感知调用数） */
    errHitsNonEmptyCount: number;
  };
  /** 按工具名分组的调用次数 */
  toolCallCounts: Record<string, number>;
  /** 思考指纹（方案 A——events/ reasoning_content 分析；conversations/agent_core 无此字段则缺省） */
  thoughtFingerprint?: {
    /** 首句风格分类（对齐 dsh 口径：we 协作 / let_me 被动服务 / other / null 无 reasoning） */
    firstStyle: "we" | "let_me" | "other" | null;
    /** reasoning_content 拼接全文（流式碎片按时间间隙聚类成块，块间换行分隔） */
    reasoningText: string;
    /** 词频（dsh 口径边界匹配：we/let's/let me/I——含中文"我们/让我们/让我/我"） */
    we: number;
    lets: number;
    letMe: number;
    i: number;
    /** reasoning 块数（时间间隙 >1s 聚类；无时间戳 → 全并一块）与总字符数 */
    blocks: number;
    reasoningChars: number;
    /** 块长中位数（p50——dsh 口径：minimal 235 vs standard 437） */
    p50Chars: number;
    /** 可见 text 回复数（阶段回复近似——dsh 口径：minimal 全程 1 次 vs standard 55 次） */
    visibleReplies: number;
    /** Good./Great./Excellent. 首行块数（minimal scaffold 话语策略） */
    goodFirstLines: number;
    /** 协作占比 = we / (we + letMe)（0-1；we 高 = 协作轨迹、letMe 高 = 被动服务；两者皆 0 或无 reasoning → 0） */
    weRatio: number;
  };
  /** 工具分类占比（方案 A——cu_act 动作 / cu_observe 观察 / cu_status 状态 / cu_memory 记忆 / other） */
  toolCategoryCounts?: Record<string, number>;
}

/** 失败兜底结果（对齐参考实现 analyzeTrace 的"trace 为空"语义） */
function emptyResult(traceId: string, error: string): ReviewResult {
  return {
    ok: false,
    error,
    traceId,
    totalMs: 0,
    stepCount: 0,
    avgStepMs: 0,
    slowestTools: [],
    failedTools: [],
    perceiveQuality: { perceiveCount: 0, avgOcrCount: 0, errHitsNonEmptyCount: 0 },
    toolCallCounts: {},
  };
}

/** 工具名（attrs.toolName 优先，缺省回退 span name） */
function toolNameOf(s: Span): string {
  return typeof s.attrs.toolName === "string" ? s.attrs.toolName : s.name;
}

/** 复盘分析：span 数组 → 聚合指标（纯函数，design §8.6） */
export function analyzeTrace(spans: Span[]): ReviewResult {
  if (spans.length === 0) {
    return emptyResult("", "trace 为空（无 span）");
  }

  // run 根 span（workflowVersion 来源，plan 30 命名对齐；原 review.ts 按 "subagent"）
  const root = spans.find((s) => s.kind === "run");
  const workflowVersion = typeof root?.attrs.workflowVersion === "string" ? root.attrs.workflowVersion : undefined;

  // 工具 span 聚合（按工具名：计数/总耗时/失败数/状态集合）
  const tools = spans.filter((s) => s.kind === "tool");
  const byTool = new Map<string, { count: number; totalMs: number; failed: number; statuses: Set<string> }>();
  for (const t of tools) {
    const name = toolNameOf(t);
    const rec = byTool.get(name) ?? { count: 0, totalMs: 0, failed: 0, statuses: new Set<string>() };
    rec.count += 1;
    rec.totalMs += t.duration ?? 0;
    if (t.status === "error") {
      rec.failed += 1;
      rec.statuses.add(t.status);
      if (typeof t.attrs.status === "string") rec.statuses.add(t.attrs.status);
    }
    byTool.set(name, rec);
  }

  // 最慢工具 top5（平均耗时降序）
  const slowestTools = [...byTool.entries()]
    .map(([tool, r]) => ({ tool, count: r.count, avgMs: r.count > 0 ? r.totalMs / r.count : 0, totalMs: r.totalMs }))
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, 5);

  // 失败工具（status=error）
  const failedTools = [...byTool.entries()]
    .filter(([, r]) => r.failed > 0)
    .map(([tool, r]) => ({ tool, count: r.failed, statuses: [...r.statuses] }));

  // 感知质量（screen_perceive* 的 ocr_count / errHits attrs，e2e 场景，无则 0）
  const perceiveTools = tools.filter((t) => toolNameOf(t).startsWith("screen_perceive"));
  const ocrCounts = perceiveTools
    .map((t) => (typeof t.attrs.ocr_count === "number" ? t.attrs.ocr_count : undefined))
    .filter((x): x is number => x !== undefined);
  const errHitsNonEmpty = perceiveTools.filter((t) => {
    const h = t.attrs.errHits;
    return Array.isArray(h) && h.length > 0;
  }).length;

  const stepCount = tools.length;
  const totalMs =
    root?.duration ??
    (spans.length > 0 ? Math.max(...spans.map((s) => s.endedAt ?? s.startedAt)) - Math.min(...spans.map((s) => s.startedAt)) : 0);

  return {
    ok: true,
    traceId: spans[0]?.traceId ?? "",
    ...(workflowVersion !== undefined ? { workflowVersion } : {}),
    totalMs,
    stepCount,
    avgStepMs: stepCount > 0 ? totalMs / stepCount : 0,
    slowestTools,
    failedTools,
    perceiveQuality: {
      perceiveCount: perceiveTools.length,
      avgOcrCount: ocrCounts.length > 0 ? ocrCounts.reduce((a, b) => a + b, 0) / ocrCounts.length : 0,
      errHitsNonEmptyCount: errHitsNonEmpty,
    },
    toolCallCounts: Object.fromEntries(
      [...byTool.entries()]
        .map(([k, v]): [string, number] => [k, v.count])
        .sort((a, b) => b[1] - a[1]),
    ),
  };
}

/** 人类可读复盘摘要（大脑报告给用户的"优化了什么"素材） */
export function formatReview(r: ReviewResult): string {
  if (!r.ok) return `复盘失败: ${r.error ?? "未知"}`;
  const lines: string[] = [];
  lines.push(
    `trace ${r.traceId}${r.workflowVersion !== undefined ? `（workflow ${r.workflowVersion}）` : ""}: ${r.stepCount} 步 / ${(r.totalMs / 1000).toFixed(1)}s / 平均 ${(r.avgStepMs / 1000).toFixed(1)}s/步`,
  );
  if (r.slowestTools.length > 0) {
    lines.push("最慢工具:");
    for (const t of r.slowestTools) lines.push(`  ${t.tool}: ${t.count}次 平均${(t.avgMs / 1000).toFixed(1)}s`);
  }
  if (r.failedTools.length > 0) {
    lines.push("失败工具:");
    for (const t of r.failedTools) lines.push(`  ${t.tool}: ${t.count}次失败 ${t.statuses.join("/")}`);
  }
  const p = r.perceiveQuality;
  lines.push(`感知质量: ${p.perceiveCount} 次感知 / 平均 OCR 条目 ${p.avgOcrCount.toFixed(1)} / errHits 非空 ${p.errHitsNonEmptyCount} 次`);
  if (r.thoughtFingerprint !== undefined) {
    const t = r.thoughtFingerprint;
    const styleLabel = t.firstStyle === "we" ? "we 协作" : t.firstStyle === "let_me" ? "let_me 被动" : t.firstStyle === "other" ? "other" : "无 reasoning";
    lines.push(
      `思考指纹: ${styleLabel}（${t.blocks} 块 / p50 ${t.p50Chars} 字符 / 总 ${t.reasoningChars} 字符 / we=${t.we} let's=${t.lets} let me=${t.letMe} I=${t.i} / 协作占比 ${(t.weRatio * 100).toFixed(0)}% / Good.首行 ${t.goodFirstLines} / 可见回复 ${t.visibleReplies}）`,
    );
  }
  if (r.toolCategoryCounts !== undefined) {
    lines.push(`工具分类占比: ${Object.entries(r.toolCategoryCounts).map(([c, n]) => `${c}=${n}`).join(" / ")}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// 方案 A：思考指纹 + 工具分类占比（events/ 原始事件分析——reasoning_content 流式碎片拼接）
// ---------------------------------------------------------------------------

/** 事件工具名提取（ACPToolCallEvent.title 优先——如 "mcp__brain_link__cu_status"/"Glob"；缺省取 title 原样） */
export function eventToolName(e: unknown): string | null {
  if (typeof e !== "object" || e === null) return null;
  const o = e as Record<string, unknown>;
  const kind = o.kind;
  if (typeof kind === "string" && kind.includes("ToolCall")) {
    return typeof o.title === "string" && o.title.length > 0 ? o.title : null;
  }
  return null;
}

/** 工具名 → 大脑工具类别（方案 A 分类：cu_act 动作 / cu_observe 观察 / cu_status 状态 / cu_memory 记忆 / other） */
export function categorizeToolName(tool: string): string {
  const norm = tool.toLowerCase();
  if (norm.includes("cu_act")) return "cu_act 动作";
  if (norm.includes("cu_observe")) return "cu_observe 观察";
  if (norm.includes("cu_status")) return "cu_status 状态";
  if (norm.includes("cu_memory")) return "cu_memory 记忆";
  return "other";
}

/** 按工具名分类占比（输入 toolCallCounts 或事件工具名列表 → 类别 → 次数） */
export function categorizeTools(toolNames: Iterable<string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const name of toolNames) {
    const cat = categorizeToolName(name);
    out[cat] = (out[cat] ?? 0) + 1;
  }
  return out;
}

/** reasoning_content 流式碎片 → 首句风格分类（对齐 dsh 口径：we 协作 / let_me 被动服务 / other） */
export function classifyFirstStyle(text: string): "we" | "let_me" | "other" | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const lower = trimmed.toLowerCase();
  if (/^(we|让我们|我们)/.test(lower)) return "we";
  if (lower.startsWith("let me") || lower.startsWith("let's") || lower.startsWith("the user wants") || lower.startsWith("让我")) return "let_me";
  return "other";
}

/** 词频统计（对齐 dsh 口径——大小写不敏感边界匹配；中英文都覆盖） */
export function countStyleWords(text: string): { we: number; lets: number; letMe: number; i: number } {
  const lower = text.toLowerCase();
  const boundary = (word: string): number => {
    const re = new RegExp(`\\b${word}\\b`, "g");
    return (lower.match(re) ?? []).length;
  };
  return {
    we: boundary("we") + (lower.match(/我们/g) ?? []).length,
    lets: boundary("let's") + boundary("lets") + (lower.match(/让我们/g) ?? []).length,
    letMe: boundary("let me") + (lower.match(/让我/g) ?? []).length,
    i: boundary("i") + (lower.match(/我/g) ?? []).length,
  };
}

/**
 * 思考指纹分析（方案 A——纯函数，输入事件数组，输出指纹；对齐 dsh 口径：
 *   modeltest docs/v4.1——完成态消息按块统计、边界匹配词频、p50 块长、Good./Great./Excellent. 首行、阶段回复计数）。
 *   reasoning_content 流式碎片按时间间隙聚类成块（间隙 >1s = 新块——一轮内碎片毫秒级连续）。
 */
export function analyzeThoughtFingerprint(
  events: Iterable<unknown>,
): ReviewResult["thoughtFingerprint"] {
  // 收集 reasoning 碎片（timestamp + 文本），按时间间隙聚类成块
  interface Piece { ts: number; text: string }
  const pieces: Piece[] = [];
  let textMessages = 0; // 阶段回复计数（type=text 完成态消息）
  for (const e of events) {
    if (typeof e !== "object" || e === null) continue;
    const o = e as Record<string, unknown>;
    if (typeof o.reasoning_content === "string") {
      const piece = o.reasoning_content;
      if (piece.length === 0) continue;
      const ts = typeof o.timestamp === "string" ? Date.parse(o.timestamp) : NaN;
      // 不 trim——流式碎片按词切分，trim 会吃掉词间空格（"check" + " the file." → "checkthe file."）
      pieces.push({ ts: Number.isFinite(ts) ? ts : 0, text: piece });
    }
    if (o.kind === "StreamingDeltaEvent" && o.type === "text" && typeof o.text === "string") {
      textMessages += 1; // 可见 text 流式块（阶段回复近似——dsh 口径"完成态可见回复数"）
    }
  }
  if (pieces.length === 0) {
    return { firstStyle: null, reasoningText: "", we: 0, lets: 0, letMe: 0, i: 0, blocks: 0, reasoningChars: 0, p50Chars: 0, visibleReplies: textMessages, goodFirstLines: 0, weRatio: 0 };
  }
  // 按时间间隙聚类（>1000ms = 新块；时间全 0 无法聚类 → 全并一块）
  const blocks: string[] = [];
  let cur: string[] = [];
  let prevTs = -1;
  for (const p of pieces) {
    if (prevTs >= 0 && p.ts > 0 && p.ts - prevTs > 1000 && cur.length > 0) {
      blocks.push(cur.join("").trim());
      cur = [];
    }
    cur.push(p.text);
    prevTs = p.ts;
  }
  if (cur.length > 0) blocks.push(cur.join("").trim());
  const reasoningText = blocks.join("\n");
  const words = countStyleWords(reasoningText);
  const blockChars = blocks.map((b) => b.length).sort((a, b) => a - b);
  const p50 = blockChars.length > 0 ? blockChars[Math.floor(blockChars.length / 2)] : 0;
  // Good./Great./Excellent. 首行计数（minimal scaffold 话语策略——Web UI 只见 "Good."，实为完整 reasoning 块第一行）
  const goodFirstLines = blocks.filter((b) => /^(good|great|excellent)[.\s！!]/i.test(b.trim())).length;
  // 协作占比 = we / (we + letMe)（两者皆 0 → 0；dsh 口径：minimal 占比≈1.0（let me=0）、standard≈0.05）
  const weRatio = words.we + words.letMe > 0 ? words.we / (words.we + words.letMe) : 0;
  return {
    firstStyle: classifyFirstStyle(blocks[0] ?? ""),
    reasoningText,
    we: words.we,
    lets: words.lets,
    letMe: words.letMe,
    i: words.i,
    blocks: blocks.length,
    reasoningChars: reasoningText.length,
    p50Chars: p50,
    visibleReplies: textMessages,
    goodFirstLines,
    weRatio,
  };
}
