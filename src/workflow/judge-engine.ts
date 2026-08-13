// =============================================================================
// src/workflow/judge-engine.ts — 判据引擎（确定性 + judge 委派）
// evaluateJudge(judge, cwd, opts)：
//   file  → statSync isFile（文件存在 = pass；目录不算 = 不 pass 非异常；不存在 = 不 pass 非异常）
//   grep  → readFile + 正则命中（文件不可读/正则非法 = 异常穿透 throw）
//   cmd   → spawnSync 退出码 0 = pass（命令不存在 = 异常穿透 throw）
//   judge → 委派 agent-gateway `run --capability <cap> --task <验证任务>`：
//           外层 CLI 契约 ok（data.ok = kimi 子进程退出码 0）→ 二次解析 data.output 里
//           子 agent 的裁决 JSON {ok, reason}——ok=true pass / ok=false fail / 裁决契约破坏 throw
// fatal/null 二分（dsh）：判据执行异常（命令不存在/文件不可读/输出非 JSON/裁决契约破坏）= throw 致命穿透，
//   不混为 fail——fail 只表示"判据求值完成但未通过"。
// =============================================================================

import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { StepJudge } from "./types.ts";

export interface JudgeResult {
  passed: boolean;
  detail: string;
}

export interface JudgeEngineOptions {
  /** judge 判据委派 agent-gateway 的可执行文件（默认 "agent-gateway"，可被 WORKFLOW_GATEWAY_BIN 覆盖） */
  gatewayBin?: string;
  /** judge 判据的验证任务文本（缺省用模板——验证上一步委派产物是否达标） */
  judgeTask?: string;
  /** 测试注入：spawnSync（默认 node:child_process spawnSync） */
  spawn?: typeof spawnSync;
}

/** judge 判据缺省验证任务模板（执行器可基于步骤 task 覆盖）——要求子 agent 只输出一行裁决 JSON（裁决契约） */
export function defaultJudgeTask(capability: string): string {
  return `验证裁决：检查上一步委派（capability: ${capability}）的产物是否达标。只输出一行结构化裁决 JSON（不要输出其他任何文本/代码围栏/说明）：{"ok": true|false, "reason": "判据"}——ok=true 表示达标放行。`;
}

/** shell 式分词（双/单引号分组 + 空格分隔）——cmd 判据命令字符串 → [cmd, ...args] */
function splitCommand(command: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(command)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3]!);
  }
  return tokens;
}

/**
 * Windows 兼容 spawnSync：先直连（node.exe 等 exe 正常执行，ENOENT = 命令不存在 → 异常穿透）；
 * EINVAL（npm/agent-gateway 等 .cmd shim 无 shell spawn 的典型错误）→ cmd /c 兜底执行。
 * 命令不存在的判定 = 直连 ENOENT（error 字段），不依赖 stderr 文本（Windows cmd 输出 GBK，UTF-8 解码乱码）。
 */
function spawnCompat(
  spawn: typeof spawnSync,
  cmd: string,
  args: string[],
  opts: Parameters<typeof spawnSync>[2],
): ReturnType<typeof spawnSync> {
  const direct = spawn(cmd, args, opts);
  if (process.platform === "win32" && direct.error !== undefined) {
    const errno = (direct.error as NodeJS.ErrnoException).code;
    if (errno === "EINVAL") {
      // .cmd/.bat shim：直连 EINVAL → cmd /c 兜底（shim 文件必然存在，走 cmd 执行）
      return spawn("cmd", ["/c", cmd, ...args], opts);
    }
  }
  return direct;
}

