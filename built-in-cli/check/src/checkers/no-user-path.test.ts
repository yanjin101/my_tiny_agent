// =============================================================================
// 测试：no-user-path（硬编码用户路径检测 + 豁免机制 + baseline 降级）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { findUserPathHits, noUserPathChecker } from "./no-user-path.ts";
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

  console.log("\n📦 no-user-path");

  // =========================================================================
  // findUserPathHits 纯函数
  // =========================================================================

  console.log("  ── findUserPathHits ──");

  test("无路径 → 无命中", () => {
    const md = "这是一段普通文本，没有路径。\n相对路径 `project_develop_docs/research/` 合法。\n";
    assert.deepEqual(findUserPathHits(md), []);
  });

  test("`~` 用户目录缩写合法（可移植）", () => {
    const md = "插件在 `~/.kimi-code/plugins/managed/computer-use`。\n";
    assert.deepEqual(findUserPathHits(md), []);
  });

  test("URL scheme（https://）不命中", () => {
    const md = "参考 https://github.com/alibaba/open-code-review\n";
    assert.deepEqual(findUserPathHits(md), []);
  });

  test("Windows 盘符路径命中（C:\\Users 与 D:\\ 项目盘）", () => {
    const md = "配置在 `C:\\Users\\foo\\.kimi-code\\config.toml`\n源码在 D:\\learn\\agent\\kimi-code\n";
    const hits = findUserPathHits(md);
    assert.equal(hits.length, 2);
    assert.equal(hits[0].line, 1);
    assert.ok(hits[0].match.startsWith("C:\\Users\\foo"), hits[0].match);
    assert.ok(hits[1].match.startsWith("D:\\learn"), hits[1].match);
  });

  test("正斜杠盘符形式（D:/learn）也命中", () => {
    const hits = findUserPathHits("源码根：`D:/learn/mypi`\n");
    assert.equal(hits.length, 1);
  });

  test("git bash 盘符形式（/d/learn）命中", () => {
    const hits = findUserPathHits("bash 下源码在 `/d/learn/mypi`\n");
    assert.equal(hits.length, 1);
    assert.ok(hits[0].match.startsWith("/d/learn"), hits[0].match);
  });

  test("git bash 盘符形式在 URL path 段中不命中（https://host/d/xxx）", () => {
    const md = "看 https://example.com/d/learn 这个链接\n";
    assert.deepEqual(findUserPathHits(md), []);
  });

  test("UNC 网络路径命中（\\\\server\\share）", () => {
    const md = "共享目录在 `\\\\fileserver\\docs\\project`\n";
    const hits = findUserPathHits(md);
    assert.equal(hits.length, 1);
    assert.ok(hits[0].match.startsWith("\\\\fileserver\\docs"), hits[0].match);
  });

  test("Unix 用户主目录命中（/home 与 /Users）", () => {
    const hits = findUserPathHits("linux 上 /home/alice/.config\nmac 上 /Users/bob/foo\n");
    assert.equal(hits.length, 2);
    assert.ok(hits[0].match.includes("/home/alice"));
    assert.ok(hits[1].match.includes("/Users/bob"));
  });

  test("行号基于全文", () => {
    const md = "第一行\n第二行\n路径 `D:\\learn\\x` 在第三行\n";
    const hits = findUserPathHits(md);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].line, 3);
  });

  test("每行只报最早命中（一行多路径取第一个）", () => {
    const md = "C:\\Users\\a 和 D:\\learn\\b 在同一行\n";
    const hits = findUserPathHits(md);
    assert.equal(hits.length, 1);
  });

  test("相对路径/项目内路径不命中（含正斜杠前缀）", () => {
    const md = "放 `built-in-cli/check/src/checkers/` 下\n";
    assert.deepEqual(findUserPathHits(md), []);
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["noUserPath"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.noUserPath = {
      ...cfg.checks.noUserPath,
      enabled: true,
      dirs: ["docs"],
      codeDirs: ["src"],
      codeExtensions: [".ts"],
      excludeDirs: [],
      ignoreFiles: [],
      ignorePatterns: [],
      severity: "error",
      ...overrides,
    };
    cfg.baseline = {};
    return cfg;
  }

  test("合规文档 → 通过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-ok-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "插件在 `~/.kimi-code/plugins/managed/computer-use`\n参考 https://github.com/foo/bar\n");
      const result = await noUserPathChecker.check(dir, makeConfig({}));
      assert.equal(result.passed, true);
      assert.equal(result.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("违规文档 → error HARDCODED_USER_PATH，消息含文件:行号", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-bad-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "b.md"), "第一行\n配置在 `C:\\Users\\15190\\.kimi-code\\config.toml`\n");
      const result = await noUserPathChecker.check(dir, makeConfig({}));
      assert.equal(result.passed, false);
      assert.equal(result.diagnostics.length, 1);
      const d = result.diagnostics[0];
      assert.equal(d.code, "HARDCODED_USER_PATH");
      assert.equal(d.severity, "error");
      assert.ok(d.message.includes("docs/b.md:2"), d.message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("代码文件（.ts）硬编码路径 → error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-code-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "app.ts"), "const root = process.env.X ?? \"D:/learn/mypi\";\n");
      const result = await noUserPathChecker.check(dir, makeConfig({}));
      assert.equal(result.passed, false);
      assert.equal(result.diagnostics.length, 1);
      const d = result.diagnostics[0];
      assert.equal(d.severity, "error");
      assert.ok(d.message.includes("src/app.ts:1"), d.message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("测试文件（*.test.ts）自动跳过（fixture 假路径不算违规）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-test-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "app.test.ts"), "const fixture = { projectRoot: \"D:/proj\" };\n");
      const result = await noUserPathChecker.check(dir, makeConfig({}));
      assert.equal(result.passed, true);
      assert.equal(result.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("baseline 登记的文件降级 warning（[baseline 已知存量]）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-base-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "legacy.ts"), "const SDK = \"D:/learn/agent/openhands-sdk\";\n");
      const cfg = makeConfig({});
      cfg.baseline = {
        "no-user-path/HARDCODED_USER_PATH/src/legacy.ts": "历史脚本存量，只减不增",
      };
      const result = await noUserPathChecker.check(dir, cfg);
      assert.equal(result.passed, true); // 降级为 warning → 不阻断
      assert.equal(result.diagnostics.length, 1);
      assert.equal(result.diagnostics[0].severity, "warning");
      assert.ok(result.diagnostics[0].message.includes("[baseline 已知存量]"), result.diagnostics[0].message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("未登记 baseline 的文件保持 error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-nobase-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "new.ts"), "const SDK = \"D:/learn/agent/openhands-sdk\";\n");
      const cfg = makeConfig({});
      cfg.baseline = {}; // 未登记
      const result = await noUserPathChecker.check(dir, cfg);
      assert.equal(result.passed, false);
      assert.equal(result.diagnostics[0].severity, "error");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignorePatterns 豁免系统路径行（C:\\Windows）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-ignore-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "c.md"), "语言包在 `C:\\Windows\\OCR`，未装不可用\n");
      const result = await noUserPathChecker.check(dir, makeConfig({ ignorePatterns: ["C:\\Windows"] }));
      assert.equal(result.passed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignoreFiles 豁免整个文件（规则自述文档）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-ignfile-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "rule.md"), "禁止写 `C:\\Users\\<用户名>\\...`\n");
      const result = await noUserPathChecker.check(dir, makeConfig({ ignoreFiles: ["docs/rule.md"] }));
      assert.equal(result.passed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("excludeDirs 豁免历史快照目录", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nup-exdir-"));
    try {
      mkdirSync(join(dir, "docs", "archive"), { recursive: true });
      writeFileSync(join(dir, "docs", "archive", "old.md"), "历史记录 `D:\\learn\\old\\x`\n");
      writeFileSync(join(dir, "docs", "live.md"), "活文档 `D:\\learn\\live\\x`\n");
      const result = await noUserPathChecker.check(dir, makeConfig({ excludeDirs: ["docs/archive"] }));
      assert.equal(result.diagnostics.length, 1);
      assert.ok(result.diagnostics[0].message.includes("docs/live.md"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  no-user-path: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`no-user-path: ${failed} failed`);
}
