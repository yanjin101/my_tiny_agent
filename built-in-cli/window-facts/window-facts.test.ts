// =============================================================================
// 测试：window-facts CLI 契约（help/错误码/JSON 输出结构）
// 说明：spawn 项目 venv python 跑 window-facts.py，验证输出契约。
//       真实窗口状态不 mock（list 返回真实窗口），只校验结构完整性。
// =============================================================================

import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";

const execFileP = promisify(execFile);

const PYTHON = resolve(".mypi/mcp/venv/Scripts/python.exe");
const CLI = resolve("built-in-cli/window-facts/bin/window-facts.py");

async function runCli(args: string[]): Promise<string> {
  const { stdout } = await execFileP(PYTHON, [CLI, ...args], { timeout: 15000 });
  return stdout;
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => tests.push({ name, fn });

  console.log("\n📦 window-facts");

  test("help --json 输出命令 Schema（CLI Harness 合规）", async () => {
    const out = await runCli(["help", "--json"]);
    const j = JSON.parse(out) as { status: string; data: { cli: string; commands: Array<{ name: string }> } };
    assert.equal(j.status, "ok");
    assert.equal(j.data.cli, "window-facts");
    const names = j.data.commands.map((c) => c.name);
    assert.ok(names.includes("list"), `缺 list: ${names}`);
    assert.ok(names.includes("active"), `缺 active: ${names}`);
    assert.ok(names.includes("self-test"), `缺 self-test: ${names}`);
  });

  test("未知子命令 → ERR_UNKNOWN_COMMAND", async () => {
    const out = await runCli(["bogus"]);
    const j = JSON.parse(out) as { code: string };
    assert.equal(j.code, "ERR_UNKNOWN_COMMAND");
  });

  test("list 输出 JSON 可解析且窗口字段完整", async () => {
    const out = await runCli(["list"]);
    const j = JSON.parse(out) as {
      status: string;
      data: { windows: Array<{ hwnd: number; title: string; rect: { x: number; y: number; w: number; h: number }; pid: number }> };
    };
    assert.equal(j.status, "ok");
    assert.ok(Array.isArray(j.data.windows), "windows 应为数组");
    assert.ok(j.data.windows.length > 0, "应有可见窗口");
    const w = j.data.windows[0];
    assert.equal(typeof w.hwnd, "number");
    assert.equal(typeof w.title, "string");
    assert.equal(typeof w.rect.x, "number");
    assert.equal(typeof w.rect.w, "number");
    assert.equal(typeof w.pid, "number");
  });

  test("active 输出 JSON 可解析（active 为对象或 null）", async () => {
    const out = await runCli(["active"]);
    const j = JSON.parse(out) as { status: string; data: { active: { hwnd: number; title: string } | null } };
    assert.equal(j.status, "ok");
    assert.ok(j.data.active === null || typeof j.data.active.hwnd === "number", "active 应为对象或 null");
  });

  test("self-test 输出 JSON（ok:true + count）", async () => {
    const out = await runCli(["self-test"]);
    const j = JSON.parse(out) as { status: string; data: { ok: boolean; count: number } };
    assert.equal(j.status, "ok");
    assert.equal(j.data.ok, true);
    assert.ok(j.data.count >= 0);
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

  console.log(`\nwindow-facts: ${passed} 通过, ${failed} 失败\n`);
  if (failed > 0) process.exitCode = 1;
}
