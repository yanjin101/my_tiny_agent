// =============================================================================
// src/judge-service/services/judge.ts — JudgeService（cordis Service，ctx.judge）
// 三件套：
//   - Service 子类 + super(ctx, "judge") 注册服务（cordis-tutorial 三形态之一：类插件）
//   - declare module "@deepseek-ai/cordis" 类型合并——ctx.judge 在各处通过类型检查
//   - ctx.plugin(JudgeService) 挂载（见 index.ts apply）
// 复用边界（薄服务壳，零重复实现——plan 44 死代码教训）：
//   - 委派 = capability 服务 delegate（默认经惰性 ctx 装配；测试注入 delegate 替身）
//   - 裁决解析 = 复用 judge-engine 的 parseJudgeVerdict（导出复用，不重写）
//   - judge-engine 的 judge 分支改调本服务（单一实现消内联——judge 判据唯一实现路径）
// 语义（对齐 judge-engine 现有行为，改调前后外部行为零变化）：
//   - 委派通道层失败（delegate 返回 error / ok=false）→ {ok:false} fail 裁决（非 throw）
//   - 裁决契约破坏（空/非 JSON）→ throw fatal（VERDICT_INVALID，消息原样——judge-engine 包 JUDGE_FAILED）
// Scope：JudgeService = App（cordis ctx 管理生命周期，进程内无状态持有）。
// =============================================================================

import { Context, Service } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "../../capability/index.ts";
import { parseJudgeVerdict } from "../../workflow/judge-engine.ts";
import type { DelegationResult } from "../../workflow/types.ts";
import { JUDGE_ERROR_CODES, type JudgeOptions, type JudgeVerdict } from "../types.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    judge: JudgeService;
  }
}

/** 抛带错误码的异常（CLI 层 catch 转 error 响应） */
function withCode(code: string, message: string): Error {
  const e = new Error(message);
  (e as { code?: string }).code = code;
  return e;
}

/** 模块级惰性 ctx promise（默认委派：装配 capability 插件 → ctx.capabilities.delegate——进程内复用装配一次） */
let capabilitiesCtxPromise: Promise<Context> | undefined;

async function getCapabilitiesCtx(): Promise<Context> {
  capabilitiesCtxPromise ??= (async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService); // 等 fiber 装载完成（Service 构造注册 ctx.capabilities）
    return ctx;
  })();
  return capabilitiesCtxPromise;
}

/** 默认委派：同进程 capability 服务 delegate（经惰性 ctx 装配——不真实 spawn kimi 以外的通道） */
async function defaultDelegate(capability: string, task: string, opts: { cwd: string; timeoutMs?: number }): Promise<DelegationResult> {
  const ctx = await getCapabilitiesCtx();
  return ctx.capabilities.delegate(task, { capability, cwd: opts.cwd, timeoutMs: opts.timeoutMs });
}

/** judge 服务（ctx.judge：judge 委派验证 capability + 裁决解析）——cordis Service 子类即类插件；
 *  与 types.ts interface JudgeService 同名声明合并（实例类型 = interface 签名 + class 实现，capability 同模式） */
export class JudgeService extends Service {
  constructor(ctx: Context) {
    super(ctx, "judge");
  }

  /** 委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON → JudgeVerdict {ok, reason} */
  async judge(task: string, opts: JudgeOptions): Promise<JudgeVerdict> {
    // 显式校验（TS 类型强制必填，但运行时 JS 调用方漏传 undefined → 防委派空 capability）
    if (opts.capability === undefined || opts.capability.trim().length === 0) {
      throw withCode(JUDGE_ERROR_CODES.INVALID_OPTIONS, "judge 需要 capability 参数（验证 capability 名）");
    }
    const cwd = opts.cwd ?? process.cwd();
    // 委派通道（测试注入 delegate 替身；默认同进程 capability 服务 delegate——经惰性 ctx 装配）
    const result = opts.delegate !== undefined
      ? await opts.delegate(opts.capability, task, { cwd })
      : await defaultDelegate(opts.capability, task, { cwd, timeoutMs: opts.timeoutMs });
    if (result.error !== undefined || !result.ok) {
      // 委派通道层失败（delegate 返回 error / ok=false = kimi 非 0 退出）= fail 裁决（非 throw）——
      // 对齐 judge-engine 现有行为（detail 带 reason：error.message ?? output ?? 占位）
      const reason = result.error?.message ?? result.output ?? "未给出原因";
      return { ok: false, reason };
    }
    // 委派 ok——但 result.ok 只是委派通道 ok（= kimi 子进程退出码 0），子 agent 的裁决 JSON 在
    // result.output（stdout）里：必须二次解析裁决契约 {ok, reason}（复用 judge-engine parseJudgeVerdict——
    // 否则"子 agent 裁决不达标但正常退出"会因退出码 0 被误判 pass，裁决语义断链，审查发现）。
    let verdict: { ok: boolean | undefined; reason: string };
    try {
      verdict = parseJudgeVerdict(result.output.trim(), opts.capability);
    } catch (e) {
      // 裁决契约破坏（空/非 JSON）= 基础设施异常 → throw fatal（VERDICT_INVALID，消息原样保留——
      // 对齐 judge-engine 现有行为；executor 包 JUDGE_FAILED 再穿透）
      const message = e instanceof Error ? e.message : String(e);
      throw withCode(JUDGE_ERROR_CODES.VERDICT_INVALID, message);
    }
    // 裁决 ok=false / 不含 ok 字段（ok !== true）→ 验证未通过（fail，非异常）——reason 带裁决 reason
    return { ok: verdict.ok === true, reason: verdict.reason };
  }
}
