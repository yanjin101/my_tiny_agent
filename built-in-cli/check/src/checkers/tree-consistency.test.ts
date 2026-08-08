// =============================================================================
// 测试：tree-consistency（树解析 + 存在性 + 必画清单 + 豁免）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { parseTreePaths, treeConsistencyChecker } from "./tree-consistency.ts";
import { loadConfig, type CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve().then(fn).then(
        () => passed++,
        (e) => {
          console.error(`  ❌ ${name}: ${(e as Error).message}`);
          failed++;
        },
      ),
    );
  };

  console.log("\n📦 tree-consistency");

  // =========================================================================
  // parseTreePaths 纯函数
  // =========================================================================

  console.log("  ── parseTreePaths ──");

  test("标准树：深度合并 + 路径拼接", () => {
    const md = "```\n" +
      "proj/\n" +
      "├── bin/\n" +
      "│   ├── cli.js\n" +
      "│   └── raw-loader.mjs\n" +
      "├── src/\n" +
      "│   └── agent.ts\n" +
      "```\n";
    assert.deepEqual(parseTreePaths(md), [
      "bin",
      "bin/cli.js",
      "bin/raw-loader.mjs",
      "src",
      "src/agent.ts",
    ]);
  });

  test("注释剥离：← 与双空格", () => {
    const md = "```\n" +
      "proj/\n" +
      "├── src/                ← 核心代码\n" +
      "│   ├── agent.ts        Agent 主循环\n" +
      "│   └── types.ts        共享类型\n" +
      "```\n";
    assert.deepEqual(parseTreePaths(md), ["src", "src/agent.ts", "src/types.ts"]);
  });

  test("通配符占位豁免（含 {}）", () => {
    const md = "```\n" +
      "proj/\n" +
      "└── user_data/\n" +
      "    └── courses/{topic}/\n" +
      "```\n";
    assert.deepEqual(parseTreePaths(md), ["user_data"]);
  });

  test("文档占位条目跳过（( 开头）", () => {
    const md = "```\n" +
      "proj/\n" +
      "└── foo/ (docs)    说明\n" +
      "```\n";
    assert.deepEqual(parseTreePaths(md), []);
  });

  test("未闭合围栏：解析 0 条（不误报）", () => {
    const md = "```\nproj/\n├── bin/\n";
    assert.deepEqual(parseTreePaths(md), []);
  });

  test("多围栏块：独立栈", () => {
    const md = "```\n" +
      "proj/\n" +
      "└── a/\n" +
      "    └── a1.ts\n" +
      "```\n" +
      "```\n" +
      "proj/\n" +
      "└── b/\n" +
      "    └── b1.ts\n" +
      "```\n";
    assert.deepEqual(parseTreePaths(md), ["a", "a/a1.ts", "b", "b/b1.ts"]);
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["treeConsistency"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.treeConsistency = { ...cfg.checks.treeConsistency, ...overrides };
    return cfg;
  }

  test("正常树：无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-ok-"));
    try {
      mkdirSync(join(dir, "src", "tools"), { recursive: true });
      writeFileSync(join(dir, "src", "tools", "index.ts"), "");
      writeFileSync(join(dir, "AGENTS.md"), "```\nproj/\n├── src/\n│   └── tools/\n```\n");
      const result = await treeConsistencyChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        requiredPaths: ["src/tools"],
        ignorePaths: [],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("存在性违反：TREE_PATH_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-miss-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "AGENTS.md"), "```\nproj/\n├── src/\n│   └── ghost.ts\n```\n");
      const result = await treeConsistencyChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        requiredPaths: [],
        ignorePaths: [],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "TREE_PATH_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("必画清单违反：TREE_ENTRY_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-req-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"), "```\nproj/\n├── src/\n```\n");
      const result = await treeConsistencyChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        requiredPaths: ["src", "missing-slot"],
        ignorePaths: [],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "TREE_ENTRY_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignorePaths 豁免", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-ig-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"), "```\nproj/\n└── node_modules/\n```\n");
      const result = await treeConsistencyChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        requiredPaths: [],
        ignorePaths: ["node_modules"],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("severity warning：不判失败", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-warn-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"), "```\nproj/\n└── ghost/\n```\n");
      const result = await treeConsistencyChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        requiredPaths: [],
        ignorePaths: [],
        severity: "warning",
      }));
      assert.equal(result.passed, true);
      assert.ok(result.diagnostics.some((d) => d.severity === "warning"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  tree-consistency: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`tree-consistency: ${failed} failed`);
}
