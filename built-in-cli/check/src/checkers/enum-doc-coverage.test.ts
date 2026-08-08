// =============================================================================
// 测试：enum-doc-coverage（枚举值文档覆盖）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { enumDocCoverageChecker, extractEnumValues, isValueDocumented } from "./enum-doc-coverage.ts";
import { loadConfig, type CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 enum-doc-coverage");

  // =========================================================================
  // extractEnumValues 纯函数
  // =========================================================================

  console.log("  ── extractEnumValues ──");

  test("解析单行联合类型", () => {
    const src = 'export type SpanKind = "run" | "tool" | "llm";';
    assert.deepEqual(extractEnumValues(src, "SpanKind"), ["run", "tool", "llm"]);
  });

  test("解析多行联合类型", () => {
    const src = 'export type SpanKind =\n  | "run"\n  | "tool"\n  | "llm";';
    assert.deepEqual(extractEnumValues(src, "SpanKind"), ["run", "tool", "llm"]);
  });

  test("类型名不匹配 → 空数组", () => {
    const src = 'export type SpanKind = "run";';
    assert.deepEqual(extractEnumValues(src, "Other"), []);
  });

  test("无分号结尾也能解析", () => {
    const src = 'export type SpanKind = "run" | "tool"';
    assert.deepEqual(extractEnumValues(src, "SpanKind"), ["run", "tool"]);
  });

  // =========================================================================
  // isValueDocumented 纯函数
  // =========================================================================

  console.log("  ── isValueDocumented ──");

  test("反引号包裹 → 已说明", () => {
    assert.equal(isValueDocumented("语义表：`run`（一次交互）", "run"), true);
  });

  test("引号包裹 → 已说明", () => {
    assert.equal(isValueDocumented('kind: "tool"', "tool"), true);
  });

  test("裸词（无引号包裹）→ 未说明（防误匹配 run 于 runtime）", () => {
    assert.equal(isValueDocumented("runtime 里的 run", "run"), false);
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["enumDocCoverage"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.enumDocCoverage = { ...cfg.checks.enumDocCoverage, ...overrides };
    return cfg;
  }

  test("枚举值全部被文档覆盖 → 通过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "edc-ok-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "types.ts"), 'export type SpanKind = "run" | "tool";');
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "README.md"), "语义表：`run` / `tool`\n");
      const result = await enumDocCoverageChecker.check(dir, makeConfig({
        items: [{ source: "src/types.ts", typeName: "SpanKind", docs: ["docs/README.md"] }],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("枚举值缺失文档说明 → ENUM_DOC_COVERAGE", async () => {
    const dir = mkdtempSync(join(tmpdir(), "edc-miss-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "types.ts"), 'export type SpanKind = "run" | "tool" | "llm";');
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "README.md"), "语义表：`run` / `tool`\n");
      const result = await enumDocCoverageChecker.check(dir, makeConfig({
        items: [{ source: "src/types.ts", typeName: "SpanKind", docs: ["docs/README.md"] }],
      }));
      assert.equal(result.passed, false);
      const d = result.diagnostics.find((x) => x.code === "ENUM_DOC_COVERAGE");
      assert.ok(d, "应有 ENUM_DOC_COVERAGE 诊断");
      assert.ok(d!.message.includes("llm"), "消息应点名缺失值 llm");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("源文件不存在 → ENUM_SRC_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "edc-src-"));
    try {
      const result = await enumDocCoverageChecker.check(dir, makeConfig({
        items: [{ source: "src/ghost.ts", typeName: "X", docs: ["docs/README.md"] }],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "ENUM_SRC_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("文档不存在 → ENUM_DOC_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "edc-doc-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "types.ts"), 'export type X = "a";');
      const result = await enumDocCoverageChecker.check(dir, makeConfig({
        items: [{ source: "src/types.ts", typeName: "X", docs: ["docs/ghost.md"] }],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "ENUM_DOC_MISSING"));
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

  console.log(`  enum-doc-coverage: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`enum-doc-coverage: ${failed} failed`);
}
