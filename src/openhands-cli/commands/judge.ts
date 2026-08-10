// =============================================================================
// src/openhands-cli/commands/judge.ts — judge 验证命令（spec judge-agent.md / design v1）
// 主 agent 手动触发：spawn/resume judge kimi 会话 → 注入验收标准 + 确定性证据
// （大脑事件流 / trace 分析）→ 轮询到 finished → 读 verdict → JSON 解析校验输出。
// 判定权在 judge（LLM）与消费方（主 agent）——CLI 只组装证据 + 解析 verdict，不做语义判定。
// 会话直通经 client.sessionOps（不经状态机，不污染被管会话——事件 sessionId 过滤见 commands.ts）。
// =============================================================================

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CliCommand } from "../types.ts";
import { err, ok } from "../output.ts";

/** verdict JSON 模板（design §2——judge 输出契约） */
const VERDICT_TEMPLATE =
  '{"verdict":"pass"|"fail","summary":"...","evidence":[{"source":"事件流|trace|命令输出|文件","detail":"..."}],"missing":[...],"checked_at":"ISO时间"}';

/** 验证消息模板（design §3——发 judge session 的 prompt） */
export function buildVerifyMessage(
  acceptance: string,
  eventsText: string,
  traceText: string | undefined,
  cwd: string,
): string {
  return [
    "你是验证 agent（judge）。独立核验大脑任务产物，不信任大脑自述——判定必须基于",
    "你拿到的确定性证据（工具输出），大脑结论与证据不一致时判 fail。",
    "",
    "## 验收标准",
    acceptance,
    "",
    "## 证据源",
    `- 大脑事件流：${eventsText}`,
    ...(traceText !== undefined ? [`- trace 分析：${traceText}`] : []),
    `- 你可自行用 bash/read 验证文件与命令（工作目录 ${cwd}）`,
    "",
    "## 输出要求",
    `只输出一个 JSON 对象（无其他文字、无 markdown 代码块），格式：${VERDICT_TEMPLATE}`,
    "verdict 判 pass 仅当验收标准全部达成且有证据支持；缺任一 → fail + missing 列出缺什么。",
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

/** trace 分析（🟡-1 审查处置）：exec mytiny-trace show --json 注入 errHits/工具统计；失败回退绝对路径（judge 自行 read） */
export function loadTraceAnalysis(traceId: string, cwd: string): string {
  const traceJs = join(cwd, "built-in-cli", "trace", "bin", "trace.js");
  const absPath = join(cwd, ".mypi", "traces", `${traceId}.jsonl`);
  try {
    const out = execFileSync(process.execPath, ["--import", "tsx", traceJs, "show", traceId, "--json"], {
      cwd,
      encoding: "utf8",
      timeout: 15000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const trimmed = out.trim();
    return trimmed.length > 0 ? trimmed : absPath;
  } catch {
    return `${absPath}（mytiny-trace 分析调用失败，请自行 read 分析）`;
  }
}

export function judgeCommands(): CliCommand[] {
  return [
    {
      name: "judge",
      description: "独立 judge agent 验证大脑任务产物（spawn/resume judge 会话 → 注入验收标准+证据 → 输出 JSON verdict）",
      params: {
        type: "object",
        properties: {
          acceptance: { type: "string", description: "验收标准（必填——judge 验证什么）" },
          "brain-session": { type: "string", description: "大脑会话 id（必填——读其事件流作证据）" },
          session: { type: "string", description: "judge 会话 id（给 → resume 复用，kimi 历史累积；无 → 新 spawn）" },
          "events-limit": { type: "string", description: "大脑事件流读取条数（默认 50，下限 1）" },
          trace: { type: "string", description: "trace id（可选——注入 mytiny-trace 分析输出，失败回退路径）" },
          workdir: { type: "string", description: "judge 工作目录（默认当前目录）" },
          timeout: { type: "string", description: "等 verdict 超时秒数（默认 300）" },
        },
        required: ["acceptance", "brain-session"],
      },
      handler: async (ctx) => {
        const acceptance = ctx.flags["acceptance"];
        if (acceptance === undefined || acceptance.length === 0) {
          return err("ERR_MISSING_JUDGE_ACCEPTANCE", "judge 需要 --acceptance（验收标准）");
        }
        const brainSession = ctx.flags["brain-session"];
        if (brainSession === undefined || brainSession.length === 0) {
          return err("ERR_MISSING_BRAIN_SESSION", "judge 需要 --brain-session（大脑会话 id，读其事件流作证据）");
        }
        const eventsLimitRaw = ctx.flags["events-limit"];
        const eventsLimit = eventsLimitRaw !== undefined ? Number(eventsLimitRaw) : 50;
        if (Number.isNaN(eventsLimit) || eventsLimit < 1) {
          return err("ERR_OPENHANDS_CLI_INVALID_PARAMS", "--events-limit 必须是 ≥1 的数字");
        }
        const timeoutRaw = ctx.flags["timeout"];
        const timeout = timeoutRaw !== undefined ? Number(timeoutRaw) : 300;
        if (Number.isNaN(timeout) || timeout < 1) {
          return err("ERR_OPENHANDS_CLI_INVALID_PARAMS", "--timeout 必须是 ≥1 的数字");
        }
        const workdir = ctx.flags["workdir"] ?? process.cwd();

        const client = ctx.client;

        // 1. 证据：大脑事件流（原文 ≤8KB 内嵌；超长写临时文件注入路径——judge 可真正深查，🟡-2 审查处置）
        let eventsText: string;
        try {
          const events = await client.sessionOps.events(brainSession, eventsLimit);
          const raw = JSON.stringify(events);
          if (raw.length <= 8000) {
            eventsText = raw;
          } else {
            const tmpDir = join(workdir, ".mypi", "temp");
            mkdirSync(tmpDir, { recursive: true });
            const tmpFile = join(tmpDir, `judge-events-${brainSession}.json`);
            writeFileSync(tmpFile, raw, "utf8");
            eventsText = `${tmpFile}（事件流 ${raw.length} 字节超内嵌上限，请 read 该文件深查）`;
          }
        } catch (e) {
          return err("ERR_OPENHANDS_CLIENT_TRANSPORT", `读大脑事件流失败: ${e instanceof Error ? e.message : String(e)}`);
        }

        // 2. 证据：trace 分析（--trace 时 exec mytiny-trace show --json 注入；失败回退绝对路径）
        const traceId = ctx.flags["trace"];
        const traceText = traceId !== undefined && traceId.length > 0 ? loadTraceAnalysis(traceId, process.cwd()) : undefined;

        // 3. judge 会话：--session 复用（resume，kimi 历史累积） / 无 → 新 spawn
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

        // 4. 发验证消息（模板 + 验收标准 + 证据）
        const message = buildVerifyMessage(acceptance, eventsText, traceText, workdir);
        try {
          await client.sessionOps.sendMessage(judgeId, message);
        } catch (e) {
          return err("ERR_OPENHANDS_CLIENT_TRANSPORT", `judge 会话发消息失败: ${e instanceof Error ? e.message : String(e)}`);
        }

        // 5. 轮询 judge 状态到 finished（有界超时；终态非 finished 提前返回——💭1 审查处置）
        const deadline = Date.now() + timeout * 1000;
        for (;;) {
          const st = await client.sessionOps.status(judgeId);
          const sts = st?.executionStatus ?? "";
          if (sts === "finished") break;
          if (sts !== "" && sts !== "running" && sts !== "paused" && sts !== "waiting") {
            // 终态非 finished（error/stuck/deleting 等）——不空等满 timeout
            return err("ERR_JUDGE_TIMEOUT", `judge 会话 ${judgeId} 状态 ${sts}（非 finished），未产出 verdict`);
          }
          if (Date.now() > deadline) {
            return err("ERR_JUDGE_TIMEOUT", `judge 会话 ${judgeId} 超时（${timeout}s）未产出 verdict`);
          }
          await sleep(2000);
        }

        // 6. 读 verdict + 解析校验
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
