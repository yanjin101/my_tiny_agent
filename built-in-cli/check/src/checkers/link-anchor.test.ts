// =============================================================================
// 测试：link-anchor（slugify + 标题收集 + 同/跨文档锚点 + 目标缺失 + URL 跳过）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { slugify, collectHeadingSlugs, linkAnchorChecker } from "./link-anchor.ts";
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

  console.log("\n📦 link-anchor");

  // =========================================================================
  // 纯函数
  // =========================================================================

  console.log("  ── slugify / collectHeadingSlugs ──");

  test("GitHub 风格 slug：小写 + 空格转 - + 去标点", () => {
    assert.equal(slugify("My Section!"), "my-section");
    assert.equal(slugify("  Architecture  "), "architecture");
  });

  test("中文标题保留", () => {
    assert.equal(slugify("架构设计"), "架构设计");
    assert.equal(slugify(" 模块 开发 "), "模块-开发");
  });

  test("collectHeadingSlugs 收集全部标题", () => {
    const slugs = collectHeadingSlugs("# Title\n## My Section!\n### 架构\n正文\n");
    assert.ok(slugs.has("title"));
    assert.ok(slugs.has("my-section"));
    assert.ok(slugs.has("架构"));
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["linkAnchor"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.linkAnchor = { ...cfg.checks.linkAnchor, ...overrides };
    return cfg;
  }

  test("同文档锚点命中 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "la-ok-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"),
        "# Title\n## My Section\n\n见 [节](a.md#my-section)。\n");
      const result = await linkAnchorChecker.check(dir, makeConfig({ dirs: ["docs"] }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("同文档锚点缺失 → LINK_ANCHOR_MISSING warning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "la-miss-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# Title\n见 [节](#ghost-section)。\n");
      const result = await linkAnchorChecker.check(dir, makeConfig({ dirs: ["docs"] }));
      assert.equal(result.passed, true); // warning 不判失败
      assert.ok(result.diagnostics.some((d) => d.code === "LINK_ANCHOR_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("跨文档锚点：目标存在且标题命中 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "la-cross-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# A\n见 [B](b.md#b-section)。\n");
      writeFileSync(join(dir, "docs", "b.md"), "# B\n## B Section\n");
      const result = await linkAnchorChecker.check(dir, makeConfig({ dirs: ["docs"] }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("目标文档不存在 → LINK_TARGET_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "la-target-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# A\n见 [B](ghost.md#sec)。\n");
      const result = await linkAnchorChecker.check(dir, makeConfig({ dirs: ["docs"] }));
      assert.equal(result.passed, true); // warning
      assert.ok(result.diagnostics.some((d) => d.code === "LINK_TARGET_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("URL 链接跳过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "la-url-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# A\n见 [x](https://example.com/#sec)。\n");
      const result = await linkAnchorChecker.check(dir, makeConfig({ dirs: ["docs"] }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("无锚点链接（纯路径）不查", async () => {
    const dir = mkdtempSync(join(tmpdir(), "la-nohash-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# A\n见 [B](b.md)。\n");
      const result = await linkAnchorChecker.check(dir, makeConfig({ dirs: ["docs"] }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  link-anchor: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`link-anchor: ${failed} failed`);
}
