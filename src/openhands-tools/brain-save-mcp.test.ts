// =============================================================================
// 测试：brain-save-mcp（cu_memory 记忆读写工具面——独立 stdio MCP，plan 40 职责域 + plan 66 收敛）
// 方式：协议层 stdio PairIO（对齐 brain-link.test.ts 模式）+ 生产入口
//   startBrainSaveMcpServer 解析 SUT（Resolve SUT——不 new 内部类；依赖注入点 =
//   goalMemoryRoot 注入临时目录，对应生产 GOAL_MEMORY_ROOT env）。
// 覆盖（plan 66 验收标准）：
//   1 tools/list 只暴露 1 个 cu_memory（4 command：recall/save_workflow/save_pitfall/save_audit——
//     旧 4 工具 cu_save_workflow/pitfall/audit + cu_recall 并入，决策 2）
//   2 cu_memory save_workflow 写死路径落盘 + 覆盖写（v 自动递增，旧版本保留）——纯文本 `save_workflow ok {path}`
//   3 cu_memory save_pitfall 追加写（两次调用内容累积）——纯文本 `save_pitfall ok {path}`
//   4 cu_memory save_audit 覆盖写 + 日期命名——纯文本 `save_audit ok {path}`
//   5 cu_memory recall 子串筛选 + 命中条目纯文本（goalKey 指定 / 无 keywords 全量 / 跨 goal / 无记忆空命中）
//   6 goalKey 逃逸拒绝（.. / 绝对路径 / 路径分隔符——resolve 校验）→ `[error: ...]` 文本（数据非 isError，决策 1）
//   7 未知 command → `[error: ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL]`（数据非 isError）；未知工具名 → isError（协议层）
//   8 content 必填 → `[error: ERR_OPENHANDS_TOOLS_SAVE_CONTENT]`（数据非 isError）
// 真实壳集成不在单测覆盖——由 e2e 阶段验证。
// =============================================================================

import { strict as assert } from "node:assert";
import { Readable, Writable } from "node:stream";

