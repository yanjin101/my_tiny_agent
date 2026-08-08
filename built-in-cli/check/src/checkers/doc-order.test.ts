// =============================================================================
// 测试：doc-order（平铺 spec/design/plan 时序 + baseline 降级）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { docOrderChecker } from "./doc-order.ts";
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

  console.log("\n📦 doc-order");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["docOrder"]>, baseline: Record<string, string> = {}): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.docOrder = { ...cfg.checks.docOrder, ...overrides };
    cfg.baseline = baseline;
    return cfg;
  }

  function writeDoc(base: string, rel: string, date: string) {
    const p = join(base, rel);
    mkdirSync(join(base, rel.split("/").slice(0, -1).join("/")), { recursive: true });
    writeFileSync(p, `# Doc\n> 创建日期: ${date}\n> 场景: 测试\n`);
    return p;
  }

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  test("时序正确（spec ≤ design ≤ plan）→ 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-ok-"));
    try {
      writeDoc(dir, "specs/foo.md", "2026-07-01 10:00");
      writeDoc(dir, "designs/foo.md", "2026-07-02 10:00");
      writeDoc(dir, "plans/phase1-foo.md", "2026-07-03 10:00");
      const result = await docOrderChecker.check(dir, makeConfig({
        specsDir: "specs", designsDir: "designs", plansDir: "plans",
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("design-before-spec → DOC_ORDER_VIOLATION error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-dbs-"));
    try {
      writeDoc(dir, "specs/foo.md", "2026-07-02 10:00");
      writeDoc(dir, "designs/foo.md", "2026-07-01 10:00");
      writeDoc(dir, "plans/phase1-foo.md", "2026-07-03 10:00");
      const result = await docOrderChecker.check(dir, makeConfig({
        specsDir: "specs", designsDir: "designs", plansDir: "plans",
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_ORDER_VIOLATION"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("plan-before-design → DOC_ORDER_VIOLATION error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-pbd-"));
    try {
      writeDoc(dir, "specs/foo.md", "2026-07-01 10:00");
      writeDoc(dir, "designs/foo.md", "2026-07-03 10:00");
      writeDoc(dir, "plans/phase1-foo.md", "2026-07-02 10:00");
      const result = await docOrderChecker.check(dir, makeConfig({
        specsDir: "specs", designsDir: "designs", plansDir: "plans",
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.message.includes("plan")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("baseline 命中 → 降级 warning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-base-"));
    try {
      writeDoc(dir, "specs/foo.md", "2026-07-02 10:00");
      writeDoc(dir, "designs/foo.md", "2026-07-01 10:00");
      const result = await docOrderChecker.check(dir, makeConfig(
        { specsDir: "specs", designsDir: "designs", plansDir: "plans" },
        { "doc-order/DOC_ORDER_VIOLATION/design-before-spec/foo": "历史补录" },
      ));
      assert.equal(result.passed, true); // warning 不判失败
      assert.ok(result.diagnostics.some((d) => d.severity === "warning"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("缺失配对（只有 spec 无 design/plan）→ 不报", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-missing-"));
    try {
      writeDoc(dir, "specs/foo.md", "2026-07-01 10:00");
      const result = await docOrderChecker.check(dir, makeConfig({
        specsDir: "specs", designsDir: "designs", plansDir: "plans",
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("specs/modules/ 子目录 spec 也纳入", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-sub-"));
    try {
      writeDoc(dir, "specs/modules/bar.md", "2026-07-02 10:00");
      writeDoc(dir, "designs/bar.md", "2026-07-01 10:00");
      const result = await docOrderChecker.check(dir, makeConfig({
        specsDir: "specs", designsDir: "designs", plansDir: "plans",
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_ORDER_VIOLATION"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("README/product/PRODUCT_GOAL 跳过（非模块 spec）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "do-excl-"));
    try {
      writeDoc(dir, "specs/README.md", "2026-07-01 10:00");
      writeDoc(dir, "specs/product.md", "2026-07-01 10:00");
      writeDoc(dir, "specs/PRODUCT_GOAL.md", "2026-07-01 10:00");
      writeDoc(dir, "designs/README.md", "2026-06-01 10:00"); // 倒挂但应被跳过
      const result = await docOrderChecker.check(dir, makeConfig({
        specsDir: "specs", designsDir: "designs", plansDir: "plans",
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  doc-order: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`doc-order: ${failed} failed`);
}
