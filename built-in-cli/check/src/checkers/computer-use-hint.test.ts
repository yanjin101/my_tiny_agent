// =============================================================================
// 测试：computer-use-hint（渲染内容 → info 概率性提示）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";

import {
  computerUseHintChecker,
  countRenderableContent,
  expandTargets,
} from "./computer-use-hint.ts";
import { loadConfig, type CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 computer-use-hint");

  // =========================================================================
  // 纯函数：countRenderableContent
  // =========================================================================

  console.log("  ── countRenderableContent ──");

  test("含 mermaid 块 → 计数 1", () => {
    assert.equal(
      countRenderableContent("# x\n```mermaid\nflowchart TD\n  A --> B\n```\n"),
      1,
    );
  });

  test("多个 mermaid 块 → 计数正确", () => {
    const content = [
      "# x",
      "```mermaid",
      "flowchart TD",
      "```",
      "```mermaid",
      "sequenceDiagram",
      "```",
      "```mermaid",
      "mindmap",
      "```",
    ].join("\n");
    assert.equal(countRenderableContent(content), 3);
  });

  test("无 mermaid → 计数 0", () => {
    assert.equal(countRenderableContent("# x\n普通文本\n```ts\ncode\n```\n"), 0);
  });

  test("mermaid 围栏带尾随空格仍识别", () => {
    assert.equal(countRenderableContent("```mermaid  \nflowchart TD\n```\n"), 1);
  });

  test("非 mermaid 围栏（```ts/code）不算", () => {
    assert.equal(countRenderableContent("```mermaid\n```\n```ts\nx\n```"), 1);
  });

  // =========================================================================
  // expandTargets
  // =========================================================================

  console.log("  ── expandTargets ──");

  test("目录递归收集 .md", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-dir-"));
    try {
      mkdirSync(join(dir, "docs", "sub"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "x");
      writeFileSync(join(dir, "docs", "sub", "b.md"), "y");
      const files = expandTargets(dir, ["docs"]).map((f) =>
        f.replace(dir, "").replace(/\\/g, "/"),
      );
      assert.ok(files.includes("/docs/a.md"), JSON.stringify(files));
      assert.ok(files.includes("/docs/sub/b.md"), JSON.stringify(files));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("文件直收 + glob", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-file-"));
    try {
      writeFileSync(join(dir, "x.md"), "x");
      const files = expandTargets(dir, ["x.md"]);
      assert.equal(files.length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // checker
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(
    enabled: boolean,
    files: string[],
    freshWindowHours = 24,
  ): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.computerUseHint = { enabled, severity: "info", files, freshWindowHours };
    return cfg;
  }

  test("enabled 且含 mermaid → info 诊断 + hint", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-hit-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "docs", "a.md"),
        "# a\n```mermaid\nflowchart TD\n  A --> B\n```\n",
      );
      const result = await computerUseHintChecker.check(dir, makeConfig(true, ["docs"]));
      assert.equal(result.passed, true); // info 不阻断
      const d = result.diagnostics.find((x) => x.code === "COMPUTER_USE_HINT");
      assert.ok(d, "应有 COMPUTER_USE_HINT");
      assert.equal(d!.severity, "info");
      assert.ok(d!.message.includes("1 处渲染内容"), d!.message);
      assert.ok(d!.hint!.includes("SKILL.md"), "hint 应指向 computer-use skill 操作指南");
      assert.ok(d!.hint!.includes("可忽略"), "hint 应标注概率性可忽略");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("enabled 但无 mermaid → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-nohit-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# a\n普通文本\n");
      const result = await computerUseHintChecker.check(dir, makeConfig(true, ["docs"]));
      assert.equal(result.diagnostics.length, 0, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("disabled → 静默（不扫描）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-off-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "docs", "a.md"),
        "# a\n```mermaid\nflowchart TD\n```\n",
      );
      const result = await computerUseHintChecker.check(dir, makeConfig(false, ["docs"]));
      assert.equal(result.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("多 mermaid 块 → 计数正确", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-multi-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "docs", "a.md"),
        "# a\n```mermaid\nflowchart TD\n```\n```mermaid\nsequenceDiagram\n```\n",
      );
      const result = await computerUseHintChecker.check(dir, makeConfig(true, ["docs"]));
      const d = result.diagnostics.find((x) => x.code === "COMPUTER_USE_HINT");
      assert.ok(d);
      assert.ok(d!.message.includes("2 处渲染内容"), d!.message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("mtime 超出窗口（过时信息）→ 不提示", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-stale-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      const file = join(dir, "docs", "a.md");
      writeFileSync(
        file,
        "# a\n```mermaid\nflowchart TD\n  A --> B\n```\n",
      );
      // 把 mtime 改到 48h 前（默认窗口 24h）→ 视为过时
      const past = new Date(Date.now() - 48 * 3600_000);
      utimesSync(file, past, past);
      const result = await computerUseHintChecker.check(dir, makeConfig(true, ["docs"]));
      assert.equal(result.diagnostics.length, 0, "过时文件不应提示");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("窗口内改动 → 提示；窗口外 → 静默（时间窗口生效）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cuh-window-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      const file = join(dir, "docs", "a.md");
      writeFileSync(file, "# a\n```mermaid\nflowchart TD\n  A --> B\n```\n");

      // 刚写（窗口内）→ 提示
      let result = await computerUseHintChecker.check(dir, makeConfig(true, ["docs"]));
      const d = result.diagnostics.find((x) => x.code === "COMPUTER_USE_HINT");
      assert.ok(d, "窗口内应提示");
      assert.ok(d!.message.includes("24h 内改动"), d!.message);

      // mtime 改到 48h 前 → 静默
      const past = new Date(Date.now() - 48 * 3600_000);
      utimesSync(file, past, past);
      result = await computerUseHintChecker.check(dir, makeConfig(true, ["docs"]));
      assert.equal(result.diagnostics.length, 0, "窗口外应静默");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // 执行
  // =========================================================================

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log(`  ✅ ${t.name}`);
    } catch (e) {
      failed++;
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
    }
  }

  console.log(`\ncomputer-use-hint: ${passed} 通过, ${failed} 失败\n`);
  if (failed > 0) process.exitCode = 1;
}
