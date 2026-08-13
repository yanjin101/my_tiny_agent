// =============================================================================
// 测试：capability 服务（cordis ctx 装配，plan 44 Step 3）
// 覆盖（spec 测试接缝——单接缝覆盖全部原始目标）：
//   1 服务注册成功（ctx.capabilities 可解析）
//   2 list() 列出 runtime/capabilities/ 真实 profile（coder）
//   3 load() 存在返回 / 不存在 undefined
//   4 delegate() 复用 provider（mock 注入，不真实调 kimi）+ 未知 capability → error
//   5 消费插件 inject 闭环（inject: ["capabilities"] 插件 apply 执行拿到服务）
// 全部走注入（provider mock），零真实 kimi 调用。
// 测试串行模式（{name, fn} 注册 + 末尾逐 await——不 Promise.all 交错竞态）。
// =============================================================================

import { strict as assert } from "node:assert";

import { Context } from "@deepseek-ai/cordis";

import { apply, CapabilitiesService } from "./index.ts";
import { CAPABILITY_ERROR_CODES, type CapabilityDeclaration, type DelegationProvider, type DelegationResult, type RunOptions } from "./types.ts";
import * as demo from "./consumer/demo.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 capability (cordis 服务)");

  /** 假 provider（记录 run 调用，返回固定 DelegationResult） */
  const makeFakeProvider = (calls: Array<{ declName: string; task: string; opts: RunOptions }>, result?: DelegationResult): DelegationProvider => ({
    kind: "kimi",
    run: async (decl, task, opts) => {
      calls.push({ declName: decl.name, task, opts });
      return result ?? { ok: true, output: "结论: 完成", sessionDir: "D:/session", exitCode: 0, elapsedMs: 42 };
    },
    listCapabilities: () => [],
  });

  test("服务注册：new Context() + ctx.plugin(CapabilitiesService) → ctx.capabilities 可解析", async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService);
    assert.ok(ctx.capabilities !== undefined, "ctx.capabilities 已注册");
    assert.equal(ctx.capabilities.name, "capabilities", "服务名 = capabilities");
  });

  test("apply(ctx) 注册等价（index 导出函数插件形态；返回 fiber 可 await 就绪）", async () => {
    const ctx = new Context();
    // apply = ctx.plugin(CapabilitiesService) 封装——fiber 启动异步，await 后服务可用
    await apply(ctx);
    assert.ok(ctx.capabilities !== undefined);
    assert.equal(ctx.capabilities.name, "capabilities");
  });

  test("list()：列出 runtime/capabilities/ 真实 profile（coder）", async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService);
    const caps = ctx.capabilities.list();
    assert.ok(Array.isArray(caps));
    const coder = caps.find((c) => c.name === "coder");
    assert.ok(coder !== undefined, "coder profile 存在");
    assert.ok(coder!.description.includes("coder"), "description 非空");
  });

  test("load()：存在返回声明 / 不存在 undefined", async () => {
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService);
    const d: CapabilityDeclaration | undefined = ctx.capabilities.load("coder");
    assert.ok(d !== undefined);
    assert.equal(d!.name, "coder");
    assert.equal(ctx.capabilities.load("nope"), undefined);
  });

  test("delegate()：复用 provider（mock 注入）+ 参数透传（capability/task/cwd/timeoutMs）", async () => {
    const calls: Array<{ declName: string; task: string; opts: RunOptions }> = [];
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService, { provider: makeFakeProvider(calls) });
    const result = await ctx.capabilities.delegate("写代码", { capability: "coder", cwd: "D:/w", timeoutMs: 12345 });
    assert.equal(result.ok, true);
    assert.equal(result.output, "结论: 完成");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.declName, "coder", "capability 声明装配后传给 provider");
    assert.equal(calls[0]!.task, "写代码");
    assert.equal(calls[0]!.opts.cwd, "D:/w");
    assert.equal(calls[0]!.opts.timeoutMs, 12345);
  });

  test("delegate()：未知 capability → error（ERR_CAPABILITY_UNKNOWN_CAPABILITY），不调 provider", async () => {
    const calls: Array<{ declName: string; task: string; opts: RunOptions }> = [];
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService, { provider: makeFakeProvider(calls) });
    const result = await ctx.capabilities.delegate("t", { capability: "nope" });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, CAPABILITY_ERROR_CODES.UNKNOWN_CAPABILITY);
    assert.ok(result.error!.message.includes("nope"));
    assert.equal(calls.length, 0, "未知能力不触发 provider");
  });

  test("delegate()：provider 失败 → DelegationResult 透传（error 码不变）", async () => {
    const failing = makeFakeProvider([], { ok: false, output: "部分输出", sessionDir: "D:/s", exitCode: -1, elapsedMs: 5, error: { code: CAPABILITY_ERROR_CODES.TIMEOUT, message: "超时" } });
    const ctx = new Context();
    await ctx.plugin(CapabilitiesService, { provider: failing });
    const result = await ctx.capabilities.delegate("t", { capability: "coder" });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, CAPABILITY_ERROR_CODES.TIMEOUT);
    assert.equal(result.output, "部分输出");
  });

  test("消费插件 inject 闭环：inject: ['capabilities'] 插件 apply 执行拿到服务", async () => {
    const logs: string[] = [];
    const original = console.log;
    console.log = (msg: unknown) => {
      logs.push(String(msg));
    };
    try {
      const ctx = new Context();
      await ctx.plugin(CapabilitiesService);
      // inject 声明依赖 capabilities——服务已注册，demo 插件立即装载并执行 apply
      await ctx.plugin(demo);
      const found = logs.find((l) => l.startsWith("[capability-demo]"));
      assert.ok(found !== undefined, "demo apply 执行并输出 capability 列表");
      assert.ok(found!.includes("coder"), "列表含 coder");
    } finally {
      console.log = original;
    }
  });

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  capability: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`capability 服务测试失败 ${failed} 项`);
}
