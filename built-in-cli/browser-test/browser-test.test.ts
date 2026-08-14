// =============================================================================
// 测试：browser-test CLI Node 壳（mock spawn python——不真跑浏览器）
// 覆盖：help --json 契约结构 / 参数校验 / 错误码 / JSON 透传 / 退出码
// 说明：spawnPython/resolvePython 依赖注入 mock；help --json 由 runCli 特判不 spawn。
// =============================================================================

import { strict as assert } from "node:assert";
import { runCli, HELP_JSON, type SpawnResult, type CliDeps } from "./src/cli.ts";
import { ERR, type HelpJson, type CliErr, type CliOk } from "./src/types.ts";

/** 记录型 mock spawn：返回预设 stdout/exitCode，记录收到的候选 python 列表与 argv */
function makeMockSpawn(
  responses: Array<{ stdout?: string; stderr?: string; exitCode?: number | null }>,
): { fn: CliDeps["spawnPython"]; calls: Array<{ pys: string[]; argv: string[] }> } {
  const calls: Array<{ pys: string[]; argv: string[] }> = [];
  let idx = 0;
  const fn = async (pys: string[], argv: string[]): Promise<SpawnResult> => {
    calls.push({ pys, argv });
    const r = responses[Math.min(idx++, responses.length - 1)];
    return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode ?? 0 };
  };
  return { fn, calls };
}

