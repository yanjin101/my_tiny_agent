// =============================================================================
// src/workflow/workflow-executor.ts — 执行器（逐步骤推进 + 分支路由 + retry + 超时）
// executeWorkflow(decl, opts)：
//   按声明顺序 + next 引用推进；每步：委派 agent-gateway（spawn `agent-gateway run
//   --capability X --task Y`，带 cwd）→ 有 judge 则求值 → pass → next/done；
//   fail → retry(N)（重试同一步）或 abort（无 retry / retry 耗尽）。
// fatal/null 二分（dsh）：委派通道不可用（agent-gateway 不可执行/输出异常）或判据引擎异常
//   （文件不可读/正则非法/cmd 不可执行/judge 裁决契约破坏，JUDGE_FAILED）= throw 致命穿透；
//   委派失败（子 agent 非 0 退出）= 走 fail 分支（retry/abort），不混为基础设施异常。
// 测试注入：delegate（假委派）+ evaluate（假判据）+ gatewayBin（假命令），零真实 agent-gateway 调用。
// =============================================================================

import { spawnSync } from "node:child_process";

import { evaluateJudge, type JudgeResult } from "./judge-engine.ts";
import { WORKFLOW_ERROR_CODES, type StepResult, type WorkflowDeclaration, type WorkflowResult } from "./types.ts";

/** 委派结果（对齐 agent-gateway RunResult 形态——经 CLI JSON 契约解析，不 import 其代码） */
export interface DelegationResult {
  ok: boolean;
  output: string;
  sessionDir: string;
  exitCode: number;
  elapsedMs: number;
  error?: { code: string; message: string };
}

/** 委派函数（seam：默认 spawn agent-gateway CLI；测试注入假委派） */
export type DelegateFn = (capability: string, task: string, opts: { cwd: string }) => Promise<DelegationResult>;

