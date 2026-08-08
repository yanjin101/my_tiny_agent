// =============================================================================
// 测试：doc-flow-diagram（README 有流程无图 → warning + hint）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { docFlowDiagramChecker, expandGlob, hasFlowDescription, hasMermaid } from "./doc-flow-diagram.ts";
import { loadConfig, type CheckConfig } from "../config.ts";
import { formatText } from "../formats/text.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 doc-flow-diagram");

  // =========================================================================
  // 纯函数
  // =========================================================================

  console.log("  ── hasFlowDescription / hasMermaid ──");

  test("标题含流程语义词 → 有流程描述", () => {
    assert.equal(hasFlowDescription("# x\n## 关键流程\n步骤"), true);
    assert.equal(hasFlowDescription("# x\n## 数据流\n步骤"), true);
    assert.equal(hasFlowDescription("# x\n## 接线方式\n步骤"), true);
    assert.equal(hasFlowDescription("# x\n## 架构\n步骤"), true);
  });

  test("无流程标题 → 无流程描述", () => {
    assert.equal(hasFlowDescription("# x\n## 是什么\n## 目录\n## 关键概念"), false);
    assert.equal(hasFlowDescription("# x\n## 约定"), false);
  });

  test("正文含流程词但标题无 → 不算（避免误报）", () => {
    assert.equal(hasFlowDescription("# x\n## 是什么\n这里的处理流程简单"), false);
  });

  test("hasMermaid 判定", () => {
    assert.equal(hasMermaid("# x\n```mermaid\nflowchart TD\n```"), true);
    assert.equal(hasMermaid("# x\n无图"), false);
  });

  // =========================================================================
  // expandGlob
  // =========================================================================

  console.log("  ── expandGlob ──");

  test("非 glob 路径原样返回", () => {
    assert.deepEqual(expandGlob("/tmp", "README.md"), ["README.md"]);
  });

  test("glob 展开单层目录", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dfd-glob-"));
    try {
      mkdirSync(join(dir, "src", "a"), { recursive: true });
      mkdirSync(join(dir, "src", "b"), { recursive: true });
      const files = expandGlob(dir, "src/*/README.md");
      assert.deepEqual(files.sort(), ["src/a/README.md", "src/b/README.md"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["docFlowDiagram"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.docFlowDiagram = { ...cfg.checks.docFlowDiagram, ...overrides };
    return cfg;
  }

  test("有流程描述但无图 → FLOW_WITHOUT_DIAGRAM（warning + hint）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dfd-flow-"));
    try {
      mkdirSync(join(dir, "src", "mod"), { recursive: true });
      writeFileSync(join(dir, "src", "mod", "README.md"), "# mod\n## 关键流程\n1. 步骤\n");
      const result = await docFlowDiagramChecker.check(dir, makeConfig({
        files: ["src/*/README.md"],
      }));
      assert.equal(result.passed, true); // warning 不阻断
      const d = result.diagnostics.find((x) => x.code === "FLOW_WITHOUT_DIAGRAM");
      assert.ok(d, "应有 FLOW_WITHOUT_DIAGRAM");
      assert.equal(d!.severity, "warning");
      assert.ok(d!.hint, "应有 hint 建议");
      assert.ok(d!.hint!.includes("mermaid"), "hint 应建议补 mermaid 图");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("有流程且有图 → 通过无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dfd-ok-"));
    try {
      mkdirSync(join(dir, "src", "mod"), { recursive: true });
      writeFileSync(join(dir, "src", "mod", "README.md"),
        "# mod\n## 关键流程\n```mermaid\nflowchart TD\n    A --> B\n```\n");
      const result = await docFlowDiagramChecker.check(dir, makeConfig({
        files: ["src/*/README.md"],
      }));
      assert.equal(result.diagnostics.length, 0, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("无流程描述 → 通过无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dfd-nodef-"));
    try {
      mkdirSync(join(dir, "src", "mod"), { recursive: true });
      writeFileSync(join(dir, "src", "mod", "README.md"), "# mod\n## 是什么\n## 目录\n");
      const result = await docFlowDiagramChecker.check(dir, makeConfig({
        files: ["src/*/README.md"],
      }));
      assert.equal(result.diagnostics.length, 0, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("glob 目录无 README → 跳过不报缺失", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dfd-miss-"));
    try {
      mkdirSync(join(dir, "src", "mod"), { recursive: true }); // 目录存在但无 README
      const result = await docFlowDiagramChecker.check(dir, makeConfig({
        files: ["src/*/README.md"],
      }));
      assert.equal(result.diagnostics.length, 0, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("显式路径文件不存在 → FLOW_DOC_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dfd-explicit-"));
    try {
      const result = await docFlowDiagramChecker.check(dir, makeConfig({
        files: ["docs/README.md"], // 非 glob，显式路径
      }));
      const d = result.diagnostics.find((x) => x.code === "FLOW_DOC_MISSING");
      assert.ok(d, "显式路径缺失应报 FLOW_DOC_MISSING");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // hint 输出（formatText）
  // =========================================================================

  console.log("  ── hint 输出 ──");

  test("formatText 输出 hint 行", () => {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...args: unknown[]) => lines.push(args.map(String).join(" "));
    try {
      formatText([{
        name: "doc-flow-diagram",
        passed: true,
        diagnostics: [{
          code: "FLOW_WITHOUT_DIAGRAM",
          severity: "warning",
          message: "README 有流程描述但无 mermaid 流程图: src/x/README.md",
          sourcePath: "src/x/README.md",
          hint: "建议补 mermaid 流程图（flowchart/sequenceDiagram 均可）",
        }],
      }], 10);
    } finally {
      console.log = orig;
    }
    assert.ok(lines.some((l) => l.includes("💡") && l.includes("mermaid")), `应有 hint 行: ${lines.join("\n")}`);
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

  console.log(`  doc-flow-diagram: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`doc-flow-diagram: ${failed} failed`);
}
