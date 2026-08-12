// =============================================================================
// 测试：no-process-timestamp checker（功能性文件禁开发过程性时间戳）
// 覆盖：时间戳检测 / 行级豁免（参考源标注）/ README 豁免 / 测试文件跳过 / 目录递归 / 扩展名过滤
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import { noProcessTimestampChecker } from "./no-process-timestamp.ts";
import type { CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 no-process-timestamp");

  /** 构造临时项目（写入测试文件）+ 最小 config */
  function makeProject(
    files: Record<string, string>,
    overrides: Partial<CheckConfig["checks"]["noProcessTimestamp"]> = {},
  ) {
    const dir = mkdtempSync(join(tmpdir(), "npt-"));
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, "utf-8");
    }
    const config = {
      projectRoot: dir,
      checks: {
        noProcessTimestamp: {
          enabled: true,
          files: ["."],
          extensions: [".ts", ".md"],
          ignoreFiles: [],
          excludeDirs: [],
          ignorePatterns: ["参考源", "MYPI_REF"],
          datePattern: "\\d{4}-\\d{2}-\\d{2}",
          severity: "warning",
          ...overrides,
        },
      },
    } as unknown as CheckConfig;
    return { dir, config, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  }

  test("代码注释含日期 → 报 DEV_PROCESS_TIMESTAMP", async () => {
    const { dir, config, cleanup } = makeProject({
      "a.ts": "// 2026-08-09 用户拍板：判定上移消费方\nconst x = 1;\n",
    });
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 1, "1 处时间戳");
      assert.equal(r.diagnostics[0]!.code, "DEV_PROCESS_TIMESTAMP");
      assert.equal(r.diagnostics[0]!.severity, "warning", "warning 不阻断");
    } finally {
      cleanup();
    }
  });

  test("行级豁免：含参考源标注 → 跳过该行", async () => {
    const { dir, config, cleanup } = makeProject({
      "a.ts": "// 参考源 = MYPI_REF（2026-08-08 从 mypi 迁移）\nconst x = 1;\n",
    });
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 0, "参考源标注行豁免");
    } finally {
      cleanup();
    }
  });

  test("README.md 硬豁免（介绍文件）", async () => {
    const { dir, config, cleanup } = makeProject({
      "README.md": "版本 1.0（2026-08-09 发布）\n",
      "sub/README.md": "模块说明（2026-08-05）\n",
      "a.ts": "// 2026-08-09 修正\n",
    });
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 1, "仅 a.ts 报，两个 README 均豁免");
      assert.ok(r.diagnostics.every((d) => !d.sourcePath.includes("README")));
    } finally {
      cleanup();
    }
  });

  test("devlog.md 硬豁免（过程记忆文件——日期是必要信息，2026-08-12 四种 md 定位）", async () => {
    const { dir, config, cleanup } = makeProject({
      "devlog.md": "## 决策记录\n- 2026-08-12：审批链上移消费方（决策）\n",
      "sub/devlog.md": "## 坑记录\n- 2026-08-12：acp-hook 注入零落地（坑）\n",
      "a.ts": "// 2026-08-09 修正\n",
    });
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 1, "仅 a.ts 报，两个 devlog 均豁免");
      assert.ok(r.diagnostics.every((d) => !d.sourcePath.includes("devlog")));
    } finally {
      cleanup();
    }
  });

  test("测试文件跳过（fixture 时间戳是构造数据）", async () => {
    const { dir, config, cleanup } = makeProject({
      "a.test.ts": "const t = { updated_at: \"2026-08-08T00:00:00.000Z\" };\n",
      "a.spec.ts": "// 2026-08-08 夹具\n",
      "b.ts": "// 2026-08-08 真实注释\n",
    });
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 1, "仅 b.ts 报，测试文件跳过");
    } finally {
      cleanup();
    }
  });

  test("扩展名过滤：非配置扩展名不扫", async () => {
    const { dir, config, cleanup } = makeProject({
      "a.ts": "// 2026-08-09\n",
      "b.js": "// 2026-08-09\n",
      "c.md": "2026-08-09\n",
    });
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      // 配置默认 extensions=[.ts,.md]——b.js 不扫；a.ts + c.md 报 2 处
      assert.equal(r.diagnostics.length, 2, "a.ts + c.md 命中，b.js 按扩展名过滤");
    } finally {
      cleanup();
    }
  });

  test("datePattern 可配置：不匹配则零报", async () => {
    const { dir, config, cleanup } = makeProject(
      { "a.ts": "// 2026-08-09\n" },
      { datePattern: "\\d{4}-\\d{2}-\\d{2}T" },
    );
    try {
      const r = await noProcessTimestampChecker.check(dir, config);
      assert.equal(r.diagnostics.length, 0, "datePattern 不匹配 → 零报");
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
  if (failed > 0) throw new Error(`no-process-timestamp 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
