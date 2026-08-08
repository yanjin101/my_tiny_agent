// =============================================================================
// 测试：Hook 系统 v2（types + events + loader + registry + bridge）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";

import type { AgentEvent } from "../types.ts";
import type { Hook, HookError, HookLoadResult } from "./types.ts";
import { isValidEvent, HOOK_EVENT_NAMES, describeEvent } from "./events.ts";
import { parseHookFile, loadHooks, validateHook, parseOnLine, parseOnSection } from "./loader.ts";
import { HookRegistry } from "./registry.ts";
import { createHookBridge } from "./bridge.ts";

export async function run() {
  let passed = 0;
  let failed = 0;

  // 串行执行：async 测试共享全局状态，必须按声明顺序跑完再跑下一个
  let chain: Promise<void> = Promise.resolve();
  function test(name: string, fn: () => void | Promise<void>) {
    chain = chain.then(async () => {
      try {
        await fn();
        passed++;
      } catch (e) {
        console.error(`  ❌ ${name}: ${e}`);
        failed++;
      }
    });
  }

  console.log("\n📦 hooks");

  // =========================================================================
  // events 测试
  // =========================================================================

  console.log("  ── events ──");

  test("HOOK_EVENT_NAMES 覆盖全部 AgentEvent type", () => {
    const expected: AgentEvent["type"][] = [
      "agent_start",
      "agent_end",
      "turn_start",
      "turn_end",
      "message_stream",
      "stream_end",
      "tool_execution_start",
      "tool_execution_end",
      "context_usage",
      "error",
    ];
    assert.equal(HOOK_EVENT_NAMES.size, expected.length);
    for (const name of expected) {
      assert.ok(HOOK_EVENT_NAMES.has(name), `应包含 ${name}`);
    }
  });

  test("isValidEvent 对合法事件名返回 true", () => {
    assert.ok(isValidEvent("tool_execution_end"));
    assert.ok(isValidEvent("turn_start"));
  });

  test("isValidEvent 对 v1 假事件名返回 false", () => {
    assert.equal(isValidEvent("BeforeConclusion"), false);
    assert.equal(isValidEvent("BeforeToolUse"), false);
    assert.equal(isValidEvent("BeforeAudit"), false);
    assert.equal(isValidEvent("PostToolUse"), false);
    assert.equal(isValidEvent("UserPromptSubmit"), false);
    assert.equal(isValidEvent(""), false);
  });

  test("describeEvent 返回中文描述", () => {
    assert.equal(describeEvent("tool_execution_end"), "工具调用后");
    assert.equal(describeEvent("context_usage"), "上下文占用");
  });

  // =========================================================================
  // loader 测试
  // =========================================================================

  console.log("  ── loader ──");

  const tmpDir = join(import.meta.dirname, "../../.test-hooks-tmp");
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });

  const validHookContent = [
    `# Hook: 工具链路记录`,
    `> 创建日期: 2026-07-31 11:00`,
    `> 场景: 测试`,
    ``,
    `## On`,
    `tool_execution_start .*Bash.*@toolName`,
    ``,
    `## Observe`,
    `记录 Bash 工具调用参数。`,
    ``,
    `## SideEffect`,
    `追加写入 .mypi/traces/tool-calls.jsonl。`,
  ].join("\n");

  const hookDir = join(tmpDir, "tool-trace");
  mkdirSync(hookDir, { recursive: true });
  writeFileSync(join(hookDir, "hook.md"), validHookContent);
  writeFileSync(join(hookDir, "handler.mjs"), "export function handle() {}");

  // kimi-code 外部 hook（install.mjs）
  const externalDir = join(tmpDir, "overseer");
  mkdirSync(externalDir, { recursive: true });
  writeFileSync(join(externalDir, "hook.md"), [
    "# Hook: Overseer",
    "## On",
    "PostToolUse",
    "## Observe",
    "记录。",
    "## SideEffect",
    "记录。",
  ].join("\n"));
  writeFileSync(join(externalDir, "install.mjs"), "");

  // 纯文档目录（无 handler）
  const docDir = join(tmpDir, "doc-only");
  mkdirSync(docDir, { recursive: true });
  writeFileSync(join(docDir, "hook.md"), validHookContent);

  test("parseOnLine 解析 event", () => {
    const r = parseOnLine("tool_execution_end");
    assert.equal(r.event, "tool_execution_end");
    assert.equal(r.matcher, undefined);
  });

  test("parseOnLine 解析 pattern", () => {
    const r = parseOnLine("tool_execution_start .*Bash.*");
    assert.equal(r.event, "tool_execution_start");
    assert.deepEqual(r.matcher, { pattern: ".*Bash.*" });
  });

  test("parseOnLine 解析 pattern@field", () => {
    const r = parseOnLine("tool_execution_start .*Bash.*@toolName");
    assert.equal(r.event, "tool_execution_start");
    assert.deepEqual(r.matcher, { pattern: ".*Bash.*", field: "toolName" });
  });

  test("parseOnLine 未知 @field 视为 pattern 的一部分", () => {
    const r = parseOnLine("tool_execution_start a@b");
    assert.deepEqual(r.matcher, { pattern: "a@b" });
  });

  test("parseHookFile 解析合法文件 → Hook 对象", () => {
    const hook = parseHookFile(join(hookDir, "hook.md"));
    assert.equal(hook.name, "工具链路记录");
    assert.equal(hook.event, "tool_execution_start");
    assert.deepEqual(hook.matcher, { pattern: ".*Bash.*", field: "toolName" });
    assert.ok(hook.observe.includes("Bash"), `observe: ${hook.observe}`);
    assert.ok(hook.sideEffect.includes("tool-calls.jsonl"));
    assert.ok(hook.handlerPath.endsWith("handler.mjs"));
    assert.ok(hook.sourcePath.endsWith("hook.md"));
    // v1 字段不存在
    assert.equal((hook as unknown as Record<string, unknown>).gate, undefined);
    assert.equal((hook as unknown as Record<string, unknown>).checks, undefined);
  });

  test("parseHookFile 文件不存在 → 抛 ERR_HOOK_FILE_NOT_FOUND", () => {
    try {
      parseHookFile(join(tmpDir, "nonexistent/hook.md"));
      assert.fail("应抛出错误");
    } catch (err) {
      const e = err as HookError;
      assert.equal(e.code, "ERR_HOOK_FILE_NOT_FOUND");
    }
  });

  test("parseHookFile 空文件 → 抛 ERR_HOOK_INVALID_FORMAT", () => {
    const emptyDir = join(tmpDir, "empty");
    mkdirSync(emptyDir, { recursive: true });
    writeFileSync(join(emptyDir, "hook.md"), "");
    try {
      parseHookFile(join(emptyDir, "hook.md"));
      assert.fail("应抛出错误");
    } catch (err) {
      const e = err as HookError;
      assert.equal(e.code, "ERR_HOOK_INVALID_FORMAT");
    }
  });

  test("parseHookFile 事件名 * → 抛 ERR_HOOK_UNKNOWN_EVENT（MVP 不支持 wildcard）", () => {
    const wcDir = join(tmpDir, "wc-hook");
    mkdirSync(wcDir, { recursive: true });
    writeFileSync(join(wcDir, "hook.md"), [
      "# Hook: 全事件记录",
      "## On",
      "*",
      "## Observe",
      "记录所有事件。",
      "## SideEffect",
      "追加写入审计日志。",
    ].join("\n"));
    writeFileSync(join(wcDir, "handler.mjs"), "export function handle() {}");
    try {
      parseHookFile(join(wcDir, "hook.md"));
      assert.fail("应抛出错误");
    } catch (err) {
      const e = err as HookError;
      assert.equal(e.code, "ERR_HOOK_UNKNOWN_EVENT");
    }
  });

  test("parseHookFile 非法事件名 → 抛 ERR_HOOK_UNKNOWN_EVENT", () => {
    const badDir = join(tmpDir, "bad-event");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, "hook.md"), [
      "# Hook: 坏事件",
      "## On",
      "BeforeAudit",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n"));
    try {
      parseHookFile(join(badDir, "hook.md"));
      assert.fail("应抛出错误");
    } catch (err) {
      const e = err as HookError;
      assert.equal(e.code, "ERR_HOOK_UNKNOWN_EVENT");
    }
  });

  test("loadHooks 加载内部 hook + 跳过外部 + 报错纯文档", () => {
    const result: HookLoadResult = loadHooks(tmpDir);
    const names = result.hooks.map((h) => h.name);
    assert.ok(names.includes("工具链路记录"), `hooks: ${names.join(", ")}`);
    assert.ok(!names.includes("Overseer"), "外部 hook 不应被加载");
    // 纯文档目录 → 报错
    const missing = result.errors.find((e) => e.path === docDir);
    assert.ok(missing, "纯文档目录应报 ERR_HOOK_HANDLER_MISSING");
    assert.ok(missing?.message.includes("不是 hook"), missing?.message);
    // overseer 计入 skipped
    assert.ok(result.skipped.some((s) => s.path === externalDir));
  });

  test("validateHook 合法 hook → valid=true", () => {
    const hook = parseHookFile(join(hookDir, "hook.md"));
    const result = validateHook(hook);
    assert.ok(result.valid);
  });

  test("validateHook 空 name → valid=false", () => {
    const hook = parseHookFile(join(hookDir, "hook.md"));
    hook.name = "   ";
    const result = validateHook(hook);
    assert.equal(result.valid, false);
    assert.ok(result.errors.length > 0);
  });

  // =========================================================================
  // registry 测试
  // =========================================================================

  console.log("  ── registry ──");

  test("registry.register/getAll → 注册后能查到", () => {
    const reg = new HookRegistry();
    const hook = parseHookFile(join(hookDir, "hook.md"));
    reg.register(hook);
    assert.equal(reg.size, 1);
    assert.equal(reg.getAll()[0].name, "工具链路记录");
  });

  test("registry.findByEvent → 按事件名过滤", () => {
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(hookDir, "hook.md")));
    assert.equal(reg.findByEvent("tool_execution_start").length, 1);
    assert.equal(reg.findByEvent("turn_start").length, 0);
  });

  test("registry.findSubscribers → field 精确匹配", () => {
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(hookDir, "hook.md"))); // pattern .*Bash.*@toolName

    const matched = reg.findSubscribers("tool_execution_start", {
      type: "tool_execution_start",
      toolName: "Bash",
      args: { cmd: "ls" },
    });
    assert.equal(matched.length, 1);

    const unmatched = reg.findSubscribers("tool_execution_start", {
      type: "tool_execution_start",
      toolName: "Read",
      args: {},
    });
    assert.equal(unmatched.length, 0);
  });

  test("registry.findSubscribers → 无 matcher 恒匹配", () => {
    const reg = new HookRegistry();
    reg.register({
      name: "all",
      event: "turn_end",
      observe: "x",
      sideEffect: "y",
      sourcePath: "t",
      handlerPath: "t/handler.mjs",
    });
    const matched = reg.findSubscribers("turn_end", {
      type: "turn_end",
      content: "",
      toolResults: [],
    });
    assert.equal(matched.length, 1);
  });

  test("registry.findSubscribers → 全字段匹配（无 field）", () => {
    const reg = new HookRegistry();
    reg.register({
      name: "err-match",
      event: "error",
      matcher: { pattern: "超时" },
      observe: "x",
      sideEffect: "y",
      sourcePath: "t",
      handlerPath: "t/handler.mjs",
    });
    const matched = reg.findSubscribers("error", { type: "error", message: "请求超时" });
    assert.equal(matched.length, 1);
  });

  test("registry.findSubscribers → 非法正则跳过", () => {
    const reg = new HookRegistry();
    reg.register({
      name: "bad-re",
      event: "turn_end",
      matcher: { pattern: "(" },
      observe: "x",
      sideEffect: "y",
      sourcePath: "t",
      handlerPath: "t/handler.mjs",
    });
    assert.equal(reg.findSubscribers("turn_end", { type: "turn_end", content: "", toolResults: [] }).length, 0);
  });

  test("registry.clear → 清空所有", () => {
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(hookDir, "hook.md")));
    reg.clear();
    assert.equal(reg.size, 0);
  });

  test("registry.findSubscribers → 按事件 + matcher 过滤", () => {
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(hookDir, "hook.md"))); // tool_execution_start .*Bash.*@toolName

    const subs = reg.findSubscribers("tool_execution_start", {
      type: "tool_execution_start",
      toolName: "Bash",
      args: {},
    });
    assert.equal(subs.length, 1);
    assert.equal(subs[0].name, "工具链路记录");

    // 其他事件查不到
    const turnSubs = reg.findSubscribers("turn_start", { type: "turn_start" });
    assert.equal(turnSubs.length, 0);
  });

  // =========================================================================
  // bridge 测试
  // =========================================================================

  console.log("  ── bridge ──");

  /** 最小化 mock Agent：手工 subscribe + emit */
  function createMockAgent() {
    const listeners: ((event: AgentEvent) => void)[] = [];
    return {
      subscribe(listener: (event: AgentEvent) => void) {
        listeners.push(listener);
        return () => {
          const idx = listeners.indexOf(listener);
          if (idx >= 0) listeners.splice(idx, 1);
        };
      },
      emit(event: AgentEvent) {
        for (const l of listeners) l(event);
      },
    };
  }

  // 真实 handler 目录（bridge 动态 import 用）
  const liveHookDir = join(tmpDir, "live-hook");
  mkdirSync(liveHookDir, { recursive: true });
  writeFileSync(join(liveHookDir, "hook.md"), [
    "# Hook: live",
    "## On",
    "tool_execution_end",
    "## Observe",
    "记录。",
    "## SideEffect",
    "写日志。",
  ].join("\n"));
  writeFileSync(
    join(liveHookDir, "handler.mjs"),
    `export function handle(hookEvent, ctx) {
  globalThis.__hookCalls = globalThis.__hookCalls || [];
  globalThis.__hookCalls.push({ hook: ctx.hook.name, ts: hookEvent.ts, toolName: hookEvent.event.toolName, id: hookEvent.id });
}`,
  );

  test("bridge 派发 → handler 收到 {ts, event}", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(liveHookDir, "hook.md")));
    createHookBridge(agent, reg);

    agent.emit({ type: "tool_execution_end", toolName: "Bash", result: "ok", isError: false });
    await new Promise((r) => setTimeout(r, 200));

    const calls = (globalThis as Record<string, unknown>).__hookCalls as
      | { hook: string; ts: number; toolName: string }[]
      | undefined;
    assert.ok(calls && calls.length === 1, `calls: ${JSON.stringify(calls)}`);
    assert.equal(calls[0].hook, "live");
    assert.equal(calls[0].toolName, "Bash");
    assert.ok(typeof calls[0].ts === "number", "ts 应为数字");
    delete (globalThis as Record<string, unknown>).__hookCalls;
  });

  test("bridge 事件 id 递增（evt_1, evt_2...）", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(liveHookDir, "hook.md")));

    createHookBridge(agent, reg);
    agent.emit({ type: "tool_execution_end", toolName: "A", result: "r", isError: false });
    await new Promise((r) => setTimeout(r, 30));
    agent.emit({ type: "tool_execution_end", toolName: "B", result: "r", isError: false });
    await new Promise((r) => setTimeout(r, 50));

    const calls = (globalThis as Record<string, unknown>).__hookCalls as
      | { hook: string; ts: number; toolName: string; id: string }[]
      | undefined;
    // 过滤掉可能迟到的其他测试记录（handler 模块按路径缓存，冷启动 import 可能延迟写入）
    const ours = (calls ?? []).filter((c) => c.toolName === "A" || c.toolName === "B");
    assert.ok(ours.length === 2, `calls: ${JSON.stringify(calls)}`);
    assert.equal(ours[0].id, "evt_1");
    assert.equal(ours[1].id, "evt_2");
    assert.notEqual(ours[0].id, ours[1].id);
    delete (globalThis as Record<string, unknown>).__hookCalls;
  });

  test("bridge handler 抛错 → 不冒泡，emit 不受影响", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();

    const errDir = join(tmpDir, "err-hook");
    mkdirSync(errDir, { recursive: true });
    writeFileSync(join(errDir, "hook.md"), [
      "# Hook: err",
      "## On",
      "tool_execution_end",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n"));
    writeFileSync(
      join(errDir, "handler.mjs"),
      `export function handle() { throw new Error("boom"); }`,
    );
    reg.register(parseHookFile(join(errDir, "hook.md")));

    let emitted = 0;
    const bridge = createHookBridge(agent, reg);
    const original = agent.subscribe; // 保持引用

    // 额外订阅者验证 emit 不受影响
    agent.subscribe(() => { emitted++; });

    let threw = false;
    try {
      agent.emit({ type: "tool_execution_end", toolName: "X", result: "", isError: false });
    } catch {
      threw = true;
    }
    await new Promise((r) => setTimeout(r, 100));

    assert.equal(threw, false, "emit 不应因 handler 抛错而抛错");
    assert.equal(emitted, 1, "其他订阅者应正常收到事件");
    bridge.unsubscribe();
  });

  test("bridge handler 超时 → 被截断且不冒泡", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();

    const slowDir = join(tmpDir, "slow-hook");
    mkdirSync(slowDir, { recursive: true });
    writeFileSync(join(slowDir, "hook.md"), [
      "# Hook: slow",
      "## On",
      "tool_execution_end",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n"));
    writeFileSync(
      join(slowDir, "handler.mjs"),
      `export async function handle() { await new Promise((r) => setTimeout(r, 5000)); }`,
    );
    reg.register(parseHookFile(join(slowDir, "hook.md")));

    const logs: string[] = [];
    const bridge = createHookBridge(agent, reg, { handlerTimeoutMs: 50, log: (m) => logs.push(m) });

    agent.emit({ type: "tool_execution_end", toolName: "X", result: "", isError: false });
    await new Promise((r) => setTimeout(r, 150));

    assert.ok(logs.some((l) => l.includes("slow") && l.includes("超时")), `logs: ${logs.join("|")}`);
    bridge.unsubscribe();
  });

  test("bridge unsubscribe → 不再派发", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();
    reg.register(parseHookFile(join(liveHookDir, "hook.md")));

    const bridge = createHookBridge(agent, reg);
    bridge.unsubscribe();

    agent.emit({ type: "tool_execution_end", toolName: "Bash", result: "ok", isError: false });
    await new Promise((r) => setTimeout(r, 50));

    const calls = (globalThis as Record<string, unknown>).__hookCalls as unknown[] | undefined;
    assert.equal(calls, undefined);
  });

  test("bridge handler 加载失败（缺 handle 导出）→ 记录日志不冒泡", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();

    const badDir = join(tmpDir, "bad-handler");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, "hook.md"), [
      "# Hook: bad-handler",
      "## On",
      "tool_execution_end",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n"));
    writeFileSync(join(badDir, "handler.mjs"), "export const nope = 1;");
    reg.register(parseHookFile(join(badDir, "hook.md")));

    const logs: string[] = [];
    createHookBridge(agent, reg, { log: (m) => logs.push(m) });

    agent.emit({ type: "tool_execution_end", toolName: "X", result: "", isError: false });
    await new Promise((r) => setTimeout(r, 100));

    assert.ok(logs.some((l) => l.includes("handle")), `logs: ${logs.join("|")}`);
  });

  // =========================================================================
  // v3 扩展：ctx.sessionId / 多事件 On / compatible / registry name::event
  // =========================================================================

  console.log("  ── v3 扩展 ──");

  test("parseOnSection 解析多事件 On", () => {
    const content = [
      "# Hook: 多事件",
      "## On",
      "turn_start",
      "turn_end",
      "tool_execution_start",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n");
    const on = parseOnSection(content);
    assert.deepEqual(on.map((o) => o.event), ["turn_start", "turn_end", "tool_execution_start"]);
  });

  test("loadHooks 多事件 On 展开为多条 Hook 记录", () => {
    const multiDir = join(tmpDir, "multi-event");
    mkdirSync(multiDir, { recursive: true });
    writeFileSync(join(multiDir, "hook.md"), [
      "# Hook: 多事件记录",
      "> 创建日期: 2026-08-02 09:00",
      "> 场景: 测试",
      "## On",
      "turn_start",
      "turn_end",
      "## Observe",
      "记录。",
      "## SideEffect",
      "写日志。",
    ].join("\n"));
    writeFileSync(join(multiDir, "handler.mjs"), "export function handle() {}");
    const result = loadHooks(tmpDir);
    const multi = result.hooks.filter((h) => h.name === "多事件记录");
    assert.equal(multi.length, 2, `应展开 2 条: ${JSON.stringify(multi.map((m) => m.event))}`);
    assert.deepEqual(multi.map((m) => m.event).sort(), ["turn_end", "turn_start"]);
  });

  test("loadHooks 兼容事件 On → compatible，不进普通 hooks", () => {
    const compatDir = join(tmpDir, "compat-hook");
    mkdirSync(compatDir, { recursive: true });
    writeFileSync(join(compatDir, "hook.md"), [
      "# Hook: 双端兼容",
      "> 创建日期: 2026-08-02 09:00",
      "> 场景: 测试",
      "## On",
      "UserPromptSubmit",
      "Stop",
      "## Observe",
      "检查。",
      "## SideEffect",
      "提示。",
    ].join("\n"));
    writeFileSync(join(compatDir, "handler.mjs"), "export function handle() {}");
    const result = loadHooks(tmpDir);
    const compat = result.compatible.filter((h) => h.name === "双端兼容");
    assert.equal(compat.length, 2, `应展开 2 条兼容: ${JSON.stringify(compat.map((c) => c.event))}`);
    assert.ok(!result.hooks.some((h) => h.name === "双端兼容"), "兼容 hook 不进普通 hooks");
  });

  test("parseHookFile 未知事件（非 AgentEvent 非兼容）→ ERR_HOOK_UNKNOWN_EVENT", () => {
    const badCompat = join(tmpDir, "bad-compat");
    mkdirSync(badCompat, { recursive: true });
    writeFileSync(join(badCompat, "hook.md"), [
      "# Hook: 未知兼容",
      "## On",
      "BeforeAudit",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n"));
    try {
      parseHookFile(join(badCompat, "hook.md"));
      assert.fail("应抛出错误");
    } catch (err) {
      assert.equal((err as HookError).code, "ERR_HOOK_UNKNOWN_EVENT");
    }
  });

  test("registry 同名不同事件可共存（name::event）", () => {
    const reg = new HookRegistry();
    reg.register({ name: "trace", event: "turn_start", observe: "x", sideEffect: "y", sourcePath: "t", handlerPath: "t/h" });
    reg.register({ name: "trace", event: "turn_end", observe: "x", sideEffect: "y", sourcePath: "t", handlerPath: "t/h" });
    assert.equal(reg.size, 2);
    assert.equal(reg.findByEvent("turn_start").length, 1);
    assert.equal(reg.findByEvent("turn_end").length, 1);
  });

  test("bridge 注入 ctx.sessionId（hookEvent.ctx 与 handler ctx 一致）", async () => {
    const agent = createMockAgent();
    const reg = new HookRegistry();
    const sidDir = join(tmpDir, "sid-hook");
    mkdirSync(sidDir, { recursive: true });
    writeFileSync(join(sidDir, "hook.md"), [
      "# Hook: sid",
      "## On",
      "turn_start",
      "## Observe",
      "x",
      "## SideEffect",
      "y",
    ].join("\n"));
    writeFileSync(
      join(sidDir, "handler.mjs"),
      `export function handle(hookEvent, ctx) {
  globalThis.__sidCalls = globalThis.__sidCalls || [];
  globalThis.__sidCalls.push({ hookEventSid: hookEvent.ctx.sessionId, ctxSid: ctx.sessionId, hookName: ctx.hook.name });
}`,
    );
    reg.register(parseHookFile(join(sidDir, "hook.md")));
    createHookBridge(agent, reg, { sessionId: "session-abc" });
    agent.emit({ type: "turn_start" });
    await new Promise((r) => setTimeout(r, 100));
    const calls = (globalThis as Record<string, unknown>).__sidCalls as
      | { hookEventSid: string; ctxSid: string; hookName: string }[]
      | undefined;
    assert.ok(calls && calls.length === 1, `calls: ${JSON.stringify(calls)}`);
    assert.equal(calls[0].hookEventSid, "session-abc");
    assert.equal(calls[0].ctxSid, "session-abc");
    assert.equal(calls[0].hookName, "sid");
    delete (globalThis as Record<string, unknown>).__sidCalls;
  });

  // 清理临时文件（等待所有测试串行跑完）
  await chain;
  rmSync(tmpDir, { recursive: true, force: true });

  if (failed > 0) {
    console.log(`  ${passed} passed, ${failed} failed\n`);
  } else {
    console.log(`  ${passed} passed\n`);
  }
}
