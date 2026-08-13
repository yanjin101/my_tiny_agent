// =============================================================================
// src/workflow/workflow-executor.ts — 执行器（逐步骤推进 + 分支路由 + retry + 超时）
// executeWorkflow(decl, opts)：
//   按声明顺序 + next 引用推进；每步：委派 capability 服务（同进程 cordis ctx 装配 +
//   ctx.capabilities.delegate(task, {capability, cwd})，plan 44 改造——不再 spawn agent-gateway CLI）
//   → 有 judge 则求值 → pass → next/done；fail → retry(N)（重试同一步）或 abort（无 retry / retry 耗尽）。
// fatal/null 二分（dsh）：判据引擎异常（文件不可读/正则非法/cmd 不可执行/judge 裁决契约破坏，
//   JUDGE_FAILED）= throw 致命穿透；委派失败（delegate 返回 ok=false）= 走 fail 分支（retry/abort），
//   不混为基础设施异常。
// 测试注入：delegate（假委派）+ evaluate（假判据）+ loadCapability（假声明），零真实 kimi 调用。
// plan 45：delegate 前能力前提断言（assertCapabilityPrereq）+ 任务上下文注入（buildTaskContext）——
//   --instance 实例文件 + step inputs 业务文件 → 追加到委派 task；文件缺失 fail-loud（INPUTS_MISSING）。
// plan 48：step type 分流（缺省 delegate——向后兼容）——self 纯门禁（不调 delegate 只跑 judge，
//   无 StepResult.delegation；loader shape 校验已保证 judge 存在）/ delegate 委派 + 判据（现状行为）；
//   两类步骤共用 judge-engine 求值 + 分支路由（无逻辑分叉）。
//   对抗式审查 🟡-1 修复：judge 判据能力前提断言抽成 assertJudgePrereq（从 assertCapabilityPrereq 抽出共用）——
//   self 分支跑 judge 前同样断言（judge.kind === "judge" 时 capability 存在 + outputContract），
//   不存在的验证 capability → CAPABILITY_PREREQ fail-loud 不进判据（此前被当业务失败反复 retry）。
// plan 49：单步门禁（--step）——WorkflowExecutorOptions.singleStep=true 时跑完起始步即停
//   （不执行 currentId = step.next!，后续步骤不连锁）；起始步骤仍由 startStep 指定（之前步骤标 skipped）；
//   缺省（无 singleStep）= 从起始步沿 next 链连锁跑到 done（向后兼容存量）。单步/连锁共用同一
//   单步执行逻辑（self 跑 judge / delegate 委派+判据），无逻辑分叉。
// plan 50：声明变量 {instance_file}——{instance_file} 替换为 --instance 传的实例文件路径
//   （file 判据 path/grep path/cmd command/task 文本都替换，最小面）；instance 未定义且声明引用该变量
//   → INVALID_DECLARATION fail-loud（执行前 assertVariablesBound 检查 + 执行时逐字段
//   resolveInstanceFile 替换——buildTaskContext（task）/ resolveJudgeVariables（判据））。
//   plan 50 🟡-1 修复（对抗式审查处置，用户拍板 A 单步只查执行步）：assertVariablesBound 检查范围按模式——
//   连锁模式全声明检查（早报错不跑一半才报）/ 单步门禁（singleStep）只查将执行的那一步（从 startIdx 起——
//   前面步骤引用变量不影响本次运行，--step 排障指向实际运行步骤）。
// =============================================================================

import { readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import { Context } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "../capability/index.ts";
import type { JudgeService } from "../judge-service/types.ts";
import { evaluateJudge, type JudgeResult } from "./judge-engine.ts";
import { WORKFLOW_ERROR_CODES, type DelegateFn, type LoadCapabilityFn, type StepJudge, type StepResult, type WorkflowDeclaration, type WorkflowResult, type WorkflowStep } from "./types.ts";

export type { DelegateFn, DelegationResult } from "./types.ts";

export interface WorkflowExecutorOptions {
  /** 委派 + 判据工作目录（默认 process.cwd()） */
  cwd?: string;
  /** 起始步骤 id（默认声明第一个步骤；之前步骤标 skipped） */
  startStep?: string;
  /** plan 49：单步门禁——跑完起始步即停（不执行 next 链，后续步骤不连锁）；缺省 = 从起始步连锁跑到 done */
  singleStep?: boolean;
  /** 整体超时毫秒（默认无——每步开始前检查，超时 → stopReason: timeout） */
  timeoutMs?: number;
  /** plan 45：任务实例文件路径（--instance）——执行器读取内容/路径，注入每步委派 task 上下文块（所有步骤共享同一任务实例上下文） */
  instance?: string;
  /** plan 45 测试注入：capability 声明加载器（默认同进程 capability 服务 ctx.capabilities.load；测试注入 mock 替身） */
  loadCapability?: LoadCapabilityFn;
  /** 测试注入：委派函数（默认同进程 capability 服务 delegate） */
  delegate?: DelegateFn;
  /** 测试注入：判据求值器（默认 judge-engine evaluateJudge） */
  evaluate?: typeof evaluateJudge;
  /** plan 47 测试注入：judge 判据服务（默认 judge-engine 惰性 ctx 装配 ctx.judge——测试注入替身） */
  judgeService?: JudgeService;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

/** 模块级惰性 ctx promise（进程内复用装配一次——App scope，capability 服务无状态；fiber 启动异步需 await） */
let capabilitiesCtxPromise: Promise<Context> | undefined;

async function getCapabilitiesCtx(): Promise<Context> {
  capabilitiesCtxPromise ??= (async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService); // 等 fiber 装载完成（Service 构造注册 ctx.capabilities）
    return ctx;
  })();
  return capabilitiesCtxPromise;
}

/** 默认委派：同进程 cordis ctx 装配 capability 插件 → ctx.capabilities.delegate（不再 spawn CLI） */
function makeCapabilitiesDelegate(): DelegateFn {
  return async (capability, task, { cwd }) => {
    const ctx = await getCapabilitiesCtx();
    return ctx.capabilities.delegate(task, { capability, cwd });
  };
}

/** judge 判据的验证任务文本（基于步骤 task 构造——含 plan 45 注入的任务实例上下文；judge 判据本身只声明 capability）——要求子 agent 只输出一行裁决 JSON（裁决契约） */
function buildJudgeTask(stepId: string, task: string): string {
  return `验证裁决：检查步骤 ${stepId} 委派产出的目标是否达成。任务: ${task}。只输出一行结构化裁决 JSON（不要输出其他任何文本/代码围栏/说明）：{"ok": true|false, "reason": "判据"}——ok=true 表示达标放行。`;
}

/** 读单个业务文件 → 内容（路径不存在/不可读 → throw INPUTS_MISSING，fail-loud 声明即契约） */
function readContextFile(path: string, cwd: string): string {
  const abs = isAbsolute(path) ? path : join(cwd, path);
  try {
    return readFileSync(abs, "utf-8");
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw withCode(
      WORKFLOW_ERROR_CODES.INPUTS_MISSING,
      `任务上下文文件读取失败: ${path}（${message}）——--instance/inputs 声明即契约，文件缺失不静默跳过（fail-loud 不进委派）`,
    );
  }
}

/** plan 50：声明变量 {instance_file}（唯一变量——run --instance 传的当前任务实例文件路径；最小面不做通用变量机制） */
const INSTANCE_FILE_VAR = "{instance_file}";

/**
 * {instance_file} 变量替换（plan 50，纯函数）：把文本中的 {instance_file} 替换为 instance 路径。
 * 文本未引用变量 → 原样返回（零回归）；instance 未定义且文本引用变量 → throw INVALID_DECLARATION
 * （变量未绑定 fail-loud，不静默吞——错误消息指明 run 需 --instance）。
 * where = 错误消息定位（如 "步骤 orient 的 task"）。
 */
