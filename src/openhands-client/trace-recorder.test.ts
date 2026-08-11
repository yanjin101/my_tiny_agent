// =============================================================================
// 测试：trace-recorder（壳内小脑链路记录端）
// 闭环验证覆盖 plan 全部原始目标：
//   1 基本配对：run → run 根 + tool 子 span（tool_call_id 配对，parentSpanId 正确）
//   2 升级记录：escalate → run attrs.upgrades[]
//   3 孤儿容忍：terminal 无 start → 孤儿 tool span 落盘、不抛错
//   4 失败隔离：traces 目录不可写 → recorder 不抛，client 命令仍正常
//   5 文件命名：conversation-<sessionId>.jsonl（落盘 conversations/ 子目录——目录分层模拟）
// 命名对齐（2026-08-11）：根 span kind/name = run（壳会话一次 run()，交互级）；前缀 conversation-
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createOpenHandsClient } from "./index.ts";
import { TraceRecorder, type TraceSpan } from "./trace-recorder.ts";
import { InMemoryTransport } from "./transport.ts";
import { Status } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve().then(fn).then(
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

  console.log("\n📦 trace-recorder");

  // ---------------------------------------------------------------------------
  // 工具：构造 client + recorder（每个用例独立目录）
  // ---------------------------------------------------------------------------

  let caseCounter = 0;
  function setup(options?: { workflowVersion?: string }): { client: ReturnType<typeof createOpenHandsClient>; transport: InMemoryTransport; recorder: TraceRecorder; tracesDir: string } {
    caseCounter += 1;
    const root = mkdtempSync(join(tmpdir(), `trace-recorder-${caseCounter}-`));
    const stateDir = join(root, "state");
    // 目录分层模拟：recorder.dir = .mypi/traces/conversations/（recorder 落盘该子目录，消费端按目录区分来源）
    const tracesDir = join(root, "traces", "conversations");
    const transport = new InMemoryTransport();
    const client = createOpenHandsClient({
      dir: stateDir,
      transport,
      workflowRef: "computer-use-v2.md",
    });
    const recorder = new TraceRecorder({ client, dir: tracesDir, ...(options?.workflowVersion !== undefined ? { workflowVersion: options.workflowVersion } : {}) });
    return { client, transport, recorder, tracesDir };
  }

  function readSpans(tracesDir: string, sessionId: string): TraceSpan[] {
    const file = join(tracesDir, `conversation-${sessionId}.jsonl`);
    assert.ok(existsSync(file), `trace 文件应存在: conversation-${sessionId}.jsonl`);
    return readFileSync(file, "utf-8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as TraceSpan);
  }

  test("基本配对：run → run 根 + tool 子 span（配对/层级/时长/状态）", async () => {
    const { client, transport, recorder, tracesDir } = setup();
    try {
      // run：IDLE → RUNNING（InMemory sessionNew 返回 mem-1）
      const st = await client.run();
      assert.equal(st.execution_status, Status.RUNNING);
      const sessionId = st.session_id;
      assert.ok(sessionId, "run 后应有 session_id");

      // 小脑发起屏幕工具调用（transport 事件 → 投影 → recorder）
      transport.emit({
        kind: "tool_call_start",
        tool_call_id: "call-1",
        tool_name: "screen-capture",
      });
      transport.emit({
        kind: "tool_call_terminal",
        tool_call_id: "call-1",
        tool_name: "screen-capture",
        status: "success",
        raw_output: "captured: screen.png",
      });

      // finish：RUNNING → FINISHED（关闭 run 根）
      await client.cleanup();

      const spans = readSpans(tracesDir, sessionId!);
      assert.equal(spans.length, 2, "应落盘 run 根 + tool 子 span");

      const root = spans.find((s) => s.kind === "run");
      const tool = spans.find((s) => s.kind === "tool");
      assert.ok(root, "应有 run 根 span");
      assert.ok(tool, "应有 tool 子 span");

      assert.equal(root!.name, "run");
      assert.equal(root!.status, "ok");
      assert.equal(root!.parentSpanId, undefined, "根 span 无父");
      assert.equal(root!.attrs.subagentType, "kimi-acp");
      assert.equal(root!.attrs.toolCount, 1, "run attrs 记录工具数");
      assert.ok(root!.endedAt !== undefined && root!.duration !== undefined, "根 span 应有结束时间/时长");
      assert.ok(root!.startedAt <= root!.endedAt!, "startedAt ≤ endedAt");

      assert.equal(tool!.name, "tool.exec");
      assert.equal(tool!.parentSpanId, root!.spanId, "tool 子 span 挂在 run 根下");
      assert.equal(tool!.status, "ok");
      assert.equal(tool!.attrs.toolName, "screen-capture");
      assert.equal(tool!.attrs.isError, false);
      assert.ok(typeof tool!.attrs.resultPreview === "string" && tool!.attrs.resultPreview.includes("captured: screen.png"), "resultPreview 含 raw_output");
      assert.ok(tool!.duration !== undefined, "tool span 应有时长");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }
  });

  test("升级记录：escalate → run attrs.upgrades[]", async () => {
    const { client, transport, recorder, tracesDir } = setup();
    try {
      await client.run();
      const sessionId = client.status().session_id;

      // 升级声明（本项目 escalate 解析在消费方 ToolStateTracker——测试直接调 client.escalate() 触发 engine.upgrade）
      await client.escalate({
        level: 2,
        reason: "OCR 识别率过低，需要大脑介入",
        stage: "B",
      });
      await client.cleanup();

      const spans = readSpans(tracesDir, sessionId!);
      const root = spans.find((s) => s.kind === "run");
      assert.ok(root, "应有 run 根 span");
      const upgrades = root!.attrs.upgrades as Array<{ level: number; reason: string; state: string }>;
      assert.ok(Array.isArray(upgrades) && upgrades.length === 1, "upgrades 应记录 1 条升级");
      assert.equal(upgrades[0]!.level, 2);
      assert.equal(upgrades[0]!.state, "WAITING");
      assert.ok(upgrades[0]!.reason.includes("OCR"), "升级 reason 完整记录");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }
  });

  test("孤儿容忍：terminal 无 start → 孤儿 tool span 落盘、不抛错", async () => {
    const { client, transport, recorder, tracesDir } = setup();
    try {
      await client.run();
      const sessionId = client.status().session_id;

      // 直接发 terminal（无 start）——进程重启后半程事件模拟
      transport.emit({
        kind: "tool_call_terminal",
        tool_call_id: "orphan-1",
        tool_name: "ocr-read",
        status: "failed",
        raw_output: "timeout",
      });
      await client.cleanup();

      const spans = readSpans(tracesDir, sessionId!);
      const orphan = spans.find((s) => s.kind === "tool" && s.attrs.tool_call_id === "orphan-1");
      assert.ok(orphan, "孤儿 tool span 应落盘");
      assert.equal(orphan!.status, "error", "failed → error 状态");
      assert.equal(orphan!.attrs.isError, true);
      assert.equal(orphan!.parentSpanId, spans.find((s) => s.kind === "run")?.spanId, "孤儿挂 run 根下");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }
  });

  test("失败隔离：traces 目录不可写 → recorder 不抛，client 命令仍正常", async () => {
    const { client, transport, recorder, tracesDir } = setup();
    try {
      // 让 traces 目录不可写：先删目录，再放一个同名文件占位（appendFileSync 会失败）
      rmSync(tracesDir, { recursive: true, force: true });
      // 占位：traces/conversations 作为文件存在 → mkdirSync recursive 会抛 EEXIST/ENOTDIR
      //（先建父目录 traces/——占位文件写入前父目录必须存在）
      const { writeFileSync } = await import("node:fs");
      mkdirSync(dirname(tracesDir), { recursive: true });
      writeFileSync(tracesDir, "i am a file, not a dir", "utf-8");

      // 事件流照常（recorder 内部 warn，不冒泡）
      await client.run();
      const sessionId = client.status().session_id;
      transport.emit({
        kind: "tool_call_start",
        tool_call_id: "c1",
        tool_name: "screen-capture",
      });
      transport.emit({
        kind: "tool_call_terminal",
        tool_call_id: "c1",
        tool_name: "screen-capture",
        status: "success",
      });
      await client.cleanup();

      // client 命令仍正常（状态机/Fact 不受影响）
      assert.equal(client.status().execution_status, Status.IDLE, "cleanup 后回到 IDLE");
      assert.ok(sessionId, "session 仍存在");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }
  });

  test("workflowVersion：注入版本 → run 根 span attrs 记录，未注入 → 无该字段", async () => {
    // 注入版本 → 写入 attrs
    const { client, recorder, tracesDir } = setup({ workflowVersion: "v2" });
    try {
      await client.run();
      const sessionId = client.status().session_id;
      await client.cleanup();
      const spans = readSpans(tracesDir, sessionId!);
      const root = spans.find((s) => s.kind === "run");
      assert.ok(root, "应有 run 根 span");
      assert.equal(root!.attrs.workflowVersion, "v2", "注入版本应写入 attrs");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }

    // 未注入版本 → 无 workflowVersion 字段（向后兼容）
    const { client: c2, recorder: r2, tracesDir: d2 } = setup();
    try {
      await c2.run();
      const sessionId2 = c2.status().session_id;
      await c2.cleanup();
      const spans2 = readSpans(d2, sessionId2!);
      const root2 = spans2.find((s) => s.kind === "run");
      assert.ok(root2, "应有 run 根 span");
      assert.equal(root2!.attrs.workflowVersion, undefined, "未注入版本不应写字段");
    } finally {
      r2.dispose();
      rmSync(join(d2, "..", ".."), { recursive: true, force: true });
    }
  });

  test("结论卡片：finish → engine.output → run attrs.conclusion（HTML 结论卡片渲染源）", async () => {
    const { client, transport, recorder, tracesDir } = setup();
    try {
      await client.run();
      const sessionId = client.status().session_id;

      // 小脑工具出错（errHits 计数）
      transport.emit({
        kind: "tool_call_start",
        tool_call_id: "err-1",
        tool_name: "ocr-read",
      });
      transport.emit({
        kind: "tool_call_terminal",
        tool_call_id: "err-1",
        tool_name: "ocr-read",
        status: "error",
        raw_output: "read failed",
      });
      // 升级到 WAITING → finish 收尾（finish 要求 stuck/waiting；emit engine.output done + detail）
      await client.escalate({ level: 2, reason: "需要人工确认", stage: "C" });
      await client.finish("任务完成，达到预期目标");

      const spans = readSpans(tracesDir, sessionId!);
      const root = spans.find((s) => s.kind === "run");
      assert.ok(root, "应有 run 根 span");
      assert.equal(root!.attrs.conclusion, "done: 任务完成，达到预期目标", "conclusion 应来自 engine.output");
      assert.equal(root!.attrs.errHits, 1, "errHits 应计数工具错误");
      assert.equal(root!.status, "error", "有 errHits → 根 span 标 error");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }
  });

  test("结论兜底：无 finish（cleanup 收尾）→ conclusion 非空兜底文案", async () => {
    const { client, recorder, tracesDir } = setup();
    try {
      await client.run();
      const sessionId = client.status().session_id;
      await client.cleanup();

      const spans = readSpans(tracesDir, sessionId!);
      const root = spans.find((s) => s.kind === "run");
      assert.ok(root, "应有 run 根 span");
      assert.ok(typeof root!.attrs.conclusion === "string" && (root!.attrs.conclusion as string).length > 0, "结论卡片不应恒空（兜底文案）");
    } finally {
      recorder.dispose();
      rmSync(join(tracesDir, "..", ".."), { recursive: true, force: true });
    }
  });

  await Promise.all(tests);
  console.log(`  ✅ ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}
