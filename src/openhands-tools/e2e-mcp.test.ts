// =============================================================================
// 测试：e2e-mcp（主 agent 监督工具面——e2e_spawn/observe/intervene/result）
// 方式：直接调 handleCall + setClientFactory（mock client）——不经 MCP 协议层
// 覆盖：4 工具行为（spawn 官方 goal 启动 / observe 快照 / intervene 分发 / result 官方结论 + 复盘确认）
// 移植自参考源 openhand_service/tools/e2e-mcp.test.ts（参考源 = MYPI_REF）：
//   - SKILL.md 模板内联适配（objective 断言"闭环流程"——模板常量含该字样）
//   - 默认 workDir 断言泛化（参考源 endsWith("mypi") 硬编码项目名 → 通用非空）
//   - 显式 workDir 测试数据去盘符（D:/tmp/xyz → tmp/xyz，no-user-path）
//   - 测试执行改串行（{name, fn} 注册 + 末尾逐测试 await）
// =============================================================================

import { strict as assert } from "node:assert";

import { handleCall, setClientFactory, TOOLS } from "./e2e-mcp.ts";
import type { OpenHandsClient } from "../openhands-client/index.ts";

/** mock OpenHandsClient（记录调用）；factory 捕获 workDir（clientFactory(workDir) 注入） */
function makeMockClient(): {
  client: OpenHandsClient;
  calls: string[];
  lastGoalObjective: string;
  lastGoalSessionMode: string;
  lastWorkDir: string;
  factory: (workDir: string) => OpenHandsClient;
} {
  const calls: string[] = [];
  let lastGoalObjective = "";
  let lastGoalSessionMode = "";
  let lastWorkDir = "";
  const client = {
    goalStart: async (opts: { objective: string; sessionMode?: string }) => {
      calls.push("goalStart");
      lastGoalObjective = opts.objective;
      lastGoalSessionMode = opts.sessionMode ?? "";
      return { session_id: "mock-brain-1" };
    },
    goalStop: async () => { calls.push("goalStop"); return { status: "ok" }; },
    goalResume: async () => { calls.push("goalResume"); return { status: "ok" }; },
    status: async () => ({ execution_status: "RUNNING", stage: "observe" }),
    abort: async () => ({ status: "ok" }),
    resume: async () => ({ status: "ok" }),
    finish: async () => ({ status: "ok" }),
    result: async () => ({ response: '{"errHits":[]}' }),
  } as unknown as OpenHandsClient;
  return {
    client,
    calls,
    get lastGoalObjective() { return lastGoalObjective; },
    get lastGoalSessionMode() { return lastGoalSessionMode; },
    factory: (workDir: string) => { lastWorkDir = workDir; return client; },
    get lastWorkDir() { return lastWorkDir; },
  };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 e2e-mcp（监督工具面）");

  test("工具面只含 e2e_*（无 cu_*/screen_*——约束工具面）", () => {
    const names = TOOLS.map((t) => t.name);
    assert.deepEqual(names.sort(), ["e2e_intervene", "e2e_observe", "e2e_result", "e2e_spawn"].sort());
    assert.ok(!names.some((n) => n.startsWith("cu_") || n.startsWith("screen_")), "无业务工具外露");
  });

  test("e2e_spawn → client.goalStart 官方 goal 启动（objective 含 goal + 验收 + 闭环协议）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_spawn", { goal: "检测 mermaid 渲染错误", acceptance: "errHits 非空" }) as Record<string, unknown>;
    assert.equal(data.session_id, "mock-brain-1");
    assert.equal(data.instruction_ok, true);
    assert.ok(mock.calls.includes("goalStart"), "client.goalStart 被调（官方 goal 循环）");
    assert.ok(mock.lastGoalObjective.includes("检测 mermaid 渲染错误"), "objective 含 goal");
    assert.ok(mock.lastGoalObjective.includes("errHits 非空"), "objective 含验收标准");
    assert.ok(mock.lastGoalObjective.includes("闭环流程"), "objective 含闭环协议（内联模板）");
    assert.equal(mock.lastGoalSessionMode, "default", "大脑会话传 sessionMode=default（plan 35 per-run 注入——Bash 门控）");
  });

  test("e2e_spawn objective 含「环境准备（三分屏）」段（约束 3：大脑闭环第一义务）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(mock.lastGoalObjective.includes("三分屏"), "objective 含三分屏字样（约束 3 模板断言）");
    assert.ok(mock.lastGoalObjective.includes("环境准备（第一义务"), "objective 含环境准备段（第一义务）");
    assert.ok(mock.lastGoalObjective.includes("env.md"), "objective 提及 env.md（hook 注入通道）");
    assert.ok(mock.lastGoalObjective.includes("screen_* 点图标"), "objective 指明小脑 screen_* 点图标（无 bash 捷径）");
    assert.ok(mock.lastGoalObjective.includes("闭环流程"), "环境准备段不破坏闭环协议（闭环流程字样保留）");
  });

  test("e2e_spawn 默认 workDir = 项目根；显式 workDir 覆盖", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(mock.lastWorkDir.length > 0, `workDir 非空（实际 ${mock.lastWorkDir}）`);
    // 显式 workDir 覆盖
    const mock2 = makeMockClient();
    setClientFactory(mock2.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空", workDir: "tmp/xyz" });
    assert.equal(mock2.lastWorkDir, "tmp/xyz");
  });

  test("e2e_spawn 缺 goal/acceptance → 拒绝", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await assert.rejects(
      () => handleCall("e2e_spawn", {}),
      /goal 与 acceptance 必填/,
    );
  });

  test("e2e_observe → client.status 快照", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_observe", {}) as Record<string, unknown>;
    assert.equal((data.status as { execution_status: string }).execution_status, "RUNNING");
  });

  test("e2e_intervene abort → client.abort 分发", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_intervene", { action: "abort" }) as Record<string, unknown>;
    assert.equal(data.action, "abort");
    assert.equal((data.result as { status: string }).status, "ok");
  });

  test("e2e_intervene stop_goal（v2 仅用户叫停终止）→ client.goalStop", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_intervene", { action: "stop_goal" }) as Record<string, unknown>;
    assert.equal(data.action, "stop_goal");
    assert.equal((data.result as { status: string }).status, "ok");
    assert.ok(mock.calls.includes("goalStop"), "client.goalStop 被调（官方 goal 停止，会话保留）");
  });

  test("e2e_intervene 未知 action → 拒绝", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await assert.rejects(
      () => handleCall("e2e_intervene", { action: "explode" }),
      /未知 action/,
    );
  });

  test("e2e_result → 官方结论 + errHits 确定性验收 + review_confirmed", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_result", {}) as Record<string, unknown>;
    assert.equal((data.conclusion as { response: string }).response, '{"errHits":[]}');
    assert.ok(Array.isArray(data.errHits), "errHits 数组");
    assert.equal(data.completed, false, "errHits 空 = 未完成");
    assert.equal(data.err_hits_parsed, true, "errHits 已解析（区分空数组与未解析）");
    assert.equal(typeof data.review_confirmed, "boolean");
  });

  test("e2e_result errHits 非空 → completed=true（程序判定完成，v2 核心）", async () => {
    const mock = makeMockClient();
    mock.client.result = async () => ({ response: '{"errHits":[{"type":"mermaid_parse_error","line":212}]}' }) as never;
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_result", {}) as Record<string, unknown>;
    assert.equal(data.completed, true, "errHits 非空 = 完成");
    assert.equal((data.errHits as unknown[]).length, 1);
    assert.equal(data.err_hits_parsed, true);
  });

  test("e2e_result 结论非 JSON → err_hits_parsed=false（判定缺失，不静默假完成）", async () => {
    const mock = makeMockClient();
    mock.client.result = async () => ({ response: "无法解析的纯文本结论" }) as never;
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_result", {}) as Record<string, unknown>;
    assert.equal(data.completed, false);
    assert.equal(data.err_hits_parsed, false, "非 JSON 结论 = 判定缺失，不是 errHits 空");
  });

  test("e2e_intervene finish（带 reason）→ client.finish 分发", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_intervene", { action: "finish", reason: "确证无法达成" }) as Record<string, unknown>;
    assert.equal(data.action, "finish");
    assert.equal((data.result as { status: string }).status, "ok");
  });

  // 顺序执行（真正串行——沿用 computer-use 修复判定：立即入队会交错，防全局状态竞态）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  e2e-mcp: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`e2e-mcp: ${failed} failed`);
}
