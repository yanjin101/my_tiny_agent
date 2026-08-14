// =============================================================================
// 测试：brain-save-mcp（cu_save_* 复盘写点工具面——独立 stdio MCP，plan 40）
// 方式：协议层 stdio PairIO（对齐 brain-link.test.ts 模式）+ 生产入口
//   startBrainSaveMcpServer 解析 SUT（Resolve SUT——不 new 内部类；对齐
//   brain-link.test.ts:62 用 startBrainLinkServer 的既有模式；依赖注入点 =
//   goalMemoryRoot 注入临时目录，对应生产 GOAL_MEMORY_ROOT env）。
// 覆盖（plan 验收标准）：
//   1 tools/list 只暴露 3 个 cu_save_*（白名单）
//   2 cu_save_workflow 写死路径落盘 + 覆盖写（v 自动递增，旧版本保留）
//   3 cu_save_pitfall 追加写（两次调用内容累积）
//   4 cu_save_audit 覆盖写 + 日期命名
//   5 goalKey 逃逸拒绝（.. / 绝对路径 / 路径分隔符——resolve 校验）
//   6 未知命令 isError（工具面白名单）+ content 必填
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
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), prefix));
    return dir;
  }

  /** 工具调用 + 断言工具错误（result.isError）消息含关键词；返回响应 */
  async function callToolExpectError(io: PairIO, id: number, name: string, args: Record<string, unknown>, keyword: string) {
    io.send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    const resp = await io.waitResponse((l) => l.includes(`"id":${id}`));
    const parsed = JSON.parse(resp);
    assert.equal(parsed.result.isError, true, `应 isError（${name}）: ${JSON.stringify(parsed.result)}`);
    assert.ok(String(parsed.result.content[0].text).includes(keyword), `错误消息应含 "${keyword}"（实际: ${parsed.result.content[0].text}）`);
    return parsed;
  }

  test("tools/list 只暴露 4 个（cu_save_* 写 3 + cu_recall 读 1——白名单，无其他工具）", async () => {
    const io = new PairIO();
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output });
    await handshake(io, 1);
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"id":2'));
    const parsed = JSON.parse(resp);
    const names = (parsed.result.tools as Array<{ name: string }>).map((t) => t.name);
    assert.deepEqual(names, ["cu_save_workflow", "cu_save_pitfall", "cu_save_audit", "cu_recall"]);
    server.close();
  });

  test("cu_save_workflow 写死路径落盘 + v 自动递增（覆盖写，旧版本保留）", async () => {
    const io = new PairIO();
    const { join, resolve } = await import("node:path");
    const { readFileSync, existsSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-workflow-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    // 第一次调用 → workflow-1.md
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_save_workflow", arguments: { content: "# v1", goalKey: "e2e-test" } } });
    const r1 = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    const result1 = JSON.parse(r1.result.content[0].text);
    assert.equal(result1.ok, true);
    assert.equal(result1.path, resolve(root, "e2e-test", "workflow-1.md"), "写死路径 = {root}/{goalKey}/workflow-1.md");
    assert.equal(readFileSync(resolve(root, "e2e-test", "workflow-1.md"), "utf-8"), "# v1");

    // 第二次调用 → workflow-2.md（v 递增），workflow-1.md 保留
    io.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "cu_save_workflow", arguments: { content: "# v2", goalKey: "e2e-test" } } });
    const r2 = JSON.parse(await io.waitResponse((l) => l.includes('"id":3')));
    const result2 = JSON.parse(r2.result.content[0].text);
    assert.equal(result2.path, resolve(root, "e2e-test", "workflow-2.md"));
    assert.equal(readFileSync(resolve(root, "e2e-test", "workflow-2.md"), "utf-8"), "# v2");
    assert.equal(readFileSync(resolve(root, "e2e-test", "workflow-1.md"), "utf-8"), "# v1", "旧版本不被覆盖");
    assert.equal(existsSync(resolve(root, "e2e-test", "workflow-0.md")), false, "v 从 1 开始");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_save_pitfall 追加写（两次调用内容累积）", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { readFileSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-pitfall-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_save_pitfall", arguments: { content: "坑 1：xxx\n", goalKey: "e2e-test" } } });
    const r1 = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    assert.equal(JSON.parse(r1.result.content[0].text).path, resolve(root, "e2e-test", "pitfalls.md"));
    io.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "cu_save_pitfall", arguments: { content: "坑 2：yyy\n", goalKey: "e2e-test" } } });
    await io.waitResponse((l) => l.includes('"id":3'));
    assert.equal(readFileSync(resolve(root, "e2e-test", "pitfalls.md"), "utf-8"), "坑 1：xxx\n坑 2：yyy\n", "两次调用内容累积追加");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 60：cu_recall（决策前按需召回——读自己记忆，补读写闭环）
  // -------------------------------------------------------------------------

  test("cu_recall 指定 goalKey + keywords 子串筛选（读 pitfalls + workflow）", async () => {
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

    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_recall", arguments: { goalKey: "e2e-x", keywords: ["输入法"] } } });
    const resp = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    const result = JSON.parse(resp.result.content[0].text);
    assert.equal(result.ok, true);
    assert.equal(result.count, 2, "命中 2 条（pitfalls 坑 98 + workflow-1 含'输入法'）");
    assert.ok(result.hits.some((h: { source: string }) => h.source === "pitfalls"), "含 pitfalls 命中");
    assert.ok(result.hits.some((h: { source: string }) => h.source === "workflow"), "含 workflow 命中");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_recall 无 keywords 返回全部（指定 goalKey）", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { writeFileSync, mkdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-all-");
    const dir = resolve(root, "e2e-x");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "pitfalls.md"), "坑 98：输入法切换\n坑 99：鼠标遮挡\n", "utf-8");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_recall", arguments: { goalKey: "e2e-x" } } });
    const resp = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    const result = JSON.parse(resp.result.content[0].text);
    assert.equal(result.count, 1, "无 keywords 返回全部（pitfalls 一条完整内容）");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_recall 不指定 goalKey 跨 goal 读 pitfalls", async () => {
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

    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_recall", arguments: { keywords: ["坑"] } } });
    const resp = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    const result = JSON.parse(resp.result.content[0].text);
    assert.equal(result.count, 2, "跨 goal 读全部 pitfalls（e2e-a + e2e-b）");
    assert.ok(result.hits.some((h: { goalKey: string }) => h.goalKey === "e2e-a"), "含 e2e-a");
    assert.ok(result.hits.some((h: { goalKey: string }) => h.goalKey === "e2e-b"), "含 e2e-b");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_recall 路径穿越拒绝（非法 goalKey——含 .. / 路径分隔符）", async () => {
    const io = new PairIO();
    const { rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-escape-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_recall", arguments: { goalKey: "../evil" } } });
    const resp = JSON.parse(await io.waitResponse((l) => l.includes('"isError":true')));
    assert.ok(String(resp.result.content[0].text).includes("goalKey 仅路由 key"), "非法 goalKey 拒绝（assertGoalKey 拦截 .. 逃逸）");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_recall 无记忆/目录不存在 → {ok:true, hits:[], count:0}", async () => {
    const io = new PairIO();
    const { rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-recall-empty-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_recall", arguments: { goalKey: "e2e-none", keywords: ["x"] } } });
    const resp = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    const result = JSON.parse(resp.result.content[0].text);
    assert.equal(result.ok, true, "记忆缺失不报错");
    assert.equal(result.count, 0, "空命中");
    assert.deepEqual(result.hits, [], "空 hits");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("cu_save_audit 覆盖写 + 日期命名", async () => {
    const io = new PairIO();
    const { resolve } = await import("node:path");
    const { readFileSync, readdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-audit-");
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    const expected = resolve(root, "audits", `postmortem-${formatAuditDate(new Date())}-e2e-test.md`);
    // 第一次 → 落盘 postmortem-{日期}-{goalKey}.md
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "cu_save_audit", arguments: { content: "复盘 v1", goalKey: "e2e-test" } } });
    const r1 = JSON.parse(await io.waitResponse((l) => l.includes('"id":2')));
    assert.equal(JSON.parse(r1.result.content[0].text).path, expected, "写死路径 = {root}/audits/postmortem-{日期}-{goalKey}.md");
    assert.equal(readFileSync(expected, "utf-8"), "复盘 v1");
    // 第二次 → 覆盖写（同文件，内容替换）
    io.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "cu_save_audit", arguments: { content: "复盘 v2（覆盖）", goalKey: "e2e-test" } } });
    await io.waitResponse((l) => l.includes('"id":3'));
    assert.equal(readFileSync(expected, "utf-8"), "复盘 v2（覆盖）", "postmortem 单文件覆盖写");
    const auditFiles = readdirSync(resolve(root, "audits"));
    assert.equal(auditFiles.length, 1, "无多余文件");
    assert.ok(auditFiles[0].startsWith("postmortem-"), "命名以 postmortem- 开头");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("goalKey 逃逸拒绝（.. / 绝对路径 / 路径分隔符——resolve 校验）", async () => {
    const io = new PairIO();
    const { join, resolve } = await import("node:path");
    const { existsSync, readdirSync, rmSync } = await import("node:fs");
    const root = await makeTempRoot("brain-save-escape-");
    // 逃逸目标（goalMemoryRoot 外）——resolve 校验拒绝
    const outside = join(root, "..", `escape-${Date.now().toString(36)}.md`);
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);

    let id = 2;
    for (const bad of ["..", "../escape", "a/b", "a\\b", "C:\\abs", "/abs", "."]) {
      io.send({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "cu_save_workflow", arguments: { content: "x", goalKey: bad } } });
      await callToolExpectError(io, id, "cu_save_workflow", { content: "x", goalKey: bad }, "goalKey");
      id++;
    }
    assert.equal(existsSync(outside), false, "逃逸文件不应被写");
    assert.deepEqual(readdirSync(root), [], "goalMemoryRoot 内不应有任何落盘");

    rmSync(root, { recursive: true, force: true });
    server.close();
  });

  test("未知命令 isError（工具面白名单）", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "brain-save-unknown-"));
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

  test("content 必填（缺参数 → isError）", async () => {
    const io = new PairIO();
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "brain-save-content-"));
    const server = startBrainSaveMcpServer({ input: io.input, output: io.output, goalMemoryRoot: root });
    await handshake(io, 1);
    await callToolExpectError(io, 2, "cu_save_workflow", { goalKey: "e2e-test" }, "content");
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
