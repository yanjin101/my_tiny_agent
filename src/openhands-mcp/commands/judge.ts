// =============================================================================
// src/openhands-mcp/commands/judge.ts — judge 验证命令（spec judge-agent.md / design v1）
// 主 agent 手动触发：spawn/resume judge kimi 会话 → 注入验收标准 + 确定性证据
// （trace 分析——唯一证据源，A 方案）→ 轮询到 finished → 读 verdict → JSON 解析校验输出。
// 判定权在 judge（LLM）与消费方（主 agent）——CLI 只组装证据 + 解析 verdict，不做语义判定。
// 会话管理 + 任务书注入 + 轮询结论 + 输出读取复用通用 subagent 骨架 runSubagent
// （subagent-bridge 泛化，plan 22）——judge = 验证配置（trace 证据组装 + verdict 解析留本文件）。
// A 方案（plan 21，用户复核拍板）：不注入大脑事件流；trace 分析失败 → ERR_JUDGE_TRACE_UNAVAILABLE
// （不降级路径注入——judge 无 read 工具，无 bash/read 越权面）；验证消息含越权纪律段软约束。
// =============================================================================

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { runSubagent, SubagentBridgeError, SUBAGENT_BRIDGE_ERROR_CODES } from "../../openhands-client/index.ts";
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
          return err("ERR_OPENHANDS_MCP_INVALID_PARAMS", "--timeout 必须是 ≥1 的数字");
        }
        const workdir = ctx.flags["workdir"] ?? process.cwd();

        const client = ctx.client;

        // 1. 证据：trace 分析（唯一证据源——A 方案：不注入大脑事件流；失败不降级注入路径）
        const analysis = loadTraceAnalysis(traceId, process.cwd());
        if (!analysis.ok) {
          return err("ERR_JUDGE_TRACE_UNAVAILABLE", `trace 分析不可用: ${analysis.message}`);
        }
        const traceText = truncateEvidence(analysis.text);

        // 2. judge 会话 + 任务书 + 轮询结论（runSubagent 通用骨架：spawn/resume + sendMessage + 轮询 + 输出）
        //    --session 复用（resume，kimi 历史累积）/ 无 → 新 spawn；验证消息 = buildVerifyMessage 组装
        const judgeSession = ctx.flags["session"];
        const message = buildVerifyMessage(acceptance, traceText, workdir);
        let output: string;
        let judgeId: string;
        try {
          const result = await runSubagent(client.sessionOps, {
            ...(judgeSession !== undefined && judgeSession.length > 0 ? { sessionId: judgeSession } : {}),
            task: message,
            timeoutMs: timeout * 1000,
            cwd: workdir,
          });
          judgeId = result.sessionId;
          output = result.output;
        } catch (e) {
          // 骨架错误映射（行为不变回归）：会话传输失败（spawn/send）→ ERR_OPENHANDS_CLIENT_TRANSPORT；
          // 超时/终态非 finished（error/stuck/deleting）→ ERR_JUDGE_TIMEOUT（不空等满 timeout）
          if (e instanceof SubagentBridgeError) {
            const sid = e.sessionId ?? judgeSession ?? "";
            if (e.code === SUBAGENT_BRIDGE_ERROR_CODES.TIMEOUT) {
              return err("ERR_JUDGE_TIMEOUT", `judge 会话 ${sid} 超时（${timeout}s）未产出 verdict`);
            }
            if (e.code === SUBAGENT_BRIDGE_ERROR_CODES.SESSION_ERROR) {
              return err("ERR_JUDGE_TIMEOUT", `judge 会话 ${sid} 状态 ${e.status ?? ""}（非 finished），未产出 verdict`);
            }
            return err("ERR_OPENHANDS_CLIENT_TRANSPORT", `judge 会话调用失败: ${e.message}`);
          }
          return err("ERR_OPENHANDS_CLIENT_TRANSPORT", `judge 会话调用失败: ${e instanceof Error ? e.message : String(e)}`);
        }

        // 3. 解析校验 verdict（判定语义留本文件——runSubagent 只保证输出）
        const verdict = extractVerdict(output);
        if (verdict === null || (verdict["verdict"] !== "pass" && verdict["verdict"] !== "fail")) {
          const sample = output.slice(0, 200);
          return err("ERR_JUDGE_VERDICT_MALFORMED", `judge 输出非预期 verdict JSON（verdict 须为 pass/fail）: ${sample}`);
        }
        return ok({ judge_session: judgeId, verdict });
      },
    },
  ];
}
