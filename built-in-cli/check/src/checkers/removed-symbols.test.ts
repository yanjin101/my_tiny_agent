// =============================================================================
// 测试：removed-symbols（已删除符号保持删除，对齐 eve Rule 31）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { removedSymbolsChecker, findRemovedSymbols, collectScanFiles } from "./removed-symbols.ts";
import { loadConfig, type CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 removed-symbols");

  // =========================================================================
  // 纯函数
  // =========================================================================

  console.log("  ── findRemovedSymbols ──");

  test("命中已删符号（含行号）", () => {
    const hits = findRemovedSymbols(
      "import { SessionStore } from './x';\nconst a = 1;\nconst b = new SessionStore();\n",
      [{ pattern: /\bSessionStore\b/, replacement: "用 fork 深拷贝" }],
    );
    assert.equal(hits.length, 2, "两行各命中一次");
    assert.equal(hits[0].line, 1);
    assert.equal(hits[1].line, 3);
    assert.equal(hits[0].replacement, "用 fork 深拷贝");
  });

  test("无命中 → 空数组", () => {
    const hits = findRemovedSymbols("const a = 1;\n", [{ pattern: /\bSessionStore\b/, replacement: "x" }]);
    assert.deepEqual(hits, []);
  });

  test("正则边界（\b 防止部分匹配）", () => {
    const hits = findRemovedSymbols("const SessionStorage = 1;\n", [
      { pattern: /\bSessionStore\b/, replacement: "x" },
    ]);
    assert.deepEqual(hits, [], "SessionStorage 不应命中 SessionStore");
  });

  console.log("  ── collectScanFiles ──");

  test("递归收集 + 跳过豁免目录（project_develop_docs）+ 跳过测试文件", () => {
    const dir = mkdtempSync(join(tmpdir(), "rs-files-"));
    try {
      mkdirSync(join(dir, "src", "a"), { recursive: true });
      mkdirSync(join(dir, "project_develop_docs"), { recursive: true });
      writeFileSync(join(dir, "src", "a", "x.ts"), "");
      writeFileSync(join(dir, "src", "a", "y.md"), "");
      writeFileSync(join(dir, "src", "a", "z.test.ts"), ""); // 应跳过
      writeFileSync(join(dir, "project_develop_docs", "doc.md"), ""); // 应跳过
      const files: string[] = [];
      collectScanFiles(dir, "src", files);
      // relDir 前缀（src/）+ Windows 反斜杠 → 归一化比较
      const normalized = files.map((f) => f.replace(/\\/g, "/")).sort();
      assert.deepEqual(normalized, ["src/a/x.ts", "src/a/y.md"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["removedSymbols"]>): CheckConfig {
    const cfg = loadConfig();
    // 显式启用：引擎默认可移植（enabled: false），测试构造的是"启用该检查项"的配置
    cfg.checks.removedSymbols = { ...cfg.checks.removedSymbols, enabled: true, ...overrides };
    return cfg;
  }

  test("源码含已删符号 → REMOVED_SYMBOL_REVIVED", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rs-hit-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "a.ts"), "const s = new SessionStore();\n");
      const result = await removedSymbolsChecker.check(dir, makeConfig({
        roots: ["src"],
        items: [{ pattern: "\\bSessionStore\\b", replacement: "fork 替代" }],
      }));
      assert.equal(result.passed, false);
      const d = result.diagnostics.find((x) => x.code === "REMOVED_SYMBOL_REVIVED");
      assert.ok(d, "应有 REMOVED_SYMBOL_REVIVED");
      assert.ok(d!.message.includes("SessionStore"));
      assert.ok(d!.message.includes("fork 替代"), "消息应含替代说明");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("源码无残留 → 通过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rs-clean-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "a.ts"), "const x = 1;\n");
      const result = await removedSymbolsChecker.check(dir, makeConfig({
        roots: ["src"],
        items: [{ pattern: "\\bSessionStore\\b", replacement: "x" }],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("历史文档（project_develop_docs）豁免 → 通过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rs-doc-"));
    try {
      mkdirSync(join(dir, "project_develop_docs", "designs"), { recursive: true });
      writeFileSync(join(dir, "project_develop_docs", "designs", "x.md"), "曾实现 SessionStore，已废弃\n");
      const result = await removedSymbolsChecker.check(dir, makeConfig({
        roots: ["src"],
        items: [{ pattern: "\\bSessionStore\\b", replacement: "x" }],
      }));
      assert.equal(result.passed, true, "project_develop_docs 不在 roots，应跳过");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("items 为空 → 通过（无声明即无检查）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rs-empty-"));
    try {
      const result = await removedSymbolsChecker.check(dir, makeConfig({
        roots: ["src"],
        items: [],
      }));
      assert.equal(result.passed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(
    tests.map((t) =>
      Promise.resolve().then(t.fn).then(
        () => passed++,
        (e) => {
          console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
          failed++;
        },
      ),
    ),
  );

  console.log(`  removed-symbols: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`removed-symbols: ${failed} failed`);
}
