// =============================================================================
// 测试：judge-service（cordis 服务插件，plan 47）
// 覆盖（spec 测试接缝——单接缝覆盖全部原始目标）：
//   1 服务注册（ctx.judge 可解析——declare module 类型合并 + 运行时注册）
//   2 apply(ctx) 注册等价（index 导出函数插件形态）
//   3 judge 方法：capability 缺失 → throw ERR_JUDGE_INVALID_OPTIONS
//   4 judge 方法：委派 ok + 裁决 ok → {ok:true, reason}（mock delegate 注入——不真实调 kimi）
//   5 judge 方法：委派 ok + 裁决 fail → {ok:false, reason}（reason 带裁决 reason）
//   6 judge 方法：夹带文本围栏 → ok（复用 parseJudgeVerdict 容忍）
//   7 judge 方法：委派 error（通道失败）→ {ok:false} fail 裁决（非 throw）+ reason = error.message
//   8 judge 方法：委派 ok=false（kimi 非 0 退出）→ {ok:false} fail 裁决（非 throw）+ reason = output
//   9 judge 方法：裁决契约破坏（非 JSON）→ throw ERR_JUDGE_VERDICT_INVALID（消息"裁决输出非 JSON"）
//   10 judge 方法：裁决契约破坏（空输出）→ throw ERR_JUDGE_VERDICT_INVALID（消息"裁决输出为空"）
//   11 judge 方法：delegate throw → 透传（委派链路异常 fatal）
//   12 与 capability 服务同 ctx 共存（ctx.plugin 两插件无冲突，两服务均可调）
//   13 judge-engine 改调回归：evaluateJudge judge 分支经注入 judgeService 替身 + 默认装配
//      ctx.judge 走服务链路（存量 pass/fail/契约破坏/委派异常语义不变）
//   14 CLI 装配冒烟：workflow run --file judged 的 judge 判据走 JudgeService 链路
//      （mock delegate 经 CliOptions 注入；裁决 fail → abort / 达标 → completed）
//   15 executor 透传 seam（plan 47 🟡-1 补测）：executeWorkflow({judgeService: 替身}) 注入生效——
//      不注入 evaluate（走真实 judge-engine 验证 judgeService 透传链路，不绕过）；
//      替身被调（收到 judge 判据 capability + executor 构造的验证任务）+ reason 进
//      StepResult.judge.detail + ok=true→pass/completed / ok=false→fail/aborted
// 全部走注入（delegate / judgeService mock），零真实 kimi 调用。
// 测试串行模式（{name, fn} 注册 + 末尾逐 await——不 Promise.all 交错竞态）。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Context } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "../capability/index.ts";
import type { CapabilityDeclaration } from "../capability/types.ts";
import { evaluateJudge } from "../workflow/judge-engine.ts";
import { runCli } from "../workflow/cli.ts";
import type { DelegationResult, DelegateFn, WorkflowDeclaration } from "../workflow/types.ts";
import { executeWorkflow } from "../workflow/workflow-executor.ts";
import { apply, JudgeService } from "./index.ts";
import { JUDGE_ERROR_CODES, type JudgeService as JudgeServiceShape } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 judge-service (cordis 服务)");

  // ---------------------------------------------------------------------------
  // 测试夹具
  // ---------------------------------------------------------------------------

  /** 带 judge 判据的单步声明（a → judge: judge: verifier → done/abort） */
  const JUDGE_FIXTURE = `---
name: judged
description: judged workflow
---

# workflow: judged

## step: a

- capability: coder
- task: 产出文件任务
- judge: judge: verifier
- pass → done / fail → abort
`;

  const mkFixtureDir = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "judge-service-"));
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, "utf-8");
    return dir;
  };

  /** 假 delegate（judge 判据测试用）：固定 DelegationResult 形状 + 记录调用 */
  const makeJudgeDelegate = (
    calls: Array<{ capability: string; task: string }>,
    result: Partial<DelegationResult>,
  ): DelegateFn => async (capability, task) => {
    calls.push({ capability, task });
    return { ok: true, output: "", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1, ...result };
  };

  /** mock capability 声明（宽松：任意 capability 存在 + outputContract 非空）——judge 判据前置断言用 */
  const mockDecl = (name: string): CapabilityDeclaration => ({
    name,
    description: `mock ${name}`,
    body: "mock body",
    rawFrontmatter: {},
    outputContract: "mock output contract",
  });
  const mockLoadCapability = (name: string): CapabilityDeclaration | undefined => mockDecl(name);

  // ---------------------------------------------------------------------------
  // 1. 服务注册
  // ---------------------------------------------------------------------------

  test("服务注册：new Context() + ctx.plugin(JudgeService) → ctx.judge 可解析", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    assert.ok(ctx.judge !== undefined, "ctx.judge 已注册");
    assert.equal(ctx.judge.name, "judge", "服务名 = judge");
  });

  test("apply(ctx) 注册等价（index 导出函数插件形态；返回 fiber 可 await 就绪）", async () => {
    const ctx = new Context();
    await apply(ctx);
    assert.ok(ctx.judge !== undefined);
    assert.equal(ctx.judge.name, "judge");
  });

  // ---------------------------------------------------------------------------
  // 2. judge 方法（mock delegate——不真实调 kimi）
  // ---------------------------------------------------------------------------

  test("judge：capability 缺失 → throw ERR_JUDGE_INVALID_OPTIONS", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    await assert.rejects(
      () => ctx.judge.judge("验证任务", {} as { capability: string; delegate: DelegateFn }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, JUDGE_ERROR_CODES.INVALID_OPTIONS);
        assert.ok((e as Error).message.includes("capability"), "消息含 capability");
        return true;
      },
    );
    await assert.rejects(
      () => ctx.judge.judge("验证任务", { capability: "   ", delegate: async () => ({ ok: true, output: "", sessionDir: "", exitCode: 0, elapsedMs: 0 }) }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, JUDGE_ERROR_CODES.INVALID_OPTIONS, "空白 capability 同样拦截");
        return true;
      },
    );
  });

  test("judge：委派 ok + 裁决 ok=true → {ok:true, reason}（delegate 收到 task/capability 透传）", async () => {
    const calls: Array<{ capability: string; task: string }> = [];
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    const v = await ctx.judge.judge("验证裁决", {
      capability: "verifier",
      delegate: makeJudgeDelegate(calls, { output: '{"ok":true,"reason":"达标"}' }),
    });
    assert.deepEqual(v, { ok: true, reason: "达标" });
    assert.deepEqual(calls, [{ capability: "verifier", task: "验证裁决" }], "delegate 收到 capability/task");
  });

  test("judge：委派 ok + 裁决 ok=false → {ok:false} fail 裁决（reason 带裁决 reason，非 throw）", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    const v = await ctx.judge.judge("验证裁决", {
      capability: "verifier",
      delegate: makeJudgeDelegate([], { output: '{"ok":false,"reason":"产物缺失"}' }),
    });
    assert.equal(v.ok, false);
    assert.equal(v.reason, "产物缺失", "reason 带裁决 reason");
  });

  test("judge：夹带文本围栏（```json）→ 提取 {…} 块 → ok（复用 parseJudgeVerdict 容忍）", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    const v = await ctx.judge.judge("验证裁决", {
      capability: "verifier",
      delegate: makeJudgeDelegate([], { output: '```json\n{"ok":true,"reason":"达标"}\n```' }),
    });
    assert.equal(v.ok, true);
  });

  test("judge：委派 error（通道失败）→ {ok:false} fail 裁决（非 throw）+ reason = error.message", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    const v = await ctx.judge.judge("验证裁决", {
      capability: "verifier",
      delegate: makeJudgeDelegate([], { ok: false, error: { code: "ERR_X", message: "产物不达标" } }),
    });
    assert.equal(v.ok, false);
    assert.equal(v.reason, "产物不达标", "reason = error.message（对齐 judge-engine detail 语义）");
  });

  test("judge：委派 ok=false（kimi 非 0 退出）→ {ok:false} fail 裁决（非 throw）+ reason = output", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    const v = await ctx.judge.judge("验证裁决", {
      capability: "verifier",
      delegate: makeJudgeDelegate([], { ok: false, output: "不达标" }),
    });
    assert.equal(v.ok, false);
    assert.equal(v.reason, "不达标", "reason = output（error 缺省时）");
  });

  test("judge：裁决契约破坏（输出非 JSON）→ throw ERR_JUDGE_VERDICT_INVALID（fatal，消息含'裁决输出非 JSON'）", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    await assert.rejects(
      () => ctx.judge.judge("验证裁决", { capability: "verifier", delegate: makeJudgeDelegate([], { output: "不是 JSON" }) }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, JUDGE_ERROR_CODES.VERDICT_INVALID);
        assert.ok((e as Error).message.includes("裁决输出非 JSON"), `消息原样保留: ${(e as Error).message}`);
        return true;
      },
    );
  });

  test("judge：裁决契约破坏（输出为空）→ throw ERR_JUDGE_VERDICT_INVALID（fatal，消息含'裁决输出为空'）", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    await assert.rejects(
      () => ctx.judge.judge("验证裁决", { capability: "verifier", delegate: makeJudgeDelegate([], { output: "" }) }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, JUDGE_ERROR_CODES.VERDICT_INVALID);
        assert.ok((e as Error).message.includes("裁决输出为空"), `消息原样保留: ${(e as Error).message}`);
        return true;
      },
    );
  });

  test("judge：delegate throw → 透传（委派链路异常 fatal，不吞不包）", async () => {
    const ctx = new Context();
    await ctx.plugin(JudgeService);
    const throwingDelegate: DelegateFn = async () => {
      throw new Error("委派链路异常");
    };
    await assert.rejects(() => ctx.judge.judge("验证裁决", { capability: "verifier", delegate: throwingDelegate }), /委派链路异常/);
  });

  // ---------------------------------------------------------------------------
  // 3. 与 capability 服务同 ctx 共存
  // ---------------------------------------------------------------------------

  test("与 capability 服务同 ctx 共存：ctx.plugin(JudgeService) + ctx.plugin(CapabilitiesService) 无冲突", async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService);
    await ctx.plugin(JudgeService);
    assert.ok(ctx.judge !== undefined, "ctx.judge 已注册");
    assert.ok(ctx.capabilities !== undefined, "ctx.capabilities 已注册");
    // 共存后两服务均可调（capability list + judge 方法——delegate 注入不真调 kimi）
    const caps = ctx.capabilities.list();
    assert.ok(Array.isArray(caps));
    const v = await ctx.judge.judge("验证裁决", {
      capability: "verifier",
      delegate: makeJudgeDelegate([], { output: '{"ok":true,"reason":"达标"}' }),
    });
    assert.equal(v.ok, true);
  });

  // ---------------------------------------------------------------------------
  // 4. judge-engine 改调回归（plan 47：judge 分支收敛到 JudgeService——语义零变化）
  // ---------------------------------------------------------------------------

  test("judge-engine 改调：注入 judgeService 替身生效（seam 透传，不真装配 ctx）", async () => {
    const fakeJudgeService = {
      judge: async () => ({ ok: false, reason: "替身裁决" }),
    } as unknown as JudgeServiceShape;
    const r = await evaluateJudge({ kind: "judge", capability: "verifier" }, mkFixtureDir({}), { judgeService: fakeJudgeService });
    assert.equal(r.passed, false);
    assert.ok(r.detail.includes("替身裁决"), `detail 带替身 reason: ${r.detail}`);
  });

  test("judge-engine 改调：默认装配 ctx.judge 走服务链路——裁决 ok=true → pass（存量 passDelegate 语义）", async () => {
    const r = await evaluateJudge(
      { kind: "judge", capability: "verifier" },
      mkFixtureDir({}),
      { delegate: makeJudgeDelegate([], { output: '{"ok":true,"reason":"达标"}' }) },
    );
    assert.equal(r.passed, true);
    assert.ok(r.detail.includes("judge 验证通过"), `detail: ${r.detail}`);
  });

  test("judge-engine 改调：夹带文本围栏 → pass（存量 fencedDelegate 语义）", async () => {
    const r = await evaluateJudge(
      { kind: "judge", capability: "verifier" },
      mkFixtureDir({}),
      { delegate: makeJudgeDelegate([], { output: '```json\n{"ok":true,"reason":"达标"}\n```' }) },
    );
    assert.equal(r.passed, true);
  });

  test("judge-engine 改调：裁决 ok=false → fail + detail 带 reason（存量 failDelegate 语义）", async () => {
    const r = await evaluateJudge(
      { kind: "judge", capability: "verifier" },
      mkFixtureDir({}),
      { delegate: makeJudgeDelegate([], { output: '{"ok":false,"reason":"产物缺失"}' }) },
    );
    assert.equal(r.passed, false);
    assert.ok(r.detail.includes("产物缺失"), `detail 带裁决 reason: ${r.detail}`);
  });

  test("judge-engine 改调：委派 error → fail 非异常（存量 errDelegate 语义）", async () => {
    const r = await evaluateJudge(
      { kind: "judge", capability: "verifier" },
      mkFixtureDir({}),
      { delegate: makeJudgeDelegate([], { ok: false, error: { code: "ERR_X", message: "产物不达标" } }) },
    );
    assert.equal(r.passed, false);
  });

  test("judge-engine 改调：裁决契约破坏 → throw（存量 badVerdict/emptyVerdict 语义——fatal 穿透）", async () => {
    const dir = mkFixtureDir({});
    await assert.rejects(
      () => evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: makeJudgeDelegate([], { output: "不是 JSON" }) }),
      /裁决输出非 JSON/,
    );
    await assert.rejects(
      () => evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: makeJudgeDelegate([], { output: "" }) }),
      /裁决输出为空/,
    );
  });

  test("judge-engine 改调：delegate throw → 透传（存量 throwingDelegate 语义）", async () => {
    const throwingDelegate: DelegateFn = async () => {
      throw new Error("委派链路异常");
    };
    await assert.rejects(
      () => evaluateJudge({ kind: "judge", capability: "verifier" }, mkFixtureDir({}), { delegate: throwingDelegate }),
      /委派链路异常/,
    );
  });

  // ---------------------------------------------------------------------------
  // 5. CLI 装配冒烟（消费链：workflow CLI → executor → evaluateJudge → ctx.judge 服务链路）
  // ---------------------------------------------------------------------------

  test("CLI 装配冒烟：run --file judged 的 judge 判据走 JudgeService 链路——裁决 fail → abort", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "judge-state-"));
    const workflowDir = mkFixtureDir({ "judged.md": JUDGE_FIXTURE });
    const delegate: DelegateFn = async () => ({ ok: true, output: '{"ok":false,"reason":"产物缺失"}', sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const r = await runCli(["run", "--file", "judged"], { workflowDir, stateDir, delegate, loadCapability: mockLoadCapability, log: () => {} });
    assert.equal(r.exitCode, 0, "abort 是正常结束的 workflow 结果（status ok 包裹，业务 ok:false）");
    const d = JSON.parse(r.out) as { status: string; data: { ok: boolean; stopReason: string; steps: Array<{ judge: { passed: boolean; detail: string } }> } };
    assert.equal(d.status, "ok", "业务流中止走 ok 包裹（非错误响应）");
    assert.equal(d.data.ok, false);
    assert.equal(d.data.stopReason, "aborted");
    assert.equal(d.data.steps[0]!.judge.passed, false, "judge 判据 fail（服务链路裁决）");
    assert.ok(d.data.steps[0]!.judge.detail.includes("产物缺失"), "detail 带裁决 reason");
  });

  test("CLI 装配冒烟：run --file judged 裁决达标 → completed", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "judge-state-"));
    const workflowDir = mkFixtureDir({ "judged.md": JUDGE_FIXTURE });
    const delegate: DelegateFn = async () => ({ ok: true, output: '{"ok":true,"reason":"达标"}', sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const r = await runCli(["run", "--file", "judged"], { workflowDir, stateDir, delegate, loadCapability: mockLoadCapability, log: () => {} });
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { data: { ok: boolean; stopReason: string; steps: Array<{ judge: { passed: boolean } }> } };
    assert.equal(d.data.ok, true);
    assert.equal(d.data.stopReason, "completed");
    assert.equal(d.data.steps[0]!.judge.passed, true);
  });

  // ---------------------------------------------------------------------------
  // 6. executor 透传 seam（plan 47 🟡-1 补测：WorkflowExecutorOptions.judgeService 注入点无覆盖——
  //    CLI 冒烟走默认装配、workflow.test.ts 注入 evaluate 绕过——本测试注入替身 + 不注入 evaluate，
  //    走真实 judge-engine 验证 executor → judge-engine → JudgeService 的透传链路）
  // ---------------------------------------------------------------------------

  test("executor 透传 seam：注入 judgeService 替身——替身被调（capability+task）+ reason 进 detail + ok=true→pass/completed", async () => {
    const calls: Array<{ task: string; capability: string }> = [];
    let verdict: { ok: boolean; reason: string } = { ok: true, reason: "替身达标" };
    const fakeJudgeService = {
      judge: async (task: string, opts: { capability: string }) => {
        calls.push({ task, capability: opts.capability });
        return verdict;
      },
    } as unknown as JudgeServiceShape;
    // 主委派（步骤 capability）+ 能力前提断言（coder/verifier 声明）均注入——零真实 kimi / 零真实 capability 服务
    const delegate: DelegateFn = async () => ({ ok: true, output: "", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const decl: WorkflowDeclaration = {
      meta: { name: "judge-seam", description: "executor judgeService seam" },
      steps: [
        { id: "a", capability: "coder", task: "产出文件任务", judge: { kind: "judge", capability: "verifier" }, pass: "done" },
      ],
    };
    // ok=true → pass → completed
    const rPass = await executeWorkflow(decl, {
      cwd: mkFixtureDir({}),
      delegate,
      loadCapability: mockLoadCapability,
      judgeService: fakeJudgeService,
      log: () => {},
    });
    assert.equal(rPass.ok, true, "ok=true → workflow completed");
    assert.equal(rPass.stopReason, "completed");
    assert.equal(rPass.steps[0]!.status, "pass", "ok=true → 步骤 pass");
    assert.equal(calls.length, 1, "judgeService 替身被调用一次（透传 seam 生效）");
    assert.equal(calls[0]!.capability, "verifier", "替身收到 judge 判据的 capability");
    assert.ok(calls[0]!.task.includes("产出文件任务"), "替身收到 executor 构造的验证任务（含步骤 task）");
    assert.ok(rPass.steps[0]!.judge!.detail.includes("替身达标"), "reason 进入 StepResult.judge.detail（pass 分支）");

    // ok=false → fail → abort（声明 fail 缺省 = abort，无 retry）
    verdict = { ok: false, reason: "替身未达标" };
    calls.length = 0;
    const rFail = await executeWorkflow(decl, {
      cwd: mkFixtureDir({}),
      delegate,
      loadCapability: mockLoadCapability,
      judgeService: fakeJudgeService,
      log: () => {},
    });
    assert.equal(rFail.ok, false, "ok=false → workflow aborted");
    assert.equal(rFail.stopReason, "aborted");
    assert.equal(rFail.steps[0]!.status, "fail", "ok=false → 步骤 fail");
    assert.ok(rFail.steps[0]!.judge!.detail.includes("替身未达标"), "reason 进入 StepResult.judge.detail（fail 分支）");
  });

  // ---------------------------------------------------------------------------
  // 串行执行（纪律：末尾逐 await，不 Promise.all 交错）
  // ---------------------------------------------------------------------------

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  judge-service: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`judge-service 服务测试失败 ${failed} 项`);
}
