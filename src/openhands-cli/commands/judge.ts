// =============================================================================
// src/openhands-cli/commands/judge.ts — judge 验证命令（spec judge-agent.md / design v1）
// 主 agent 手动触发：spawn/resume judge kimi 会话 → 注入验收标准 + 确定性证据
// （trace 分析——唯一证据源，A 方案）→ 轮询到 finished → 读 verdict → JSON 解析校验输出。
// 判定权在 judge（LLM）与消费方（主 agent）——CLI 只组装证据 + 解析 verdict，不做语义判定。
// 会话直通经 client.sessionOps（不经状态机，不污染被管会话——事件 sessionId 过滤见 commands.ts）。
// A 方案（plan 21，用户复核拍板）：不注入大脑事件流；trace 分析失败 → ERR_JUDGE_TRACE_UNAVAILABLE
// （不降级路径注入——judge 无 read 工具，无 bash/read 越权面）；验证消息含越权纪律段软约束。
// =============================================================================

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import type { CliCommand } from "../types.ts";
import { err, ok } from "../output.ts";

/** verdict JSON 模板（design §2——judge 输出契约；evidence.source 限 trace——A 方案） */
const VERDICT_TEMPLATE =
  '{"verdict":"pass"|"fail","summary":"...","evidence":[{"source":"trace","detail":"..."}],"missing":[...],"checked_at":"ISO时间"}';

/** trace 证据注入大小上限（字符）——大 trace（数百 span）撑爆消息/kimi 上下文，审查 🟡-2 处置 */
export const MAX_TRACE_EVIDENCE_CHARS = 8000;
/** 截断提示（诚实告知 judge 注入已截断，仅含摘要前缀） */
const TRUNCATION_NOTICE = "...(截断，trace 过大仅注入摘要)";

/** 截断 trace 证据注入（审查 🟡-2）：超 limit 字符截断 + 末尾截断提示；≤limit 原样返回。
 *  A 方案 judge 无 read 工具，不能注入路径让它自己读——只能截断注入 + 诚实提示截断。 */
export function truncateEvidence(text: string, limit: number = MAX_TRACE_EVIDENCE_CHARS): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}${TRUNCATION_NOTICE}`;
}

/** 验证消息模板（design §3——发 judge session 的 prompt；证据源 = trace 分析唯一 + 越权纪律段） */
export function buildVerifyMessage(
  acceptance: string,
  traceText: string,
  cwd: string,
): string {
  return [
    "你是验证 agent（judge）。独立核验大脑任务产物，不信任大脑自述——判定必须基于",
    "你拿到的确定性证据（工具输出），大脑结论与证据不一致时判 fail。",
    "",
    "## 验收标准",
    acceptance,
    "",
    "## 证据源（唯一：trace 分析）",
    `- trace 分析：${traceText}（mytiny-trace 的 errHits/工具统计——机器记录的确定性证据）`,
    "",
    "## 纪律（越权提醒）",
    `你只以上面的 trace 分析为证据判断任务是否完成；**不要越权使用 bash/read 访问文件或执行命令**`,
    `（工作目录 ${cwd}）——证据已全部注入，无需自行探索。`,
    "",
    "## 输出要求",
    `只输出一个 JSON 对象（无其他文字、无 markdown 代码块），格式：${VERDICT_TEMPLATE}`,
    "verdict 判 pass 仅当 trace 证据显示任务达成；缺任一 → fail + missing 列出缺什么。",
  ].join("\n");
}

/** 从某位置的 { 开始扫描配对 }（跳过字符串内括号）——返回配对 } 的下标；无配对返回 null */
function scanBalancedObject(text: string, start: number): number | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return null;
}

/** 从 LLM 输出容错提取 verdict JSON（```json 块 / 首个平衡 JSON 对象——跳过字符串内括号，防尾随 prose 误判） */
export function extractVerdict(raw: string): Record<string, unknown> | null {
  const text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1]! : text;
  const start = candidate.indexOf("{");
  if (start === -1) return null;
  const end = scanBalancedObject(candidate, start);
  if (end === null) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** trace 分析（唯一证据源，A 方案）：exec mytiny-trace show --json 注入 errHits/工具统计。
 *  失败返回 ok:false（handler 报 ERR_JUDGE_TRACE_UNAVAILABLE，不降级路径注入——judge 无 read 工具）。
 *  mytiny-trace 错误响应也是 JSON（status:"error"）且进程退出码 0——需检测，不能当证据注入。 */
export function loadTraceAnalysis(
  traceId: string,
  cwd: string,
): { ok: true; text: string } | { ok: false; message: string } {
  const traceJs = join(cwd, "built-in-cli", "trace", "bin", "trace.js");
  let out: string;
  try {
    out = execFileSync(process.execPath, ["--import", "tsx", traceJs, "show", traceId, "--json"], {
      cwd,
      encoding: "utf8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (e) {
    return { ok: false, message: `mytiny-trace 分析调用失败: ${e instanceof Error ? e.message : String(e)}` };
  }
  const trimmed = out.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: `mytiny-trace show ${traceId} 无输出（trace 不存在或分析失败）` };
  }
  try {
    const parsed = JSON.parse(trimmed) as { status?: string; code?: string; message?: string } | null;
    if (parsed !== null && parsed.status === "error") {
      return { ok: false, message: parsed.message ?? parsed.code ?? `mytiny-trace show ${traceId} 返回错误` };
    }
  } catch {
    return { ok: false, message: `mytiny-trace show ${traceId} 输出非 JSON（分析失败）` };
  }
  return { ok: true, text: trimmed };
}

