// =============================================================================
// src/workflow/judge-engine.ts — 判据引擎（确定性 + judge 委派）
// evaluateJudge(judge, cwd, opts)：
//   file  → statSync isFile（文件存在 = pass；目录不算 = 不 pass 非异常；不存在 = 不 pass 非异常）
//   grep  → readFile + 正则命中（文件不可读/正则非法 = 异常穿透 throw）
//   cmd   → spawnSync 退出码 0 = pass（命令不存在 = 异常穿透 throw）
//   judge → 改调 JudgeService（plan 47：ctx.judge.judge(task, {capability, cwd, delegate})——
//           JudgeService 内部委派 capability 服务 + 二次解析裁决 JSON {ok, reason}）：
//           裁决 ok=true pass / ok=false fail（detail 带 reason）/ 委派通道失败 = fail（非异常）
//           / 裁决契约破坏 = throw（fatal 穿透，parseJudgeVerdict 抛裸 Error，executor 包 JUDGE_FAILED）
// fatal/null 二分（dsh）：判据执行异常（命令不存在/文件不可读/裁决契约破坏）= throw 致命穿透，
//   不混为 fail——fail 只表示"判据求值完成但未通过"。
// parseJudgeVerdict 为导出（judge-service 复用——不重写解析逻辑，plan 44 死代码教训）。
// =============================================================================

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

import { Context } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "../capability/index.ts";
import { JudgeService } from "../judge-service/index.ts";
import type { DelegateFn } from "./types.ts";
import type { StepJudge } from "./types.ts";

export interface JudgeResult {
  passed: boolean;
  detail: string;
}

export interface JudgeEngineOptions {
  /** judge 判据委派函数（透传 JudgeService——测试注入替身；默认经 JudgeService 惰性 ctx 装配 capability 服务 delegate） */
  delegate?: DelegateFn;
  /** judge 判据的验证任务文本（缺省用模板——验证上一步委派产物是否达标） */
  judgeTask?: string;
  /** plan 47 测试注入：judge 判据服务（默认经惰性 ctx 装配 ctx.judge——executor 路径透传注入替身） */
  judgeService?: JudgeService;
  /** 步骤级 cmd 判据超时（毫秒，可选——executor 从步骤声明 judge-timeout-ms 透传；缺省 60s） */
  judgeTimeoutMs?: number;
  /** 测试注入：spawnSync（默认 node:child_process spawnSync，cmd 判据用） */
  spawn?: typeof spawnSync;
}

/** 模块级惰性 ctx promise（judge-engine 独立使用 evaluateJudge 时默认装配 ctx.judge；executor 路径传注入 delegate/judgeService） */
let judgeCtxPromise: Promise<Context> | undefined;

async function getJudgeCtx(): Promise<Context> {
  judgeCtxPromise ??= (async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService); // 等 fiber 装载完成（Service 构造注册 ctx.capabilities）
    await ctx.plugin(JudgeService); // 等 fiber 装载完成（Service 构造注册 ctx.judge）
    return ctx;
  })();
  return judgeCtxPromise;
}

/** 默认 judge 服务：同进程 cordis ctx 装配 capability + judge 插件 → ctx.judge（惰性单例） */
async function resolveJudgeService(): Promise<JudgeService> {
  const ctx = await getJudgeCtx();
  return ctx.judge;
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
 * Windows PATH 中是否存在 {cmd}.cmd/.bat shim（npm 等包管理器只装 .cmd shim、无同名 .exe）。
 * 坑：shim 存在 ≠ 命令不存在——直连 ENOENT 不能直接判定"命令不存在"。
 */
function hasCmdShimOnPath(cmd: string): boolean {
  const dirs = (process.env.PATH ?? "").split(delimiter).filter((d) => d.length > 0);
  for (const dir of dirs) {
    if (existsSync(join(dir, `${cmd}.cmd`)) || existsSync(join(dir, `${cmd}.bat`))) return true;
  }
  return false;
}

/**
 * Windows 兼容 spawnSync：先直连（node.exe 等 exe 正常执行）；
 * EINVAL（.cmd shim 直连的典型错误）→ cmd /c 兜底；
 * ENOENT 且 PATH 内存在 {cmd}.cmd/.bat shim（坑：npm 只有 npm.cmd 无 npm.exe，
 *   直连报 ENOENT 而非 EINVAL——shim 存在 ≠ 命令不存在，不能误判穿透）→ cmd /c 兜底；
 * 真命令不存在（ENOENT + PATH 无 shim）→ 异常穿透。
 * 命令不存在的判定 = 直连 ENOENT + PATH 无 shim，不依赖 stderr 文本（Windows cmd 输出 GBK，UTF-8 解码乱码）。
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
    if (errno === "EINVAL" || (errno === "ENOENT" && hasCmdShimOnPath(cmd))) {
      // .cmd/.bat shim（ENOENT 时 shim 文件已被 PATH 检查确认存在）→ cmd /c 兜底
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
      // plan 51：绝对路径直接用（不 join——win32 join(cwd, 绝对路径) 拼垃圾假阴性）/ 相对 join(cwd, path)（现状）
      const path = isAbsolute(judge.path) ? judge.path : join(base, judge.path);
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
      // plan 51：绝对路径直接用（不 join）/ 相对 join(cwd, path)（现状）
      const path = isAbsolute(judge.path) ? judge.path : join(base, judge.path);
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
      // 超时优先级：opts.judgeTimeoutMs（步骤声明级 judge-timeout-ms）> judge.timeoutMs（cmd 判据级）> 缺省 60s——
      // 全量验证命令（npm test/npm run verify）>60s，写死 60s 会 ETIMEDOUT 误报 fatal（bug 修复）
      const timeoutMs = opts.judgeTimeoutMs ?? judge.timeoutMs ?? 60_000;
      const result = spawnCompat(spawn, cmdName!, cmdArgs, { cwd: base, encoding: "utf8", timeout: timeoutMs });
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
      // plan 47 改调：judge 分支的委派 + 裁决解析收敛到 JudgeService（ctx.judge.judge——单一实现消内联，
      // 不重写 parseJudgeVerdict）。delegate 经 opts 透传 JudgeService（测试注入替身）；默认经惰性 ctx
      // 装配 ctx.judge。外部行为语义不变：委派通道失败 = fail（非异常）/ 裁决契约破坏 = throw（fatal）。
      const task = opts.judgeTask ?? defaultJudgeTask(judge.capability);
      const judgeService = opts.judgeService ?? await resolveJudgeService();
      const verdict = await judgeService.judge(task, {
        capability: judge.capability,
        cwd: base,
        delegate: opts.delegate,
      });
      if (verdict.ok === true) {
        return { passed: true, detail: `judge 验证通过（capability: ${judge.capability}）${verdict.reason !== "" ? `: ${verdict.reason.slice(0, 200)}` : ""}` };
      }
      // 裁决 ok=false / 委派通道失败（fail 裁决）→ 验证未通过（fail，非异常）——detail 带 reason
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
 * export：judge-service 复用（plan 47——裁决解析单一实现，不重写）。
 */
export function parseJudgeVerdict(output: string, capability: string): { ok: boolean | undefined; reason: string } {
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
