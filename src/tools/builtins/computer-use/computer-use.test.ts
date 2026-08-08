// =============================================================================
// 测试：computer_use 内置工具（消费大脑介入通道 serve HTTP）
// 覆盖：action → serve 端点映射（command/events）+ 错误透传。
// mock 全局 fetch（不依赖真实 serve）。
// =============================================================================

import { strict as assert } from "node:assert";

import { computerUseTool } from "./computer-use.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve()
        .then(fn)
        .then(
          () => {
            passed++;
          },
          (e) => {
            console.error(`  ❌ ${name}: ${(e as Error).message}`);
            failed++;
          },
        ),
    );
  };

  console.log("\n📦 tools/builtins/computer-use");

  /** mock fetch：记录请求 + 返回可控响应 */
  const mockFetch = (responses: Array<Record<string, unknown> | Error>) => {
    const calls: Array<{ url: string; init?: { method?: string; body?: string } }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init?: { method?: string; body?: string }) => {
      calls.push({ url: String(input), init });
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return {
        ok: true,
        status: 200,
        json: async () => r,
      } as Response;
    }) as typeof fetch;
    return {
      calls,
      restore: () => {
        globalThis.fetch = original;
      },
    };
  };

  const execute = (args: Record<string, unknown>) => computerUseTool.execute(args as never, {} as never);

  test("run → POST /api/command {name:run, args} + 返回快照", async () => {
    const m = mockFetch([{ ok: true, data: { execution_status: "running", session_id: "c1" } }]);
    try {
      const r = (await execute({ action: "run", workflow: "wf.md" })) as { data: { execution_status: string }; isError: boolean };
      assert.equal(r.isError, false);
      assert.equal(r.data.execution_status, "running");
      const call = m.calls[0]!;
      assert.ok(call.url.includes("/api/command"), "走 command 端点");
      const body = JSON.parse(call.init?.body ?? "{}") as { name: string; args: { workflow: string } };
      assert.equal(body.name, "run");
      assert.equal(body.args.workflow, "wf.md");
    } finally {
      m.restore();
    }
  });

  test("events → GET /api/events?after=&timeout= + 返回事件/游标", async () => {
    const m = mockFetch([{ ok: true, events: [{ type: "engine.upgrade" }], next_seq: 7 }]);
    try {
      const r = (await execute({ action: "events", after: 3, timeout: 5000 })) as { data: { next_seq: number }; isError: boolean };
      assert.equal(r.isError, false);
      assert.equal(r.data.next_seq, 7);
      assert.ok(m.calls[0]!.url.includes("/api/events?after=3&timeout=5000"), "events 端点带游标");
    } finally {
      m.restore();
    }
  });

  test("serve 错误 → isError + 错误码透传", async () => {
    const m = mockFetch([{ ok: false, code: "ERR_OPENHANDS_CLIENT_COMMAND", message: "非法状态" }]);
    try {
      const r = (await execute({ action: "pause" })) as { isError: boolean; data: string };
      assert.equal(r.isError, true);
      assert.ok(r.data.includes("ERR_OPENHANDS_CLIENT_COMMAND"), "错误码透传");
    } finally {
      m.restore();
    }
  });

  test("serve 未起（连接拒绝）→ isError 提示", async () => {
    const m = mockFetch([new Error("fetch failed")]);
    try {
      const r = (await execute({ action: "status" })) as { isError: boolean; data: string };
      assert.equal(r.isError, true);
      assert.ok(r.data.includes("fetch failed") || r.data.includes("连接"), "连接错误提示");
    } finally {
      m.restore();
    }
  });

  await Promise.all(tests);
  console.log(`  computer-use tool: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}
