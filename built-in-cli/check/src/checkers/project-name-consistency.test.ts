// =============================================================================
// 测试：project-name-consistency checker（mypi 自称提示）
// 覆盖：自称检测 / 参考源豁免（MYPI_REF/参考源/从 mypi 迁移）/ 双端对照豁免（mypi 端/加载器）
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import { projectNameConsistencyChecker } from "./project-name-consistency.ts";
import type { CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 project-name-consistency");

  /** 构造临时项目（写入测试文档）+ 最小 config；filesConfig 可注入扫描目标（默认 = 全部 .md 文件路径） */
  function makeProject(files: Record<string, string>, filesConfig?: string[]) {
    const dir = mkdtempSync(join(tmpdir(), "pnc-"));
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, "utf-8");
    }
    const config = {
      projectRoot: dir,
      checks: {
        projectNameConsistency: {
          enabled: true,
          expectedName: "my_tiny_agent",
          legacyName: "mypi",
          files: filesConfig ?? Object.keys(files).filter((f) => f.endsWith(".md")),
          ignorePatterns: ["MYPI_REF", "@mypi/check", "\\.mypi", "mypi-hooks", "参考源", "从 mypi 迁移", "mypi 端", "mypi 加载器"],
          severity: "warning",
        },
      },
    } as unknown as CheckConfig;
    return { dir, config, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  }

  test("自称 mypi（无豁免）→ 报 LEGACY_NAME_SELF_REFERENCE", async () => {
    const { dir, config, cleanup } = makeProject({
      "doc.md": "# mypi 研究报告规范\n\nmypi 通过 CLI 扩展工具。\n",
    });
    try {
      const r = await projectNameConsistencyChecker.check(dir, config);
      assert.equal(r.passed, true, "warning 不阻断");
      assert.equal(r.diagnostics.length, 2, "2 处自称");
      assert.ok(r.diagnostics.every((d) => d.code === "LEGACY_NAME_SELF_REFERENCE"));
    } finally {
      cleanup();
    }
  });

  test("参考源标注（MYPI_REF/参考源）→ 豁免", async () => {
    const { dir, config, cleanup } = makeProject({
      "doc.md": "参考源 = MYPI_REF（原项目 mypi）\n从 mypi 迁移 2026-08-08\nmypi 端：compat 映射层\n",
    });
    try {
      const r = await projectNameConsistencyChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 0, "全部豁免");
    } finally {
      cleanup();
    }
  });

  test("目录递归：子目录 .md 也扫描；archive 目录跳过", async () => {
    // files 指向 root 目录（递归）——root/archive/old.md 必须被跳过（历史归档不查）
    const { dir, config, cleanup } = makeProject(
      {
        "root/doc.md": "mypi 自称\n",
        "root/sub/inner.md": "mypi 自称\n",
        "root/archive/old.md": "mypi 自称（历史）\n",
      },
      ["root"],
    );
    try {
      const r = await projectNameConsistencyChecker.check(dir, config);
      // 精确断言：doc.md + sub/inner.md 命中，archive/old.md 因归档目录跳过
      assert.equal(r.diagnostics.length, 2, "doc + sub/inner 命中，archive 目录跳过");
      assert.ok(
        r.diagnostics.every((d) => !d.sourcePath.includes("archive")),
        "archive 目录内文件不报",
      );
    } finally {
      cleanup();
    }
  });

  test("行级豁免：同行含豁免模式跳过该行", async () => {
    const { dir, config, cleanup } = makeProject({
      "doc.md": "参考源 = MYPI_REF（mypi 是原项目）\n单独一行 mypi 自称\n",
    });
    try {
      const r = await projectNameConsistencyChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 1, "第一行豁免，第二行报");
    } finally {
      cleanup();
    }
  });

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
  if (failed > 0) throw new Error(`project-name-consistency 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