export function resolveInstanceFile(text: string, instance: string | undefined, where?: string): string {
  if (!text.includes(INSTANCE_FILE_VAR)) return text;
  if (instance === undefined || instance.trim().length === 0) {
    throw withCode(
      WORKFLOW_ERROR_CODES.INVALID_DECLARATION,
      `变量 {instance_file} 未绑定（${where ?? "声明"}）——声明引用了 {instance_file} 但 run 未传 --instance（fail-loud，请用 workflow run --instance <实例文件路径>）`,
    );
  }
  return text.split(INSTANCE_FILE_VAR).join(instance.trim());
}

/** 收集步骤声明中可能引用 {instance_file} 的文本字段（task + 判据：file path/grep path/cmd command——最小面，grep pattern 不替换） */
function collectVariableRefs(step: WorkflowStep): Array<{ text: string; where: string }> {
  const refs: Array<{ text: string; where: string }> = [{ text: step.task, where: `步骤 ${step.id} 的 task` }];
  const judge = step.judge;
  if (judge !== undefined) {
    if (judge.kind === "file") refs.push({ text: judge.path, where: `步骤 ${step.id} 的 judge file 判据` });
    else if (judge.kind === "grep") refs.push({ text: judge.path, where: `步骤 ${step.id} 的 judge grep 判据` });
    else if (judge.kind === "cmd") refs.push({ text: judge.command, where: `步骤 ${step.id} 的 judge cmd 判据` });
  }
  return refs;
}

/**
 * plan 50：{instance_file} 绑定检查（执行前 fail-loud——所有步骤共用同一 --instance，早报错不跑一半才报；执行时逐字段替换）。
 * plan 50 🟡-1 修复（对抗式审查处置，用户拍板 A 单步只查执行步）：检查范围由 scope 控制——
 *   连锁模式（scope undefined）= 全声明检查（早报错不跑一半才报）；单步门禁（scope = { fromIndex }）=
 *   只查将执行的那一步（从 startIdx 起）——前面步骤引用变量不影响本次运行（develop.md 仅 orient 引用
 *   {instance_file}，--step design 不带 --instance 不应报指向 orient 的错误，排障不误导）。
 */
function assertVariablesBound(decl: WorkflowDeclaration, instance: string | undefined, scope?: { fromIndex: number }): void {
  if (instance !== undefined && instance.trim().length > 0) return; // 已绑定——执行时逐字段替换
  const steps = scope === undefined ? decl.steps : decl.steps.slice(scope.fromIndex);
  for (const step of steps) {
    for (const ref of collectVariableRefs(step)) {
      if (ref.text.includes(INSTANCE_FILE_VAR)) {
        throw withCode(
          WORKFLOW_ERROR_CODES.INVALID_DECLARATION,
          `变量 {instance_file} 未绑定（${ref.where}）——声明引用了 {instance_file} 但 run 未传 --instance（fail-loud，请用 workflow run --instance <实例文件路径>）`,
        );
      }
    }
  }
}

/** plan 50：判据字段 {instance_file} 替换（file path/grep path/cmd command——judge 类型 capability 名不替换）——判据求值前调用。
 *  判据路径规范化：{instance_file} 替换出的绝对路径 → 相对 cwd（evaluateJudge 的 file/grep 判据
 *  join(cwd, path) 语义 = 相对路径；win32 join(cwd, 绝对路径) 不重置拼接成「cwd + 绝对路径」直接进判据假阴性"文件不存在"——
 *  而 --instance 文件内容读取（readContextFile）已支持绝对路径，行为不对称会迷惑。绝对 → 相对 cwd 后 join 还原原路径）。 */
function resolveJudgeVariables(judge: StepJudge, instance: string | undefined, cwd: string): StepJudge {
  if (judge.kind === "file") return { ...judge, path: toJudgePath(resolveInstanceFile(judge.path, instance, "judge file 判据"), cwd) };
  if (judge.kind === "grep") return { ...judge, path: toJudgePath(resolveInstanceFile(judge.path, instance, "judge grep 判据"), cwd) };
  if (judge.kind === "cmd") return { ...judge, command: resolveInstanceFile(judge.command, instance, "judge cmd 判据") };
  return judge;
}