import { formatAuditDate, startBrainSaveMcpServer } from "./brain-save-mcp.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 brain-save-mcp");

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

  /** MCP 握手（initialize → initialized 通知）——标准协议流程，测真实分发路径 */
  async function handshake(io: PairIO, id: number): Promise<void> {
    io.send({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
    await io.waitResponse((l) => l.includes(`"id":${id}`));
    io.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  /** 建临时 goalMemoryRoot（测试注入点） */
  async function makeTempRoot(prefix: string): Promise<string> {
    const { mkdtempSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    return mkdtempSync(join(tmpdir(), prefix));
  }

  /** cu_memory 工具调用（返回 result.content[0].text——plan 66 纯文本直出） */
  async function callMemory(io: PairIO, id: number, args: Record<string, unknown>): Promise<string> {
    io.send({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "cu_memory", arguments: args } });
    const resp = JSON.parse(await io.waitResponse((l) => l.includes(`"id":${id}`)));
    return String(resp.result.content[0].text);
  }

  /** 断言工具错误 = 行尾 `[error: ...]` 文本（决策 1：数据非 isError——不置协议错误位）含关键词 */
  async function callMemoryExpectErrorText(io: PairIO, id: number, args: Record<string, unknown>, keyword: string): Promise<string> {
    const text = await callMemory(io, id, args);
    assert.ok(text.startsWith("[error: "), `应 [error: ...] 文本（实际: ${text}）`);
    assert.ok(text.includes(keyword), `错误文本应含 "${keyword}"（实际: ${text}）`);
    return text;
  }

  test("tools/list 只暴露 1 个（cu_memory——4 command 并入；旧 cu_save_* 3 + cu_recall 消失，一次性替换）", async () => {
    const io = new PairIO();
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output });
    await handshake(io, 1);
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"id":2'));
    const parsed = JSON.parse(resp);
    const names = (parsed.result.tools as Array<{ name: string }>).map((t) => t.name);
    assert.deepEqual(names, ["cu_memory"], `工具面恰 1 个（实际 ${names.join(", ")}）`);
    server.close();
  });

  test("cu_memory save_workflow 写死路径落盘 + v 自动递增（覆盖写，旧版本保留）——纯文本返回", async () => {
    const io = new PairIO();
    const { join, resolve } = await import("node:path");
    const { readFileSync, existsSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-workflow-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    // 第一次调用 → workflow-1.md
    const r1 = await callMemory(io, 2, { command: "save_workflow", content: "# v1", goalKey: "e2e-test" });
    assert.ok(r1.startsWith("save_workflow ok "), `写成功纯文本（${r1}）`);
    assert.ok(r1.includes(resolve(root, "e2e-test", "workflow-1.md")), "写死路径 = {root}/{goalKey}/workflow-1.md");
    assert.equal(readFileSync(resolve(root, "e2e-test", "workflow-1.md"), "utf-8"), "# v1");

    // 第二次调用 → workflow-2.md（v 递增），workflow-1.md 保留
    const r2 = await callMemory(io, 3, { command: "save_workflow", content: "# v2", goalKey: "e2e-test" });
    assert.ok(r2.includes(resolve(root, "e2e-test", "workflow-2.md")), "第二次 v 递增到 workflow-2.md");
    assert.equal(readFileSync(resolve(root, "e2e-test", "workflow-2.md"), "utf-8"), "# v2");
    assert.equal(readFileSync(resolve(root, "e2e-test", "workflow-1.md"), "utf-8"), "# v1", "旧版本不被覆盖");
    assert.equal(existsSync(resolve(root, "e2e-test", "workflow-0.md")), false, "v 从 1 开始");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory save_pitfall 追加写（两次调用内容累积）——纯文本返回", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { readFileSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-pitfall-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const r1 = await callMemory(io, 2, { command: "save_pitfall", content: "坑 1：xxx\n", goalKey: "e2e-test" });
    assert.ok(r1.startsWith("save_pitfall ok "), `写成功纯文本（${r1}）`);
    assert.ok(r1.includes(resolve(root, "e2e-test", "pitfalls.md")), "写死路径 = {root}/{goalKey}/pitfalls.md");
    await callMemory(io, 3, { command: "save_pitfall", content: "坑 2：yyy\n", goalKey: "e2e-test" });
    assert.equal(readFileSync(resolve(root, "e2e-test", "pitfalls.md"), "utf-8"), "坑 1：xxx\n坑 2：yyy\n", "两次调用内容累积追加");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 60：recall（决策前按需召回——读自己记忆，补读写闭环；plan 66 并入 cu_memory command）
  // -------------------------------------------------------------------------

  test("cu_memory recall 指定 goalKey + keywords 子串筛选（读 pitfalls + workflow）——命中条目纯文本", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { writeFileSync, mkdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-");
    // 预置记忆：pitfalls（坑 98/99）+ workflow-v1
    const dir = resolve(root, "e2e-x");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "pitfalls.md"), "坑 98：输入法切换\n坑 99：鼠标遮挡\n", "utf-8");
    writeFileSync(resolve(dir, "workflow-1.md"), "搭屏流程：先查输入法\n", "utf-8");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const text = await callMemory(io, 2, { command: "recall", goalKey: "e2e-x", keywords: ["输入法"] });
    assert.ok(text.startsWith("recall ok（2 条命中）"), `召回纯文本（${text}）`);
    assert.ok(text.includes("[pitfalls:e2e-x]"), "含 pitfalls 命中来源标记");
    assert.ok(text.includes("[workflow:e2e-x]"), "含 workflow 命中来源标记");
    assert.ok(text.includes("坑 98：输入法切换"), "含命中内容（pitfalls）");
    assert.ok(text.includes("搭屏流程：先查输入法"), "含命中内容（workflow）");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory recall 无 keywords 返回全部（指定 goalKey）", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { writeFileSync, mkdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-all-");
    const dir = resolve(root, "e2e-x");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "pitfalls.md"), "坑 98：输入法切换\n坑 99：鼠标遮挡\n", "utf-8");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const text = await callMemory(io, 2, { command: "recall", goalKey: "e2e-x" });
    assert.ok(text.startsWith("recall ok（1 条命中）"), "无 keywords 返回全部（pitfalls 一条完整内容）");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory recall 不指定 goalKey 跨 goal 读 pitfalls", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { writeFileSync, mkdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-cross-");
    mkdirSync(resolve(root, "e2e-a"), { recursive: true });
    mkdirSync(resolve(root, "e2e-b"), { recursive: true });
    writeFileSync(resolve(root, "e2e-a", "pitfalls.md"), "坑 98：输入法\n", "utf-8");
    writeFileSync(resolve(root, "e2e-b", "pitfalls.md"), "坑 99：鼠标\n", "utf-8");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const text = await callMemory(io, 2, { command: "recall", keywords: ["坑"] });
    assert.ok(text.startsWith("recall ok（2 条命中）"), "跨 goal 读全部 pitfalls（e2e-a + e2e-b）");
    assert.ok(text.includes("[pitfalls:e2e-a]"), "含 e2e-a 命中");
    assert.ok(text.includes("[pitfalls:e2e-b]"), "含 e2e-b 命中");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory recall 路径穿越拒绝（非法 goalKey——含 .. / 路径分隔符）→ [error: ...] 文本", async () => {
    const io = new PairIO();
    const { rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-escape-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const text = await callMemory(io, 2, { command: "recall", goalKey: "../evil" });
    assert.ok(text.includes("[error: "), "非法 goalKey → [error: ...] 文本（数据非 isError）");
    assert.ok(text.includes("goalKey 仅路由 key"), "非法 goalKey 拒绝（assertGoalKey 拦截 .. 逃逸）");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory recall 无记忆/目录不存在 → recall ok（无命中）", async () => {
    const io = new PairIO();
    const { rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-empty-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const text = await callMemory(io, 2, { command: "recall", goalKey: "e2e-none", keywords: ["x"] });
    assert.equal(text, "recall ok（无命中）", "记忆缺失不报错（纯文本空命中）");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory save_audit 覆盖写 + 日期命名——纯文本返回", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { readFileSync, readdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-audit-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const expected = resolve(root, "audits", `postmortem-${formatAuditDate(new Date())}-e2e-test.md`);
    // 第一次 → 落盘 postmortem-{日期}-{goalKey}.md
    const r1 = await callMemory(io, 2, { command: "save_audit", content: "复盘 v1", goalKey: "e2e-test" });
    assert.ok(r1.startsWith("save_audit ok "), `写成功纯文本（${r1}）`);
    assert.ok(r1.includes(expected), "写死路径 = {root}/audits/postmortem-{日期}-{goalKey}.md");
    assert.equal(readFileSync(expected, "utf-8"), "复盘 v1");
    // 第二次 → 覆盖写（同文件，内容替换）
    await callMemory(io, 3, { command: "save_audit", content: "复盘 v2（覆盖）", goalKey: "e2e-test" });
    assert.equal(readFileSync(expected, "utf-8"), "复盘 v2（覆盖）", "postmortem 单文件覆盖写");
    const auditFiles = readdirSync(resolve(root, "audits"));
    assert.equal(auditFiles.length, 1, "无多余文件");
    assert.ok(auditFiles[0].startsWith("postmortem-"), "命名以 postmortem- 开头");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("goalKey 逃逸拒绝（.. / 绝对路径 / 路径分隔符——resolve 校验）→ [error: ...] 文本", async () => {
    const io = new PairIO();
    const { join } = await import("node:path");
    const { existsSync, readdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-escape-");
    // 逃逸目标（goalMemoryRoot 外）——resolve 校验拒绝
    const outside = join(root, "..", `escape-${Date.now().toString(36)}.md`);
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    let id = 2;
    for (const bad of ["..", "../escape", "a/b", "a\\b", "C:\\abs", "/abs", "."]) {
      await callMemoryExpectErrorText(io, id, { command: "save_workflow", content: "x", goalKey: bad }, "goalKey");
      id++;
    }
    assert.equal(existsSync(outside), false, "逃逸文件不应被写");
    assert.deepEqual(readdirSync(root), [], "goalMemoryRoot 内不应有任何落盘");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_memory 未知 command → [error: ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL]（数据非 isError——zod any 不拦 enum，业务层拒绝）", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "brain-save-unknown-"));
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);
    const text = await callMemory(io, 2, { command: "bogus", content: "x", goalKey: "e2e-test" });
    assert.ok(text.startsWith("[error: "), `未知 command → [error: ...] 文本（数据非 isError）: ${text}`);
    assert.ok(text.includes("ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL"), "未知 command 拒绝（错误码）");
    assert.ok(text.includes("recall/save_workflow/save_pitfall/save_audit"), "注明合法命令枚举");
    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("未知工具名（cu_save_nonexistent）→ isError（SDK 协议层未注册工具拒绝）", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "brain-save-unknown-tool-"));
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_save_nonexistent", arguments: { content: "x", goalKey: "e2e-test" } } });
    const resp = await io.waitResponse((l) => l.includes('"id":2'));
    const parsed = JSON.parse(resp);
    // SDK 对未注册工具返回 isError result（消息含 not found——工具面白名单拒绝）
    assert.equal(parsed.result.isError, true, `未知工具应 isError: ${JSON.stringify(parsed)}`);
    assert.ok(String(parsed.result.content[0].text).includes("not found"), `错误消息应含 not found（实际: ${parsed.result.content[0].text}）`);
    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("content 必填（缺参数 → [error: ERR_OPENHANDS_TOOLS_SAVE_CONTENT]）", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "brain-save-content-"));
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);
    const text = await callMemoryExpectErrorText(io, 2, { command: "save_workflow", goalKey: "e2e-test" }, "content");
    assert.ok(text.includes("ERR_OPENHANDS_TOOLS_SAVE_CONTENT"), "content 必填（错误码）");
    rmSync(root, { recursive: true, force: true });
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
  if (failed > 0) throw new Error(`brain-save-mcp 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