export interface WorkflowExecutorOptions {
  /** 委派 + 判据工作目录（默认 process.cwd()） */
  cwd?: string;
  /** 起始步骤 id（默认声明第一个步骤；之前步骤标 skipped） */
  startStep?: string;
  /** 整体超时毫秒（默认无——每步开始前检查，超时 → stopReason: timeout） */
  timeoutMs?: number;
  /** 委派 agent-gateway 的可执行文件（默认 "agent-gateway"，可被 WORKFLOW_GATEWAY_BIN 覆盖） */
  gatewayBin?: string;
  /** 测试注入：委派函数（默认 spawn agent-gateway CLI） */
  delegate?: DelegateFn;
  /** 测试注入：判据求值器（默认 judge-engine evaluateJudge） */
  evaluate?: typeof evaluateJudge;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

/** Windows 兼容 spawnSync：先直连（ENOENT = 命令不存在 → 异常穿透）；EINVAL（.cmd shim）→ cmd /c 兜底 */
function spawnCompat(cmd: string, args: string[], opts: Parameters<typeof spawnSync>[2]): ReturnType<typeof spawnSync> {
  const direct = spawnSync(cmd, args, opts);
  if (process.platform === "win32" && direct.error !== undefined) {
    const errno = (direct.error as NodeJS.ErrnoException).code;
    if (errno === "EINVAL") {
      return spawnSync("cmd", ["/c", cmd, ...args], opts);
    }
  }
  return direct;
}

/** 默认委派：spawn `agent-gateway run --capability X --task Y`（带 cwd）→ 解析 CLI JSON 契约 */
function defaultDelegate(gatewayBin: string): DelegateFn {
  return async (capability, task, { cwd }) => {
    const result = spawnCompat(gatewayBin, ["run", "--capability", capability, "--task", task], {
      cwd,
      encoding: "utf8",
      timeout: 600_000,
    });
    if (result.error !== undefined) {
      // 委派通道不可用（agent-gateway 不可执行）= 基础设施异常 → 异常穿透
      throw new Error(`委派通道异常（agent-gateway 不可执行: ${gatewayBin}）: ${result.error.message}`);
    }
    const stdout = typeof result.stdout === "string" ? result.stdout.trim() : "";
    let parsed: { status?: string; data?: Partial<DelegationResult>; code?: string; message?: string; sessionDir?: string; output?: string };
    try {
      parsed = JSON.parse(stdout) as typeof parsed;
    } catch {
      // agent-gateway 输出非结构化 JSON = 通道异常 → 异常穿透
      throw new Error(`委派通道异常（agent-gateway 输出非 JSON，exit=${String(result.status)}）: ${stdout.slice(0, 200)}`);
    }
    if (parsed.status === "ok" && parsed.data !== undefined) {
      return {
        ok: true,
        output: parsed.data.output ?? "",
        sessionDir: parsed.data.sessionDir ?? "",
        exitCode: parsed.data.exitCode ?? 0,
        elapsedMs: parsed.data.elapsedMs ?? 0,
      };
    }
    // 结构化 error 响应（子 agent 委派失败）→ 委派失败，走 fail 分支（非异常）
    return {
      ok: false,
      output: parsed.output ?? "",
      sessionDir: parsed.sessionDir ?? "",
      exitCode: result.status ?? -1,
      elapsedMs: 0,
      error: parsed.code !== undefined ? { code: parsed.code, message: parsed.message ?? "委派失败" } : undefined,
    };
  };
}

/** judge 判据的验证任务文本（基于步骤 task 构造——judge 判据本身只声明 capability）——要求子 agent 只输出一行裁决 JSON（裁决契约） */
function buildJudgeTask(stepId: string, task: string): string {
  return `验证裁决：检查步骤 ${stepId} 委派产出的目标是否达成。任务: ${task}。只输出一行结构化裁决 JSON（不要输出其他任何文本/代码围栏/说明）：{"ok": true|false, "reason": "判据"}——ok=true 表示达标放行。`;
}

/** 执行 workflow 声明 → WorkflowResult（completed/aborted/failed/timeout + steps 数组） */
export async function executeWorkflow(decl: WorkflowDeclaration, opts: WorkflowExecutorOptions = {}): Promise<WorkflowResult> {
  const cwd = opts.cwd ?? process.cwd();
  const timeoutMs = opts.timeoutMs;
  const deadline = timeoutMs !== undefined && timeoutMs > 0 ? Date.now() + timeoutMs : undefined;
  const gatewayBin = opts.gatewayBin ?? process.env.WORKFLOW_GATEWAY_BIN ?? "agent-gateway";
  const delegate = opts.delegate ?? defaultDelegate(gatewayBin);
  const evaluate = opts.evaluate ?? evaluateJudge;
  const log = opts.log ?? (() => {});

  const steps = decl.steps;
  const stepIndex = new Map(steps.map((s, i) => [s.id, i]));

  // 起始步骤校验（--step 引用不存在 → UNKNOWN_STEP）
  const startId = opts.startStep ?? steps[0]!.id;
  const startIdx = stepIndex.get(startId);
  if (startIdx === undefined) {
    throw withCode(WORKFLOW_ERROR_CODES.UNKNOWN_STEP, `起始步骤不存在: ${startId}（list 查看步骤）`);
  }

  const results: StepResult[] = [];
  // 起始步骤之前（声明顺序）标 skipped（未执行）
  for (const step of steps.slice(0, startIdx)) {
    results.push({ stepId: step.id, status: "skipped", retryCount: 0 });
  }

  const failResult = (stopReason: WorkflowResult["stopReason"], code: string, message: string): WorkflowResult => ({
    ok: false,
    meta: decl.meta,
    steps: results,
    stopReason,
    error: { code, message },
  });
  const timedOut = (): boolean => deadline !== undefined && Date.now() > deadline;

  let currentId = startId;
  const visited = new Set<string>();
  let guard = 0;

  while (true) {
    if (timedOut()) {
      return failResult("timeout", WORKFLOW_ERROR_CODES.TIMEOUT, `整体超时（>${timeoutMs}ms）`);
    }
    const step = steps[stepIndex.get(currentId)!]!;
    // 环检测：next 引用形成环（重复进入同一步）→ failed（运行时结构错误，不重试）
    if (visited.has(step.id)) {
      return failResult("failed", WORKFLOW_ERROR_CODES.INVALID_DECLARATION, `步骤引用形成环（重复进入 ${step.id}）`);
    }
    visited.add(step.id);
    if (++guard > steps.length + 64) {
      return failResult("failed", WORKFLOW_ERROR_CODES.INVALID_DECLARATION, `执行步数超限（防死循环）`);
    }

    log(`→ 步骤 ${step.id}（capability: ${step.capability}）`);

    // 单步执行（含 fail → retry 循环）
    let retryCount = 0;
    let stepResult: StepResult;
    while (true) {
      if (timedOut()) {
        return failResult("timeout", WORKFLOW_ERROR_CODES.TIMEOUT, `整体超时（>${timeoutMs}ms）`);
      }
      const delegation = await delegate(step.capability, step.task, { cwd });
      // 委派耗时可能跨过 deadline——委派完成后复查整体超时（timeoutMs 语义 = 执行整体时长）
      if (timedOut()) {
        return failResult("timeout", WORKFLOW_ERROR_CODES.TIMEOUT, `整体超时（>${timeoutMs}ms）`);
      }

      // 委派 ok 且无 judge → pass；委派 ok 且有 judge → 判据决定 pass/fail；委派失败 → fail
      if (delegation.ok) {
        if (step.judge === undefined) {
          stepResult = { stepId: step.id, status: "pass", delegation, retryCount };
          break;
        }
        let judgeOutcome: JudgeResult;
        try {
          judgeOutcome = await evaluate(step.judge, cwd, {
            gatewayBin,
            judgeTask: buildJudgeTask(step.id, step.task),
          });
        } catch (e) {
          // 判据引擎异常（文件不可读/正则非法/cmd 不可执行/judge 裁决契约破坏）= 基础设施异常 → fatal 穿透。
          // judge-engine 抛裸 Error，JUDGE_FAILED 码在此层统一包接——CLI catch 透传该码而非兜底 ERR_WORKFLOW。
          const message = e instanceof Error ? e.message : String(e);
          throw withCode(WORKFLOW_ERROR_CODES.JUDGE_FAILED, `判据执行异常（步骤 ${step.id}）: ${message}`);
        }
        stepResult = {
          stepId: step.id,
          status: judgeOutcome.passed ? "pass" : "fail",
          delegation,
          judge: { kind: step.judge.kind, passed: judgeOutcome.passed, detail: judgeOutcome.detail },
          retryCount,
        };
        if (judgeOutcome.passed) break;
        log(`  ✗ judge 未通过: ${judgeOutcome.detail}`);
      } else {
        stepResult = {
          stepId: step.id,
          status: "fail",
          delegation,
          retryCount,
        };
        log(`  ✗ 委派失败: ${delegation.error?.message ?? "未给出原因"}`);
      }

      // fail 分支：retry（未耗尽）→ 重试同一步；否则 abort
      const retries = step.fail?.action === "retry" ? (step.fail.retries ?? 1) : 0;
      if (retryCount < retries) {
        retryCount++;
        log(`  ↻ 重试（${retryCount}/${retries}）`);
        continue;
      }
      // 无 retry / retry 耗尽 → abort
      results.push(stepResult);
      return failResult("aborted", WORKFLOW_ERROR_CODES.ABORTED, `步骤 ${step.id} 失败且重试耗尽 → abort`);
    }

    results.push(stepResult);
    if (step.pass === "done") {
      return { ok: true, meta: decl.meta, steps: results, stopReason: "completed" };
    }
    currentId = step.next!;
  }
}

/** 抛带错误码的异常（CLI 层 catch 转 error 响应） */
function withCode(code: string, message: string): Error {
  const e = new Error(message);
  (e as { code?: string }).code = code;
  return e;
}
