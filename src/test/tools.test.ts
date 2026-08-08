// =============================================================================
// 测试：工具系统（ToolRegistry + 所有工具）
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ToolRegistry, toToolDyn } from "../tools/index.ts";
import { calculatorTool, searchTool, todoTool, readTool, bashTool, editTool, writeTool, grepTool, findTool, lsTool } from "../tools/index.ts";

let passed = 0;
let failed = 0;

const testCtx = { cwd: process.cwd() };

async function run() {
  // ========== ToolRegistry ==========
  console.log("\n=== ToolRegistry ===\n");

  doTest("注册 10 个工具", () => {
    const r = new ToolRegistry();
    r.register(toToolDyn(calculatorTool));
    r.register(toToolDyn(searchTool));
    r.register(toToolDyn(todoTool));
    r.register(toToolDyn(readTool));
    r.register(toToolDyn(bashTool));
    r.register(toToolDyn(editTool));
    r.register(toToolDyn(writeTool));
    r.register(toToolDyn(grepTool));
    r.register(toToolDyn(findTool));
    r.register(toToolDyn(lsTool));
    assert.equal(r.list().length, 10);
  });

  doTest("按名称获取工具", () => {
    const r = new ToolRegistry();
    r.register(toToolDyn(calculatorTool));
    const t = r.get("calculator");
    assert.ok(t);
    assert.equal(t!.name, "calculator");
  });

  doTest("获取不存在的工具返回 undefined", () => {
    const r = new ToolRegistry();
    assert.equal(r.get("nonexistent"), undefined);
  });

  doTest("getOpenAITools 返回正确的格式", () => {
    const r = new ToolRegistry();
    r.register(toToolDyn(calculatorTool));
    const tools = r.getOpenAITools();
    assert.equal(tools.length, 1);
    assert.equal(tools[0].type, "function");
    assert.equal(tools[0].function.name, "calculator");
  });

  doTest("getToolDescriptions 包含工具名", () => {
    const r = new ToolRegistry();
    r.register(toToolDyn(calculatorTool));
    const desc = r.getToolDescriptions();
    assert.ok(desc.includes("calculator"));
  });

  // ========== ToolRegistry.execute() coerceResult ==========
  console.log("\n=== ToolRegistry.execute ===\n");

  await doAsyncTest("执行不存在的工具返回错误对象", async () => {
    const r = new ToolRegistry();
    const result = await r.execute("nonexistent", {});
    assert.ok(result.data.includes("未知工具"));
    assert.equal(result.isError, true);
  });

  // ========== Calculator ==========
  console.log("\n=== Calculator ===\n");

  await doAsyncTest("加法", async () => {
    const r = await calculatorTool.execute({ expression: "1 + 2" });
    assert.equal(r.data, "3");
    assert.equal(r.isError, false);
  });

  await doAsyncTest("乘除优先级", async () => {
    const r = await calculatorTool.execute({ expression: "2 + 3 * 4" });
    assert.equal(r.data, "14");
  });

  await doAsyncTest("括号", async () => {
    const r = await calculatorTool.execute({ expression: "(2 + 3) * 4" });
    assert.equal(r.data, "20");
  });

  await doAsyncTest("幂运算", async () => {
    const r = await calculatorTool.execute({ expression: "2 ^ 3" });
    assert.equal(r.data, "8");
  });

  await doAsyncTest("空表达式返回错误", async () => {
    const r = await calculatorTool.execute({ expression: "   " });
    assert.ok(r.data.includes("表达式不能为空"));
    assert.equal(r.isError, true);
  });

  await doAsyncTest("非法表达式返回错误", async () => {
    const r = await calculatorTool.execute({ expression: "exec('rm')" });
    assert.ok(r.data.includes("非法表达式"));
    assert.equal(r.isError, true);
  });

  await doAsyncTest("除以零", async () => {
    const r = await calculatorTool.execute({ expression: "1/0" });
    assert.ok(r.data === "Infinity" || r.data.includes("Infinity"));
  });

  // ========== Search ==========
  console.log("\n=== Search ===\n");

  await doAsyncTest("search 工具存在且名称正确", async () => {
    assert.equal(searchTool.name, "search");
    assert.ok(searchTool.description.length > 0);
  });

  await doAsyncTest("search 参数格式正确", async () => {
    assert.ok(searchTool.parameters.properties.query);
    assert.equal(searchTool.parameters.properties.query.type, "string");
  });

  // ========== Todo ==========
  console.log("\n=== Todo ===\n");

  await doAsyncTest("添加待办", async () => {
    await todoTool.execute({ action: "clear" });
    const r = await todoTool.execute({ action: "add", item: "测试事项" });
    assert.ok(r.data.includes("已添加"));
    assert.equal(r.isError, false);
  });

  await doAsyncTest("列出待办", async () => {
    const r = await todoTool.execute({ action: "list" });
    assert.ok(r.data.includes("测试事项"));
  });

  await doAsyncTest("完成待办", async () => {
    const r = await todoTool.execute({ action: "done", index: 1 }, testCtx);
    assert.ok(r.data.includes("已完成"));
    const list = await todoTool.execute({ action: "list" });
    assert.ok(list.data.includes("暂无待办"));
  });

  await doAsyncTest("清空待办", async () => {
    await todoTool.execute({ action: "add", item: "临时" });
    await todoTool.execute({ action: "clear" });
    const r = await todoTool.execute({ action: "list" });
    assert.ok(r.data.includes("暂无待办"));
  });

  await doAsyncTest("未知操作返回提示", async () => {
    const r = await todoTool.execute({ action: "invalid" });
    assert.ok(r.data.includes("未知操作"));
    assert.equal(r.isError, true);
  });

  await doAsyncTest("add 时 item 为空返回错误", async () => {
    const r = await todoTool.execute({ action: "add" });
    assert.ok(r.data.includes("错误"));
    assert.equal(r.isError, true);
  });

  // ========== Read ==========
  console.log("\n=== Read ===\n");

  await doAsyncTest("读取不存在的文件返回错误", async () => {
    const r = await readTool.execute({ path: "/tmp/nonexistent_file_xyz.txt" }, testCtx);
    assert.ok(r.data.includes("读取失败"));
    assert.equal(r.isError, true);
  });

  // ========== Write ==========
  console.log("\n=== Write ===\n");

  const tmpDir = mkdtempSync(join(tmpdir(), "mypi-test-"));
  const testFilePath = join(tmpDir, "subdir", "test.txt");

  await doAsyncTest("写入文件（自动创建目录）", async () => {
    const r = await writeTool.execute({ path: testFilePath, content: "hello\nworld" }, testCtx);
    assert.ok(r.data.includes("已写入"));
    assert.ok(r.data.includes("2 行"));
    assert.equal(r.isError, false);
    assert.ok(existsSync(testFilePath));
  });

  // ========== Edit ==========
  console.log("\n=== Edit ===\n");

  await doAsyncTest("编辑文件替换文本", async () => {
    const r = await editTool.execute({ path: testFilePath, oldText: "hello", newText: "hi" }, testCtx);
    assert.ok(r.data.includes("已更新"));
    assert.equal(r.isError, false);
    const { readFileSync } = await import("node:fs");
    const content = readFileSync(testFilePath, "utf-8");
    assert.ok(content.includes("hi"));
    assert.ok(!content.includes("hello"));
  });

  await doAsyncTest("编辑不存在的文本返回提示", async () => {
    const r = await editTool.execute({ path: testFilePath, oldText: "nonexistent", newText: "x" }, testCtx);
    assert.ok(r.data.includes("未找到匹配"));
    assert.equal(r.isError, true);
  });

  // ========== Read (existing file) ==========
  console.log("\n=== Read (续) ===\n");

  await doAsyncTest("读取已存在的文件", async () => {
    const r = await readTool.execute({ path: testFilePath }, testCtx);
    assert.ok(r.data.includes("hi"));
    assert.ok(r.data.includes("world"));
    assert.equal(r.isError, false);
  });

  // ========== Grep ==========
  console.log("\n=== Grep ===\n");

  await doAsyncTest("grep 搜索文件内容", async () => {
    const r = await grepTool.execute({ pattern: "hi", path: testFilePath }, testCtx);
    assert.ok(r.data.includes("hi"));
    assert.equal(r.isError, false);
  });

  await doAsyncTest("grep 无匹配返回提示", async () => {
    const r = await grepTool.execute({ pattern: "zzznotexist123", path: testFilePath }, testCtx);
    assert.ok(r.data.includes("未找到匹配"));
    assert.equal(r.isError, false);
  });

  // ========== Find ==========
  console.log("\n=== Find ===\n");

  await doAsyncTest("find 查找文件", async () => {
    const r = await findTool.execute({ pattern: "test.txt", path: tmpDir }, testCtx);
    assert.ok(r.data.includes("test.txt"));
    assert.equal(r.isError, false);
  });

  await doAsyncTest("find 无匹配返回提示", async () => {
    const r = await findTool.execute({ pattern: "zzznotexist123.xyz", path: tmpDir }, testCtx);
    assert.ok(r.data.includes("未找到匹配"));
    assert.equal(r.isError, false);
  });

  // ========== Ls ==========
  console.log("\n=== Ls ===\n");

  await doAsyncTest("ls 列出目录内容", async () => {
    const r = await lsTool.execute({ path: tmpDir }, testCtx);
    assert.ok(r.data.includes("subdir/") || r.data.includes("test.txt"));
    assert.equal(r.isError, false);
  });

  await doAsyncTest("ls 不存在的目录返回错误", async () => {
    const r = await lsTool.execute({ path: "/tmp/nonexistent_dir_xyz_12345" }, testCtx);
    assert.ok(r.data.includes("无法读取"));
    assert.equal(r.isError, true);
  });

  // ========== Bash ==========
  console.log("\n=== Bash ===\n");

  await doAsyncTest("bash 执行简单命令", async () => {
    const r = await bashTool.execute({ command: 'echo "hello from mypi"' });
    assert.ok(r.data.includes("hello from mypi"));
    assert.equal(r.isError, false);
  });

  await doAsyncTest("bash 执行失败命令返回错误信息", async () => {
    const r = await bashTool.execute({ command: "exit 42", timeout: 5 });
    assert.ok(r.data.includes("42") || r.data.includes("退出码") || r.data.includes("exit"));
    assert.equal(r.isError, true);
  });

  // ========== 清理 ==========
  await rm(tmpDir, { recursive: true, force: true });

  console.log(`\nTools: ${passed} 通过, ${failed} 失败\n`);
  return { passed, failed };
}

function doTest(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}: ${(e as Error).message}`);
  }
}

async function doAsyncTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}: ${(e as Error).message}`);
  }
}

export { run };