/** 判据路径规范化：绝对路径 → 相对 cwd（evaluateJudge 的 file/grep 判据 join(cwd, path)——相对路径语义） */
function toJudgePath(path: string, cwd: string): string {
  return isAbsolute(path) ? relative(cwd, path) : path;
}

/**
 * 任务上下文注入（plan 45，纯函数）：task + 上下文块拼接（不做模板变量渲染——dsh"业务文件以数据形式进入"）。
 * plan 50：task 文本先做 {instance_file} 变量替换（→ --instance 路径；无 --instance 引用 → INVALID_DECLARATION——
 *   执行前 assertVariablesBound 已全声明检查，此处兜底直接调用场景）。
 * 上下文块：--instance 实例文件（所有步骤共享）+ step inputs 业务文件（每步独立）——各文件路径 + 内容追加到 task。
 * 无 instance/inputs → 原样返回 task（行为与旧版一致，回归）。
 * 文件读取失败（ENOENT）→ throw INPUTS_MISSING（fail-loud）。
 */
export function buildTaskContext(task: string, opts: { instance?: string; inputs?: string[]; cwd: string }): string {
  const taskText = resolveInstanceFile(task, opts.instance, "task");
  const blocks: string[] = [];
  if (opts.instance !== undefined && opts.instance.trim().length > 0) {
    const path = opts.instance.trim();
    blocks.push(`【任务实例上下文（--instance）】实例文件路径: ${path}\n实例文件内容:\n${readContextFile(path, opts.cwd)}`);
  }
  for (const rel of opts.inputs ?? []) {
    blocks.push(`【步骤业务文件（inputs）】路径: ${rel}\n文件内容:\n${readContextFile(rel, opts.cwd)}`);
  }
  if (blocks.length === 0) return taskText;
  return `${taskText}\n\n---\n\n${blocks.join("\n\n---\n\n")}`;
}

/**
 * judge 判据能力前提断言（plan 48 🟡-1 修复：从 assertCapabilityPrereq 抽出，self/delegate 共用——
 * self 纯门禁跑 judge 前同样断言，防"不存在的验证 capability 被当业务失败反复 retry"而非明确报声明不存在）：
 * step.judge.kind === "judge" 时，judge 判据引用的 capability 声明存在 + outputContract 非空（裁决 JSON 契约）。
 * 非 judge 判据（file/grep/cmd）无断言（确定性判据不委派）。
 * 不满足 → throw CAPABILITY_PREREQ。
 */
function assertJudgePrereq(step: WorkflowStep, loadCapability: LoadCapabilityFn): void {
  if (step.judge?.kind !== "judge") return;
  const judgeDecl = loadCapability(step.judge.capability);
  if (judgeDecl === undefined) {
    throw withCode(WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ, `judge 判据 capability 声明不存在: ${step.judge.capability}（步骤 ${step.id}）——能力前提断言失败，不进入委派/判据`);
  }
  if (judgeDecl.outputContract === undefined || judgeDecl.outputContract.trim().length === 0) {
    throw withCode(WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ, `judge 判据 capability 缺少 outputContract: ${step.judge.capability}（步骤 ${step.id}）——裁决 JSON 契约缺失，不进入委派/判据`);
  }
}

/**
 * delegate 前能力前提断言（plan 45，fail-loud 不进委派——防"委派了才发现形态不对"的晚失败，对齐 dsh tool-ralph requireFreshProvider）：
 *   - step.capability 声明必须存在（loadCapability 非 undefined）
 *   - judge 判据能力前提断言（judge.kind === "judge" 时 capability 存在 + outputContract 非空）——共用 assertJudgePrereq
 * 不满足 → throw CAPABILITY_PREREQ。
 */
