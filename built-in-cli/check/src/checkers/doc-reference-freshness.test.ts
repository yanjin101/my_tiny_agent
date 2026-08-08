// =============================================================================
// 测试：doc-reference-freshness（引用提取 + 路径/命令存在性 + 豁免）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { extractReferences, collectDiagnosticCodes, docReferenceFreshnessChecker } from "./doc-reference-freshness.ts";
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

  console.log("\n📦 doc-reference-freshness");

  // =========================================================================
  // extractReferences 纯函数
  // =========================================================================

  console.log("  ── extractReferences ──");

  test("提取反引号引用 + 去重", () => {
    const md = "用 `npm run check` 和 `src/hooks/README.md`，再看 `npm run check`。";
    assert.deepEqual(extractReferences(md), ["npm run check", "src/hooks/README.md"]);
  });

  test("忽略纯空白引用（trim 后为空）", () => {
    const md = "引用 `   ` 和 `  foo `。";
    assert.deepEqual(extractReferences(md), ["foo"]);
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["docReferenceFreshness"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.docReferenceFreshness = { ...cfg.checks.docReferenceFreshness, ...overrides };
    return cfg;
  }

  test("正常：路径存在 + 命令存在 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-ok-"));
    try {
      mkdirSync(join(dir, "src", "hooks"), { recursive: true });
      writeFileSync(join(dir, "src", "hooks", "README.md"), "");
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { check: "echo ok" } }));
      writeFileSync(join(dir, "AGENTS.md"),
        "看 `src/hooks/README.md` 和 `npm run check`，以及 `https://example.com/x`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: ["src", "AGENTS.md"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("路径缺失 → DOC_REF_PATH_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-path-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"), "看 `src/ghost.ts`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_REF_PATH_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("命令缺失 → DOC_REF_COMMAND_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-cmd-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: {} }));
      writeFileSync(join(dir, "AGENTS.md"), "跑 `npm run verify`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: [],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_REF_COMMAND_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("URL 与标识符跳过（不误报）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-skip-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"),
        "见 `https://example.com/x`、`parseTreePaths`、`moduleBoundaries.rules`、`check.config.json`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignorePatterns 豁免示例性引用", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-ig-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: {} }));
      writeFileSync(join(dir, "AGENTS.md"), "如 `npm run verify`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: [],
        ignorePatterns: ["npm run verify"],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("./ 前缀路径解析", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-dot-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"), "见 `./src/index.ts`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_REF_PATH_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // collectDiagnosticCodes 纯函数
  // =========================================================================

  console.log("  ── collectDiagnosticCodes ──");

  test("从源码目录提取 code 定义", () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-codes-"));
    try {
      mkdirSync(join(dir, "checkers"), { recursive: true });
      writeFileSync(join(dir, "checkers", "a.ts"),
        'code: "FOO_MISSING",\ncode: "BAR_VIOLATION",\nconst other = 1;\n');
      writeFileSync(join(dir, "checkers", "b.ts"), 'code: "FOO_MISSING" // 重复\n');
      const codes = collectDiagnosticCodes(dir, ["checkers"]);
      assert.deepEqual([...codes].sort(), ["BAR_VIOLATION", "FOO_MISSING"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("源码目录不存在 → 空集", () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-codes-empty-"));
    try {
      assert.equal(collectDiagnosticCodes(dir, ["no-such-dir"]).size, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // checker：诊断码引用
  // =========================================================================

  console.log("  ── checker（codeRefs）──");

  test("诊断码命中源码 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-code-ok-"));
    try {
      mkdirSync(join(dir, "checkers"), { recursive: true });
      writeFileSync(join(dir, "checkers", "a.ts"), 'code: "FOO_MISSING"\n');
      writeFileSync(join(dir, "AGENTS.md"), "错误码 `FOO_MISSING` 说明见文档。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: [],
        ignorePatterns: [],
        codeRefs: { enabled: true, sources: ["checkers"] },
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("诊断码缺失 → CODE_REF_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-code-miss-"));
    try {
      mkdirSync(join(dir, "checkers"), { recursive: true });
      writeFileSync(join(dir, "checkers", "a.ts"), 'code: "FOO_MISSING"\n');
      writeFileSync(join(dir, "AGENTS.md"), "错误码 `GHOST_CODE` 说明见文档。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: [],
        ignorePatterns: [],
        codeRefs: { enabled: true, sources: ["checkers"] },
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "CODE_REF_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("纯大写缩写（CI/JSON/TOML）不误报", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-code-abbr-"));
    try {
      mkdirSync(join(dir, "checkers"), { recursive: true });
      writeFileSync(join(dir, "checkers", "a.ts"), 'code: "FOO_MISSING"\n');
      writeFileSync(join(dir, "AGENTS.md"), "CI 跑 JSON 检查，用 TOML 配置。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: [],
        ignorePatterns: [],
        codeRefs: { enabled: true, sources: ["checkers"] },
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("codeRefs 禁用时不检查", async () => {
    const dir = mkdtempSync(join(tmpdir(), "drf-code-off-"));
    try {
      writeFileSync(join(dir, "AGENTS.md"), "错误码 `GHOST_CODE`。\n");
      const result = await docReferenceFreshnessChecker.check(dir, makeConfig({
        files: ["AGENTS.md"],
        rootPrefixes: [],
        ignorePatterns: [],
        codeRefs: { enabled: false, sources: ["checkers"] },
      }));
      assert.equal(result.passed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  doc-reference-freshness: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`doc-reference-freshness: ${failed} failed`);
}
