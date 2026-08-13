// =============================================================================
// 测试：develop-service（cordis 服务插件，plan 46）
// 覆盖（spec 测试接缝——单接缝覆盖全部原始目标）：
//   1 服务注册（ctx.develop 可解析——declare module 类型合并 + 运行时注册）
//   2 apply(ctx) 注册等价（index 导出函数插件形态）
//   3 run 执行（mock delegate/loadCapability 替身——不真实调 kimi；断言复用 executor 的编排行为）
//   4 run 缺省 workflow=develop（默认声明目录加载，注入 evaluate 替身防真跑 cmd 判据）
//   5 run workflow 不存在 → ERR_DEVELOP_UNKNOWN_WORKFLOW
//   6 stage 单步推进（startStep 参数透传——之前步骤标 skipped，只执行其后）
//   7 stage step 不存在 → executor ERR_WORKFLOW_UNKNOWN_STEP 透传
//   8 listWorkflows（复用 workflow-loader.listWorkflows——默认目录含 develop 五步）
//   9 与 capability 服务同 ctx 共存（ctx.plugin 两插件无冲突，两服务均可调）
//   10 CLI 装配冒烟（workflow run --file demo 走 ctx.develop 链路——mock delegate 经 CliOptions 注入）
//   11 CLI 装配错误码归一化（名字不存在 → 对外 ERR_WORKFLOW_UNKNOWN_WORKFLOW，命令面不变）
// 全部走注入（delegate / loadCapability / evaluate mock），零真实 kimi 调用。
// 测试串行模式（{name, fn} 注册 + 末尾逐 await——不 Promise.all 交错竞态）。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Context } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "../capability/index.ts";
import type { CapabilityDeclaration } from "../capability/types.ts";
import { runCli } from "../workflow/cli.ts";
import type { DelegateFn } from "../workflow/types.ts";
import { apply, DevelopService } from "./index.ts";
import { DEVELOP_ERROR_CODES } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 develop-service (cordis 服务)");

  // ---------------------------------------------------------------------------
  // 测试夹具
  // ---------------------------------------------------------------------------

  /** 线性两步骤声明（a → b → done，无 judge——判据留 executor 测试覆盖） */
  const LINEAR_FIXTURE = `---
name: demo
description: demo linear workflow
---

# workflow: demo

## step: a

- capability: coder
- task: 步骤 a 任务
- pass → next(b) / fail → abort

## step: b

- capability: coder
- task: 步骤 b 任务
- pass → done / fail → abort
`;

  const mkFixtureDir = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "develop-service-"));
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, "utf-8");
    return dir;
  };

  /** 假委派：记录调用，返回固定 ok（零真实 kimi） */
  const makeDelegate = (calls: Array<{ capability: string; task: string }>): DelegateFn => async (capability, task) => {
    calls.push({ capability, task });
    return { ok: true, output: "结论: 完成", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 };
  };

  /** mock capability 声明（宽松：任意 capability 存在 + outputContract 非空）——替代真实 capability 服务 load */
  const mockDecl = (name: string): CapabilityDeclaration => ({
    name,
    description: `mock ${name}`,
    body: "mock body",
    rawFrontmatter: {},
    outputContract: "mock output contract",
  });
  const mockLoadCapability = (name: string): CapabilityDeclaration | undefined => mockDecl(name);

  /** mock 判据求值器（全部 pass）——防止 develop.md 的 cmd 判据真跑 npm 命令 */
  const mockEvaluate = (async () => ({ passed: true, detail: "mock 判据通过" })) as unknown as (typeof import("../workflow/judge-engine.ts"))["evaluateJudge"];

  // ---------------------------------------------------------------------------
  // 1. 服务注册
  // ---------------------------------------------------------------------------

  test("服务注册：new Context() + ctx.plugin(DevelopService) → ctx.develop 可解析", async () => {
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    assert.ok(ctx.develop !== undefined, "ctx.develop 已注册");
    assert.equal(ctx.develop.name, "develop", "服务名 = develop");
  });

  test("apply(ctx) 注册等价（index 导出函数插件形态；返回 fiber 可 await 就绪）", async () => {
    const ctx = new Context();
    await apply(ctx);
    assert.ok(ctx.develop !== undefined);
    assert.equal(ctx.develop.name, "develop");
  });

  // ---------------------------------------------------------------------------
  // 2. run 执行
  // ---------------------------------------------------------------------------

  test("run：加载 workflow 声明 → executeWorkflow（mock delegate/loadCapability 注入，断言复用 executor 编排）", async () => {
    const calls: Array<{ capability: string; task: string }> = [];
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    const r = await ctx.develop.run({
      workflow: "demo",
      workflowDir: mkFixtureDir({ "demo.md": LINEAR_FIXTURE }),
      delegate: makeDelegate(calls),
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.error, undefined);
    assert.deepEqual(r.steps.map((s) => s.stepId), ["a", "b"]);
    assert.ok(r.steps.every((s) => s.status === "pass"));
    assert.deepEqual(calls.map((c) => c.capability), ["coder", "coder"]);
    assert.deepEqual(calls.map((c) => c.task), ["步骤 a 任务", "步骤 b 任务"], "delegate 收到每步任务（executor 编排透传）");
  });

  test("run：缺省 workflow=develop（默认声明目录加载五步，注入 evaluate 替身防真跑 cmd 判据）", async () => {
    const calls: Array<{ capability: string; task: string }> = [];
    // plan 50：orient 判据 = file: {instance_file}——run 需传 --instance（实例文件）绑定变量
    // （声明引用 {instance_file} 但无 --instance → 执行前 INVALID_DECLARATION fail-loud，新语义）
    // cwd 缺省项目根（design 步 inputs 声明真实模板相对路径）；instance 用绝对路径（临时文件）
    const dir = mkFixtureDir({ "instance.md": "## 实例\n- plan: 50" });
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    const r = await ctx.develop.run({
      delegate: makeDelegate(calls),
      loadCapability: mockLoadCapability,
      evaluate: mockEvaluate,
      instance: join(dir, "instance.md"),
    });
    assert.equal(r.meta.name, "develop", "workflow 缺省 develop");
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => s.stepId), ["orient", "design", "implement", "test", "verify"], "五步全部 pass（mock delegate/evaluate）");
  });

  test("run：workflow 不存在 → ERR_DEVELOP_UNKNOWN_WORKFLOW", async () => {
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    await assert.rejects(
      () => ctx.develop.run({ workflow: "nope", workflowDir: mkFixtureDir({}) }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, DEVELOP_ERROR_CODES.UNKNOWN_WORKFLOW);
        assert.ok((e as Error).message.includes("nope"), "消息含 workflow 名");
        return true;
      },
    );
  });

  // ---------------------------------------------------------------------------
  // 3. stage 单步推进
  // ---------------------------------------------------------------------------

  test("stage：startStep 透传 executor（起始步骤之前标 skipped，只委派其后）", async () => {
    const calls: Array<{ capability: string; task: string }> = [];
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    const r = await ctx.develop.stage({
      workflow: "demo",
      workflowDir: mkFixtureDir({ "demo.md": LINEAR_FIXTURE }),
      step: "b",
      delegate: makeDelegate(calls),
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.status]), [["a", "skipped"], ["b", "pass"]]);
    assert.deepEqual(calls.map((c) => c.task), ["步骤 b 任务"], "只委派起始步骤之后");
  });

  test("stage：step 不存在 → executor ERR_WORKFLOW_UNKNOWN_STEP 透传", async () => {
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    await assert.rejects(
      () => ctx.develop.stage({
        workflow: "demo",
        workflowDir: mkFixtureDir({ "demo.md": LINEAR_FIXTURE }),
        step: "ghost",
        delegate: makeDelegate([]),
        loadCapability: mockLoadCapability,
      }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, "ERR_WORKFLOW_UNKNOWN_STEP", "executor 错误码透传（服务层不包改）");
        return true;
      },
    );
  });

  // ---------------------------------------------------------------------------
  // 4. listWorkflows（复用 loader）
  // ---------------------------------------------------------------------------

  test("listWorkflows：复用 workflow-loader.listWorkflows（默认声明目录含 develop 五步）", async () => {
    const ctx = new Context();
    await ctx.plugin(DevelopService);
    const wfs = ctx.develop.listWorkflows();
    assert.ok(Array.isArray(wfs));
    const develop = wfs.find((w) => w.meta.name === "develop");
    assert.ok(develop !== undefined, "默认声明目录含 develop");
    assert.deepEqual(develop!.steps.map((s) => s.id), ["orient", "design", "implement", "test", "verify"]);
  });

  // ---------------------------------------------------------------------------
  // 5. 与 capability 服务同 ctx 共存
  // ---------------------------------------------------------------------------

  test("与 capability 服务同 ctx 共存：ctx.plugin(DevelopService) + ctx.plugin(CapabilitiesService) 无冲突", async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService);
    await ctx.plugin(DevelopService);
    assert.ok(ctx.develop !== undefined, "ctx.develop 已注册");
    assert.ok(ctx.capabilities !== undefined, "ctx.capabilities 已注册");
    // 共存后两服务均可调（capability list + develop run）
    const caps = ctx.capabilities.list();
    assert.ok(Array.isArray(caps));
    const r = await ctx.develop.run({
      workflow: "demo",
      workflowDir: mkFixtureDir({ "demo.md": LINEAR_FIXTURE }),
      delegate: makeDelegate([]),
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.ok, true);
  });

  // ---------------------------------------------------------------------------
  // 6. CLI 装配（消费链：主 agent bash 调 workflow CLI → 装配两插件 → ctx.develop.run）
  // ---------------------------------------------------------------------------

  test("CLI 装配冒烟：workflow run --file demo 走 ctx.develop 链路（mock delegate 经 CliOptions 注入）", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "develop-state-"));
    const workflowDir = mkFixtureDir({ "demo.md": LINEAR_FIXTURE });
    const delegate: DelegateFn = async () => ({ ok: true, output: "fake ok", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const r = await runCli(["run", "--file", "demo"], { workflowDir, stateDir, delegate, loadCapability: mockLoadCapability, log: () => {} });
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as {
      status: string;
      data: { ok: boolean; meta: { name: string }; stopReason: string; steps: Array<{ stepId: string; status: string }>; runDir: string };
    };
    assert.equal(d.status, "ok");
    assert.equal(d.data.ok, true);
    assert.equal(d.data.meta.name, "demo");
    assert.equal(d.data.stopReason, "completed");
    assert.deepEqual(d.data.steps.map((s) => [s.stepId, s.status]), [["a", "pass"], ["b", "pass"]]);
    assert.ok(d.data.runDir.startsWith(stateDir), "落盘 runDir 在 stateDir 下");
  });

  test("CLI 装配错误码归一化：run --file 名字不存在 → 对外 ERR_WORKFLOW_UNKNOWN_WORKFLOW（命令面不变）", async () => {
    const r = await runCli(["run", "--file", "nope"], { workflowDir: mkFixtureDir({}), log: () => {} });
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_WORKFLOW_UNKNOWN_WORKFLOW");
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
  console.log(`  develop-service: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`develop-service 服务测试失败 ${failed} 项`);
}
