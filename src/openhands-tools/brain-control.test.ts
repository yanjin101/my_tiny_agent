// =============================================================================
// 测试：brain-control MCP server（协议分发 + 工具面 + target 路由）
// 覆盖（plan 验收标准）：
//   1 MCP 协议：initialize / tools/list / tools/call / ping
//   2 工具面：cu_*（cerebellum）+ cu_review（复盘）全套暴露（无 brain_*——监督入口统一 e2e）
//   3 cu_review 写白名单（goalMemoryRoot 注入临时目录）+ ../ 越界拒绝
// 真实壳集成（REST/WS）不在单测覆盖——由 e2e 阶段验证。
// 移植自参考源 openhand_service/tools/brain-control.test.ts（参考源 = MYPI_REF），
//   测试执行改串行（{name, fn} 注册 + 末尾逐测试 await——沿用 computer-use 修复判定，防全局状态竞态）。
// =============================================================================

import { strict as assert } from "node:assert";
import { Readable, Writable } from "node:stream";

import { startBrainControlServer } from "./brain-control.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 brain-control");

  // ---- 测试工具：虚拟 stdio 对（收集输出行 + 可注入输入）----
  class PairIO {
    input = new Readable({ read() {} });
    outputLines: string[] = [];
    output = new Writable({
      write: (chunk: Buffer, _enc, cb) => {
        this.outputLines.push(chunk.toString("utf-8").trim());
        cb();
      },
    });
    send(msg: unknown) {
      this.input.push(JSON.stringify(msg) + "\n");
    }
    waitResponse(pred: (line: string) => boolean, timeoutMs = 2000): Promise<string> {
      const t0 = Date.now();
      return new Promise((resolve, reject) => {
        const poll = () => {
          const hit = this.outputLines.find(pred);
          if (hit !== undefined) {
            resolve(hit);
            return;
          }
          if (Date.now() - t0 > timeoutMs) {
            reject(new Error(`超时未收到响应；已收到: ${this.outputLines.join(" | ")}`));
            return;
          }
          setTimeout(poll, 20);
        };
        poll();
      });
    }
  }

  test("MCP initialize 返回 serverInfo + tools capability", async () => {
    const io = new PairIO();
    const server = startBrainControlServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
    const resp = await io.waitResponse((l) => l.includes('"serverInfo"'));
    const parsed = JSON.parse(resp);
    assert.equal(parsed.result.serverInfo.name, "mypi-brain-control");
    assert.ok(parsed.result.capabilities.tools);
    server.close();
  });

  test("tools/list 暴露 cu_* + cu_review 全套（无 brain_*）", async () => {
    const io = new PairIO();
    const server = startBrainControlServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"tools"'));
    const parsed = JSON.parse(resp);
    const names = (parsed.result.tools as Array<{ name: string }>).map((t) => t.name);
    for (const expected of [
      "cu_run", "cu_abort", "cu_resume", "cu_pause", "cu_interrupt",
      "cu_confirm", "cu_finish", "cu_cleanup", "cu_status", "cu_get_events",
      "cu_review",
    ]) {
      assert.ok(names.includes(expected), `缺少工具 ${expected}`);
    }
    // brain_* 监督工具已删（主 agent 监督入口统一 e2e-mcp）
    for (const gone of ["brain_spawn", "brain_observe", "brain_intervene", "brain_get_events"]) {
      assert.ok(!names.includes(gone), `不应再暴露 ${gone}`);
    }
    server.close();
  });

  test("ping 返回空 result", async () => {
    const io = new PairIO();
    const server = startBrainControlServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 3, method: "ping" });
    const resp = await io.waitResponse((l) => l.includes('"id":3'));
    assert.deepEqual(JSON.parse(resp).result, {});
    server.close();
  });

  test("未知工具返回 isError（不崩溃）", async () => {
    const io = new PairIO();
    const server = startBrainControlServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "cu_nonexistent", arguments: {} } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    assert.ok(String(parsed.result.content[0].text).includes("unknown tool"));
    server.close();
  });

  test("cu_review 写文件（复盘沉淀工具面，白名单内）", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "brain-control-review-"));
    const target = join(dir, "audit.md");
    const server = startBrainControlServer({ input: io.input, output: io.output, toolTimeoutMs: 2000, goalMemoryRoot: dir });
    io.send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "cu_review", arguments: { path: target, content: "# 复盘\n- 结论 ok" } } });
    const resp = await io.waitResponse((l) => l.includes('"id":5'));
    const parsed = JSON.parse(resp);
    assert.equal(parsed.result.content[0].text.includes("ok"), true);
    assert.equal(readFileSync(target, "utf-8"), "# 复盘\n- 结论 ok");
    rmSync(dir, { recursive: true, force: true });
    server.close();
  });

  test("cu_review 越界路径（白名单外）→ 拒绝", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "brain-control-review-"));
    const outside = join(dir, "..", "escape.md"); // ../ 逃逸
    const server = startBrainControlServer({ input: io.input, output: io.output, toolTimeoutMs: 2000, goalMemoryRoot: join(dir, "goal_memory") });
    io.send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "cu_review", arguments: { path: outside, content: "x" } } });
    const resp = await io.waitResponse((l) => l.includes('"id":5'));
    const parsed = JSON.parse(resp);
    assert.ok(parsed.result.isError === true, "越界应 isError");
    assert.ok(String(parsed.result.content[0].text).includes("goal_memory 白名单"), "错误消息含白名单提示");
    assert.equal(existsSync(outside), false, "越界文件不应被写");
    rmSync(dir, { recursive: true, force: true });
    server.close();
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

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`brain-control 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