export function judgeCommands(): CliCommand[] {
  return [
    {
      name: "judge",
      description: "独立 judge agent 验证大脑任务产物（spawn/resume judge 会话 → 注入验收标准+trace 分析证据 → 输出 JSON verdict）",
      params: {
        type: "object",
        properties: {
          acceptance: { type: "string", description: "验收标准（必填——judge 验证什么）" },
          session: { type: "string", description: "judge 会话 id（给 → resume 复用，kimi 历史累积；无 → 新 spawn）" },
          trace: { type: "string", description: "trace id（必填——mytiny-trace 分析注入，唯一证据源）" },
          workdir: { type: "string", description: "judge 工作目录（默认当前目录）" },
          timeout: { type: "string", description: "等 verdict 超时秒数（默认 300）" },
        },
        required: ["acceptance", "trace"],
      },
      handler: async (ctx) => {
        const acceptance = ctx.flags["acceptance"];
        if (acceptance === undefined || acceptance.length === 0) {
          return err("ERR_MISSING_JUDGE_ACCEPTANCE", "judge 需要 --acceptance（验收标准）");
        }
        const traceId = ctx.flags["trace"];
        if (traceId === undefined || traceId.length === 0) {
          return err("ERR_MISSING_JUDGE_TRACE", "judge 需要 --trace（trace id——mytiny-trace 分析注入作唯一证据）");
        }
        const timeoutRaw = ctx.flags["timeout"];
        const timeout = timeoutRaw !== undefined ? Number(timeoutRaw) : 300;
        if (Number.isNaN(timeout) || timeout < 1) {
          return err("ERR_OPENHANDS_CLI_INVALID_PARAMS", "--timeout 必须是 ≥1 的数字");
        }
        const workdir = ctx.flags["workdir"] ?? process.cwd();

        const client = ctx.client;

        // 1. 证据：trace 分析（唯一证据源——A 方案：不注入大脑事件流；失败不降级注入路径）
        const analysis = loadTraceAnalysis(traceId, process.cwd());
        if (!analysis.ok) {
          return err("ERR_JUDGE_TRACE_UNAVAILABLE", `trace 分析不可用: ${analysis.message}`);
        }
        const traceText = truncateEvidence(analysis.text);

        // 2. judge 会话：--session 复用（resume，kimi 历史累积） / 无 → 新 spawn
        let judgeId: string;
        const judgeSession = ctx.flags["session"];
        if (judgeSession !== undefined && judgeSession.length > 0) {
          judgeId = judgeSession;
        } else {
          try {
            const created = await client.sessionOps.newSession({ cwd: workdir });
            judgeId = created.sessionId;
          } catch (e) {
            return err("ERR_OPENHANDS_CLIENT_TRANSPORT", `spawn judge 会话失败: ${e instanceof Error ? e.message : String(e)}`);
          }
        }

        // 3. 发验证消息（模板 + 验收标准 + trace 证据 + 越权纪律）
        const message = buildVerifyMessage(acceptance, traceText, workdir);
        try {
          await client.sessionOps.sendMessage(judgeId, message);
        } catch (e) {
          return err("ERR_OPENHANDS_CLIENT_TRANSPORT", `judge 会话发消息失败: ${e instanceof Error ? e.message : String(e)}`);
        }

        // 4. 轮询 judge 状态到 finished（有界超时；终态非 finished 提前返回——💭1 审查处置）
        //    白名单含 idle：spawn 后消息处理前状态短暂 idle（冒烟实测 ERR_JUDGE_TIMEOUT idle 误判），非终态
        //    🟡-3 处置：非终态探测 finalResponse——服务器任务完成可能标 idle 而非 finished（verdict 已在
        //    finalResponse），非空 = 已产出最终响应 → break 进 verdict 解析（不等满 timeout 误报）；
        //    空/中间态继续轮询（探测不破坏正常轮询——只有非空才 break，有界超时兜底）
        const deadline = Date.now() + timeout * 1000;
        // 真实非终态（探测 finalResponse 用；"" = 会话未找到，不探测避免对不存在会话 GET）
        const NON_TERMINAL: ReadonlySet<string> = new Set(["running", "paused", "waiting", "idle"]);
        for (;;) {
          const st = await client.sessionOps.status(judgeId);
          const sts = st?.executionStatus ?? "";
          if (sts === "finished") break;
          if (!NON_TERMINAL.has(sts) && sts !== "") {
            // 终态非 finished（error/stuck/deleting 等）——不空等满 timeout
            return err("ERR_JUDGE_TIMEOUT", `judge 会话 ${judgeId} 状态 ${sts}（非 finished），未产出 verdict`);
          }
          if (NON_TERMINAL.has(sts)) {
            const probe = await client.sessionOps.finalResponse(judgeId);
            if (probe.response.length > 0) break;
          }
          if (Date.now() > deadline) {
            return err("ERR_JUDGE_TIMEOUT", `judge 会话 ${judgeId} 超时（${timeout}s）未产出 verdict`);
          }
          await sleep(2000);
        }

        // 5. 读 verdict + 解析校验
        const resp = await client.sessionOps.finalResponse(judgeId);
        const verdict = extractVerdict(resp.response);
        if (verdict === null || (verdict["verdict"] !== "pass" && verdict["verdict"] !== "fail")) {
          const sample = resp.response.slice(0, 200);
          return err("ERR_JUDGE_VERDICT_MALFORMED", `judge 输出非预期 verdict JSON（verdict 须为 pass/fail）: ${sample}`);
        }
        return ok({ judge_session: judgeId, verdict });
      },
    },
  ];
}