/** 求值判据 → { passed, detail }；判据执行异常 → throw（fatal 穿透，不混为 fail） */
export async function evaluateJudge(judge: StepJudge, cwd: string, opts: JudgeEngineOptions = {}): Promise<JudgeResult> {
  const base = cwd;

  switch (judge.kind) {
    case "file": {
      const path = join(base, judge.path);
      // 文件才算 pass——目录不算（existsSync 对目录恒 true 会让 file 判据验证不了产物，审查发现）
      let isFile = false;
      let isDir = false;
      try {
        const stat = statSync(path);
        isFile = stat.isFile();
        isDir = stat.isDirectory();
      } catch {
        // 路径不存在（ENOENT）→ 不 pass（非异常）
      }
      if (isFile) return { passed: true, detail: `文件存在: ${judge.path}` };
      if (isDir) return { passed: false, detail: `路径存在但是目录（file 判据要求文件）: ${judge.path}` };
      return { passed: false, detail: `文件不存在: ${judge.path}` };
    }

    case "grep": {
      const path = join(base, judge.path);
      let content: string;
      try {
        content = readFileSync(path, "utf-8");
      } catch (e) {
        // 文件不可读 = 判据本身出错（grep 判据前置要求路径存在）→ 异常穿透
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(`判据执行异常（grep 读文件失败 ${judge.path}）: ${message}`);
      }
      let re: RegExp;
      try {
        re = new RegExp(judge.pattern);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(`判据执行异常（grep 正则非法 ${judge.pattern}）: ${message}`);
      }
      const passed = re.test(content);
      return { passed, detail: passed ? `grep 命中: ${judge.pattern} @ ${judge.path}` : `grep 未命中: ${judge.pattern} @ ${judge.path}` };
    }

    case "cmd": {
      const spawn = opts.spawn ?? spawnSync;
      // 分词执行 + Windows .cmd EINVAL → cmd /c 兜底（npm 等 shim 可执行）
      const [cmdName, ...cmdArgs] = splitCommand(judge.command);
      const result = spawnCompat(spawn, cmdName!, cmdArgs, { cwd: base, encoding: "utf8", timeout: 60_000 });
      if (result.error !== undefined) {
        // 命令不可执行（ENOENT 等）= 判据本身出错 → 异常穿透
        throw new Error(`判据执行异常（cmd 不可执行: ${judge.command}）: ${result.error.message}`);
      }
      const passed = result.status === 0;
      const stderrText = typeof result.stderr === "string" ? result.stderr : "";
      const tail = stderrText.trim().split("\n").slice(-3).join(" ");
      return { passed, detail: passed ? `cmd 退出码 0: ${judge.command}` : `cmd 退出码 ${String(result.status)}: ${judge.command}${tail ? `（${tail}）` : ""}` };
    }

    case "judge": {
      const spawn = opts.spawn ?? spawnSync;
      const task = opts.judgeTask ?? defaultJudgeTask(judge.capability);
      const gatewayBin = opts.gatewayBin ?? process.env.WORKFLOW_GATEWAY_BIN ?? "agent-gateway";
      const result = spawnCompat(spawn, gatewayBin, ["run", "--capability", judge.capability, "--task", task], { cwd: base, encoding: "utf8", timeout: 600_000 });
      if (result.error !== undefined) {
        // agent-gateway 通道不可用 = 基础设施异常 → 异常穿透
        throw new Error(`判据执行异常（agent-gateway 不可执行: ${gatewayBin}）: ${result.error.message}`);
      }
      const stdout = typeof result.stdout === "string" ? result.stdout.trim() : "";
      let parsed: { status?: string; data?: { ok?: boolean; output?: string }; code?: string; message?: string };
      try {
        parsed = JSON.parse(stdout) as typeof parsed;
      } catch {
        // 输出非结构化 JSON = agent-gateway 通道异常 → 异常穿透
        throw new Error(`判据执行异常（agent-gateway 输出非 JSON，exit=${String(result.status)}）: ${stdout.slice(0, 200)}`);
      }
      if (parsed.status !== "ok" || parsed.data?.ok !== true) {
        // 结构化结论 error / data.ok=false = 委派通道层失败（fail，非异常）
        const reason = parsed.data?.output ?? (parsed.message !== undefined ? parsed.message : "未给出原因");
        return { passed: false, detail: `judge 验证未通过（capability: ${judge.capability}）: ${String(reason).slice(0, 300)}` };
      }
      // 通道 ok——但 data.ok 只是 agent-gateway 通道 ok（= kimi 子进程退出码 0，见 kimi-provider
      // close 路径），子 agent 的裁决 JSON 在 data.output（stdout）里：必须二次解析裁决契约 {ok, reason}——
      // 否则"子 agent 裁决不达标但正常退出"会因退出码 0 被误判 pass（裁决语义断链，审查发现）。
      const output = typeof parsed.data.output === "string" ? parsed.data.output.trim() : "";
      const verdict = parseJudgeVerdict(output, judge.capability);
      if (verdict.ok === true) {
        return { passed: true, detail: `judge 验证通过（capability: ${judge.capability}）${verdict.reason !== "" ? `: ${verdict.reason.slice(0, 200)}` : ""}` };
      }
      // 裁决 ok=false / 不含 ok 字段（ok !== true）→ 验证未通过（fail，非异常）——detail 带 reason
      return { passed: false, detail: `judge 验证未通过（capability: ${judge.capability}）: ${verdict.reason.slice(0, 300)}` };
    }
  }
}

/**
 * 解析子 agent 裁决契约（data.output → {ok, reason}）。
 * 裁决契约被破坏（空输出/非 JSON）= 基础设施异常 → throw（fatal 穿透，不静默 fallback）——
 * 子 agent 未按模板输出裁决 JSON 说明委派/提示词链路异常，判据结果不可信，宁可 fail-loud。
 * 容忍首尾空白 + 夹带文本（LLM 输出常带 ```json 围栏/说明文字）：直接 parse 失败 →
 * 提取第一个 { 到最后一个 } 子串再试；仍失败 throw。
 */
function parseJudgeVerdict(output: string, capability: string): { ok: boolean | undefined; reason: string } {
  if (output.length === 0) {
    throw new Error(`判据执行异常（judge 裁决输出为空——子 agent 未输出裁决 JSON，capability: ${capability}）`);
  }
  const tryParse = (raw: string): { ok?: unknown; reason?: unknown } | undefined => {
    try {
      return JSON.parse(raw) as { ok?: unknown; reason?: unknown };
    } catch {
      return undefined;
    }
  };
  let verdict = tryParse(output);
  if (verdict === undefined) {
    // 容忍夹带文本：提取第一个 { 到最后一个 } 子串再试
    const first = output.indexOf("{");
    const last = output.lastIndexOf("}");
    if (first !== -1 && last > first) verdict = tryParse(output.slice(first, last + 1));
  }
  if (verdict === undefined) {
    throw new Error(`判据执行异常（judge 裁决输出非 JSON——子 agent 未输出裁决 JSON，capability: ${capability}）: ${output.slice(0, 200)}`);
  }
  return {
    ok: verdict.ok === true ? true : verdict.ok === false ? false : undefined,
    reason: verdict.reason !== undefined && verdict.reason !== null ? String(verdict.reason) : "",
  };
}