const mockResolve = (env: Record<string, string | undefined>): string[] =>
  env.BROWSER_TEST_PYTHON ? [env.BROWSER_TEST_PYTHON] : ["fake-python"];

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => tests.push({ name, fn });

  console.log("\n📦 browser-test（Node 壳，mock python）");

  test("help --json 顶层 CLIHelpResponse（version/cli/description/base_dir/commands）", async () => {
    const { exitCode, stdout } = await runCli(["help", "--json"]);
    assert.equal(exitCode, 0);
    const j = JSON.parse(stdout) as HelpJson;
    assert.equal(j.cli, "browser-test");
    assert.equal(j.version, "1.0");
    assert.ok(j.description.length > 0, "description 非空");
    assert.ok(j.base_dir.length > 0, "base_dir 非空（scanner 消费必填）");
    assert.equal(j.commands.length, 4);
    const names = j.commands.map((c) => c.name);
    for (const n of ["open", "read", "assert", "self-test"]) assert.ok(names.includes(n), `缺命令 ${n}`);
  });

  test("help --json 每个命令 params 为 {type:object,properties,required} 且键无 -- 前缀", async () => {
    const { stdout } = await runCli(["help", "--json"]);
    const j = JSON.parse(stdout) as HelpJson;
    for (const c of j.commands) {
      assert.equal(c.params.type, "object");
      assert.ok(c.params.required !== undefined, `命令 ${c.name} 缺 required`);
      for (const key of Object.keys(c.params.properties)) {
        assert.ok(!key.startsWith("--"), `properties 键 "${key}" 带 -- 前缀`);
      }
    }
    const open = j.commands.find((c) => c.name === "open")!;
    assert.deepEqual(open.params.required, ["url"]);
    assert.equal(open.params.properties.wait.type, "number");
  });

  test("help 不带 --json 也输出可解析契约（默认 JSON 输出）", async () => {
    const { exitCode, stdout } = await runCli(["help"]);
    assert.equal(exitCode, 0);
    const j = JSON.parse(stdout) as HelpJson;
    assert.equal(j.cli, "browser-test");
  });

  test("open 缺 url → ERR_BROWSER_INVALID_PARAMS（不 spawn python）", async () => {
    const { calls, fn } = makeMockSpawn([]);
    const { exitCode, stdout } = await runCli(["open"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 1);
    const j = JSON.parse(stdout) as CliErr;
    assert.equal(j.status, "error");
    assert.equal(j.code, ERR.INVALID_PARAMS);
    assert.equal(calls.length, 0, "参数错误不应 spawn python");
  });

  test("open --wait 非正整数 → ERR_BROWSER_INVALID_PARAMS", async () => {
    const { calls, fn } = makeMockSpawn([]);
    const r1 = await runCli(["open", "http://x", "--wait", "abc"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(JSON.parse(r1.stdout).code, ERR.INVALID_PARAMS);
    const r2 = await runCli(["open", "http://x", "--wait", "-5"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(JSON.parse(r2.stdout).code, ERR.INVALID_PARAMS);
    assert.equal(calls.length, 0);
  });

  test("open 未知 flag → ERR_BROWSER_INVALID_PARAMS（严格防拼错）", async () => {
    const { fn } = makeMockSpawn([]);
    const { exitCode, stdout } = await runCli(["open", "http://x", "--selector", "#a"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 1);
    assert.equal(JSON.parse(stdout).code, ERR.INVALID_PARAMS);
  });

  test("assert 缺 selector → ERR_BROWSER_INVALID_PARAMS", async () => {
    const { fn } = makeMockSpawn([]);
    const { stdout } = await runCli(["assert"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(JSON.parse(stdout).code, ERR.INVALID_PARAMS);
  });

  test("未知命令 → ERR_UNKNOWN_COMMAND", async () => {
    const { fn } = makeMockSpawn([]);
    const { exitCode, stdout } = await runCli(["click"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 1);
    const j = JSON.parse(stdout) as CliErr;
    assert.equal(j.code, ERR.UNKNOWN_COMMAND);
  });

  test("spawn 参数规范化：open url + --wait 传给 python", async () => {
    const ok = JSON.stringify({ status: "ok", data: { ok: true, kind: "open", title: "T", url: "http://x" } });
    const { calls, fn } = makeMockSpawn([{ stdout: ok }]);
    await runCli(["open", "http://example.com", "--wait", "300", "--json"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].pys[0], "fake-python");
    // python argv 尾部 = 规范化参数（PYTHON_SCRIPT 之后的 open url --wait 300）
    assert.deepEqual(calls[0].argv.slice(-4), ["open", "http://example.com", "--wait", "300"]);
  });

  test("JSON 透传：python stdout 原样输出 + 退出码透传（open ok → 0）", async () => {
    const ok = JSON.stringify({ status: "ok", data: { ok: true, kind: "open", title: "Example", url: "http://example.com" } });
    const { fn } = makeMockSpawn([{ stdout: ok, exitCode: 0 }]);
    const { exitCode, stdout } = await runCli(["open", "http://example.com"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 0);
    const j = JSON.parse(stdout) as CliOk;
    assert.equal(j.status, "ok");
    assert.equal(j.data.kind, "open");
  });

  test("assert 未命中（ok:false + exit 1）→ 透传 JSON + 退出码 1（业务失败可阻断）", async () => {
    const miss = JSON.stringify({ status: "ok", data: { ok: false, kind: "assert", found: false, reason: "未找到元素: #x" } });
    const { fn } = makeMockSpawn([{ stdout: miss, exitCode: 1 }]);
    const { exitCode, stdout } = await runCli(["assert", "#x"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 1);
    const j = JSON.parse(stdout) as CliOk;
    assert.equal(j.status, "ok");
    assert.equal(j.data.ok, false);
    assert.equal(j.data.found, false);
  });

  test("assert 命中（ok:true + exit 0）→ 透传 + 退出码 0", async () => {
    const hit = JSON.stringify({ status: "ok", data: { ok: true, kind: "assert", found: true, text: "ok", matched: true } });
    const { fn } = makeMockSpawn([{ stdout: hit, exitCode: 0 }]);
    const { exitCode } = await runCli(["assert", "#probe"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 0);
  });

  test("python 输出非 JSON → ERR_BROWSER_SPAWN（含摘要，不崩溃）", async () => {
    const { fn } = makeMockSpawn([{ stdout: "Traceback (most recent call last):\nboom", stderr: "x", exitCode: 1 }]);
    const { exitCode, stdout } = await runCli(["read"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 1);
    const j = JSON.parse(stdout) as CliErr;
    assert.equal(j.code, ERR.SPAWN);
  });

  test("python 无输出 → ERR_BROWSER_SPAWN", async () => {
    const { fn } = makeMockSpawn([{ stdout: "", stderr: "", exitCode: 1 }]);
    const { exitCode, stdout } = await runCli(["read"], { spawnPython: fn, resolvePython: mockResolve });
    assert.equal(exitCode, 1);
    assert.equal(JSON.parse(stdout).code, ERR.SPAWN);
  });

  test("resolvePython 优先 BROWSER_TEST_PYTHON（env 注入优先于回退）", async () => {
    const ok = JSON.stringify({ status: "ok", data: { ok: true, kind: "self-test", found: true, text: "ok" } });
    const { calls, fn } = makeMockSpawn([{ stdout: ok }]);
    let seenEnv: Record<string, string | undefined> | undefined;
    const resolve = (env: Record<string, string | undefined>) => {
      seenEnv = env;
      assert.equal(env.BROWSER_TEST_PYTHON, "CUSTOM_PY");
      return [env.BROWSER_TEST_PYTHON!];
    };
    await runCli(["self-test"], { spawnPython: fn, resolvePython: resolve, env: { BROWSER_TEST_PYTHON: "CUSTOM_PY" } });
    assert.ok(seenEnv, "resolvePython 应被调用");
    assert.equal(calls[0].pys[0], "CUSTOM_PY");
  });

  test("read 无 selector 规范化：--url 传给 python（无位置参数）", async () => {
    const ok = JSON.stringify({ status: "ok", data: { ok: true, kind: "read", selector: null, text: "body", count: 1 } });
    const { calls, fn } = makeMockSpawn([{ stdout: ok }]);
    await runCli(["read", "--url", "http://x/"], { spawnPython: fn, resolvePython: mockResolve });
    const argv = calls[0].argv;
    assert.ok(argv.includes("--url") && argv.includes("http://x/"), `read argv 应含 --url: ${argv}`);
  });

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log(`  ✅ ${t.name}`);
    } catch (e) {
      failed++;
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
    }
  }

  console.log(`\nbrowser-test: ${passed} 通过, ${failed} 失败\n`);
  if (failed > 0) process.exitCode = 1;
}