function assertCapabilityPrereq(step: WorkflowStep, loadCapability: LoadCapabilityFn): void {
  if (step.capability === undefined || loadCapability(step.capability) === undefined) {
    throw withCode(WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ, `capability 声明不存在: ${String(step.capability)}（步骤 ${step.id}）——delegate 前能力前提断言失败，不进入委派`);
  }
  assertJudgePrereq(step, loadCapability);
}

/** 执行 workflow 声明 → WorkflowResult（completed/aborted/failed/timeout + steps 数组） */
export async function executeWorkflow(decl: WorkflowDeclaration, opts: WorkflowExecutorOptions = {}): Promise<WorkflowResult> {
  const cwd = opts.cwd ?? process.cwd();
  const timeoutMs = opts.timeoutMs;
  const deadline = timeoutMs !== undefined && timeoutMs > 0 ? Date.now() + timeoutMs : undefined;
  const delegate = opts.delegate ?? makeCapabilitiesDelegate();
  const evaluate = opts.evaluate ?? evaluateJudge;
  const log = opts.log ?? (() => {});
  // plan 45：capability 声明加载器——默认同进程 capability 服务 ctx.capabilities.load（服务方法，import services 层；
  // 不直接 import capability runtime/——模块级边界 check 强制（workflow 红线），runtime/ 子路径细分 check 拦不了靠自觉）；
  // 测试注入 mock 替身
  let loadCapability: LoadCapabilityFn;
  if (opts.loadCapability !== undefined) {
    loadCapability = opts.loadCapability;
  } else {
    const ctx = await getCapabilitiesCtx();
    loadCapability = (name) => ctx.capabilities.load(name);
  }

  const steps = decl.steps;
  const stepIndex = new Map(steps.map((s, i) => [s.id, i]));

  // 起始步骤校验（--step 引用不存在 → UNKNOWN_STEP）
  const startId = opts.startStep ?? steps[0]!.id;
  const startIdx = stepIndex.get(startId);
  if (startIdx === undefined) {
    throw withCode(WORKFLOW_ERROR_CODES.UNKNOWN_STEP, `起始步骤不存在: ${startId}（list 查看步骤）`);
  }

  // plan 50：声明变量 {instance_file} 绑定检查（执行前 fail-loud——所有步骤共用同一 --instance，
  // 早报错不跑一半才报；执行时逐字段替换在 buildTaskContext（task）+ resolveJudgeVariables（判据））
  // plan 50 🟡-1 修复（对抗式审查处置，用户拍板 A 单步只查执行步）：单步门禁（singleStep）只查将执行的
  // 那一步（从 startIdx 起）——前面步骤引用变量不影响本次运行（--step 排障指向实际运行步骤）；
  // 连锁模式保持全声明检查（早报错不跑一半才报）
  assertVariablesBound(decl, opts.instance, opts.singleStep ? { fromIndex: startIdx } : undefined);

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

    // plan 48：step type 分流（缺省 delegate——向后兼容存量声明）——self 纯门禁（跳过委派只跑判据）/
    // delegate 委派 + 判据；两类步骤共用判据引擎/分支路由（无逻辑分叉）
    const stepType = step.type ?? "delegate";
    log(`→ 步骤 ${step.id}（${stepType === "self" ? "self 纯门禁（不委派）" : `capability: ${step.capability}`}）`);

    // 单步执行（含 fail → retry 循环）
    let retryCount = 0;
    let stepResult: StepResult;
    if (stepType === "self") {
      // plan 48：self 纯门禁——不调 delegate 只跑 judge（loader shape 校验已保证 judge 存在）；
      // 任务上下文注入照常（inputs 声明即契约——缺失 fail-loud；judge 验证上下文消费）
      // plan 48 🟡-1 修复：judge 判据能力前提断言（judge.kind === "judge" 时 capability 存在 + outputContract）——
      // 不满足 → CAPABILITY_PREREQ fail-loud 不进判据（此前跳过断言 → 不存在的验证 capability 被当业务失败反复 retry）
      assertJudgePrereq(step, loadCapability);
      const taskWithContext = buildTaskContext(step.task, { instance: opts.instance, inputs: step.inputs, cwd });
      while (true) {
        if (timedOut()) {
          return failResult("timeout", WORKFLOW_ERROR_CODES.TIMEOUT, `整体超时（>${timeoutMs}ms）`);
        }
        let judgeOutcome: JudgeResult;
        try {
          // plan 50：判据字段 {instance_file} 替换（file path/grep path/cmd command——判据求值前）
          judgeOutcome = await evaluate(resolveJudgeVariables(step.judge!, opts.instance, cwd), cwd, {
            delegate,
            judgeTask: buildJudgeTask(step.id, taskWithContext),
            // plan 47：judge 判据服务注入（测试透传替身；undefined → judge-engine 惰性 ctx 装配 ctx.judge）
            judgeService: opts.judgeService,
            // step 级 cmd 判据统一超时（judge-timeout-ms 声明；undefined → judge-engine 缺省 60s）
            judgeTimeoutMs: step.judgeTimeoutMs,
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
          judge: { kind: step.judge!.kind, passed: judgeOutcome.passed, detail: judgeOutcome.detail },
          retryCount,
        };
        if (judgeOutcome.passed) break;
        log(`  ✗ judge 未通过: ${judgeOutcome.detail}`);
        // fail 分支：retry（未耗尽）→ 重试同一步；否则 abort
        const retries = step.fail?.action === "retry" ? (step.fail.retries ?? 1) : 0;
        if (retryCount < retries) {
          retryCount++;
          log(`  ↻ 重试（${retryCount}/${retries}）`);
          continue;
        }
        results.push(stepResult);
        return failResult("aborted", WORKFLOW_ERROR_CODES.ABORTED, `步骤 ${step.id} 判据未通过且重试耗尽 → abort`);
      }
    } else {
      // delegate（或缺省）：委派 + 判据（现状行为）
      // plan 45：delegate 前能力前提断言（capability 声明存在 + judge 判据需 outputContract）——不满足 fail-loud 不进委派
      assertCapabilityPrereq(step, loadCapability);

      // plan 45：任务上下文注入（--instance 实例文件 + step inputs 业务文件 → 追加到 task；文件缺失 INPUTS_MISSING）
      const taskWithContext = buildTaskContext(step.task, { instance: opts.instance, inputs: step.inputs, cwd });
      while (true) {
        if (timedOut()) {
          return failResult("timeout", WORKFLOW_ERROR_CODES.TIMEOUT, `整体超时（>${timeoutMs}ms）`);
        }
        const delegation = await delegate(step.capability!, taskWithContext, { cwd });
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
            // plan 45 审查（agent-163 🟡-1）：judge 验证委派用注入后的 taskWithContext（含 --instance/inputs 上下文块），
            // 与主委派一致——验证子 agent 拿得到任务实例上下文（此前用原始 step.task 会丢失）
            // plan 50：判据字段 {instance_file} 替换（file path/grep path/cmd command——判据求值前）
            judgeOutcome = await evaluate(resolveJudgeVariables(step.judge, opts.instance, cwd), cwd, {
              delegate,
              judgeTask: buildJudgeTask(step.id, taskWithContext),
              // plan 47：judge 判据服务注入（测试透传替身；undefined → judge-engine 惰性 ctx 装配 ctx.judge）
              judgeService: opts.judgeService,
              // step 级 cmd 判据统一超时（judge-timeout-ms 声明；undefined → judge-engine 缺省 60s）
              judgeTimeoutMs: step.judgeTimeoutMs,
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
    } // plan 48：delegate（或缺省）分支结束

    results.push(stepResult);
    if (step.pass === "done") {
      return { ok: true, meta: decl.meta, steps: results, stopReason: "completed" };
    }
    // plan 49：单步门禁——跑完当前步即停（不执行 currentId = step.next!，后续步骤不连锁）；
    // 单步模式 step.pass 可能 = next——返回 completed 即可（与 done 同语义：主 agent 干完一阶段跑一次轻量门禁）
    if (opts.singleStep) {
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
