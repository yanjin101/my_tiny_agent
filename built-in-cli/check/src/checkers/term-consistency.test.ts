// =============================================================================
// 测试：term-consistency（术语表解析 + 禁用词扫描 + 作用域 + 豁免 + baseline）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import {
  parseTerminology,
  bannedToRegex,
  countBannedMatches,
  scopeMatches,
  expandTargets,
  termConsistencyChecker,
} from "./term-consistency.ts";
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

  console.log("\n📦 term-consistency");

  // =========================================================================
  // 纯函数
  // =========================================================================

  console.log("  ── parseTerminology / bannedToRegex / scopeMatches ──");

  const TERM_MD = `# 术语表
| 概念 | 规范用词 | 禁用词 | 豁免上下文 | 作用域 | 语义 |
|------|---------|--------|-----------|--------|------|
| 迭代级 | \`round\` | \`turn\` | \`turn[._][a-z]+\\|kimi\\|事件名\` | \`*\` | 一轮循环。英文 iteration-level |
| 内置 CLI | \`built-in-cli\` | \`build-in-cli\` |  | \`*\` | 目录名 |
`;

  test("parseTerminology 解析表格（反引号剥离/豁免列/分隔行跳过）", () => {
    const entries = parseTerminology(TERM_MD);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].concept, "迭代级");
    assert.equal(entries[0].preferred, "round"); // 反引号已剥离
    assert.deepEqual(entries[0].banned, ["turn"]);
    assert.equal(entries[0].exempt, "turn[._][a-z]+|kimi|事件名"); // \| 还原为 |
    assert.deepEqual(entries[0].scope, ["*"]);
    assert.ok(entries[0].semantics.includes("一轮循环"));
    assert.equal(entries[1].exempt, ""); // 无豁免
  });

  test("bannedToRegex 独立单词匹配：turn 不命中 turn_start", () => {
    const re = bannedToRegex("turn");
    assert.equal("turn 是 turn_start 的 turn".match(re)?.length, 2);
    assert.equal("turnaround".match(re), null);
  });

  test("bannedToRegex 连字符词：build-in-cli", () => {
    const re = bannedToRegex("build-in-cli");
    assert.equal("路径 build-in-cli 与 built-in-cli".match(re)?.length, 1);
  });

  test("bannedToRegex 中文词：直接字面匹配（\\b 对中文失效）", () => {
    const re = bannedToRegex("记忆召回");
    assert.equal("mypi 从 wire 记忆召回窗口".match(re)?.length, 1); // 中文词出现即命中
    assert.equal("记忆重放不是记忆召回".match(re)?.length, 1);
    assert.equal("无命中内容".match(re), null);
  });

  test("countBannedMatches 中文词 + 豁免上下文", () => {
    const re = bannedToRegex("记忆召回");
    // 注意：exempt 用单竖线 alternation（模拟 parseTerminology 把 \| 还原为 | 后的形态）
    const exempt = "未实现|不做|区别于|不是";
    assert.equal(countBannedMatches("mypi 从 wire 记忆召回窗口。", re, exempt), 1); // 误用计入
    assert.equal(countBannedMatches("mypi 不做 agent 记忆召回。", re, exempt), 0); // 豁免语境
    assert.equal(countBannedMatches("记忆重放区别于记忆召回。", re, exempt), 0);
  });

  test("countBannedMatches：豁免上下文命中跳过（kimi/事件名/turn.xxx）", () => {
    const re = bannedToRegex("turn");
    const exempt = "turn[._][a-z]+|kimi|事件名";
    assert.equal(countBannedMatches("这里用 turn 表示迭代。", re, exempt), 1); // 裸用计入
    assert.equal(countBannedMatches("kimi code 的 turn 是交互级。", re, exempt), 0); // kimi 上下文豁免
    assert.equal(countBannedMatches("turn.prompt 是 eve 的事件名。", re, exempt), 0); // turn[._] + 事件名豁免
    assert.equal(countBannedMatches("turn 与 turn_start 无关", re, exempt), 1); // turn_start 不算 \bturn\b
  });

  test("countBannedMatches：内置豁免（引号包裹/代码路径段）", () => {
    const re = bannedToRegex("turn");
    const exempt = "turn[._][a-z]+|kimi|事件名";
    // 反引号/双引号/中文引号包裹 = 元引用或代码引用
    assert.equal(countBannedMatches("术语 `turn` 需避用", re, exempt), 0);
    assert.equal(countBannedMatches('span.kind="turn"', re, exempt), 0);
    assert.equal(countBannedMatches("“turn”表示迭代", re, exempt), 0);
    // 代码路径段 / 行号引用
    assert.equal(countBannedMatches("agent/turn/index.ts:678", re, exempt), 0);
    // 裸用仍计入
    assert.equal(countBannedMatches("用 turn 表示迭代", re, exempt), 1);
  });

  test("countBannedMatches：无豁免列全计入", () => {
    const content = "turn 出现 turn 两次";
    assert.equal(countBannedMatches(content, bannedToRegex("turn"), ""), 2);
  });

  test("scopeMatches：* = 全部，glob 限定", () => {
    assert.equal(scopeMatches(["*"], "a/b.md"), true);
    assert.equal(scopeMatches(["docs/**"], "docs/a.md"), true);
    assert.equal(scopeMatches(["docs/**"], "src/a.ts"), false);
    assert.equal(scopeMatches([], "anything"), true);
  });

  test("expandTargets：目录递归收集 .md + 文件直收", () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-expand-"));
    try {
      mkdirSync(join(dir, "docs", "sub"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "# a");
      writeFileSync(join(dir, "docs", "sub", "b.md"), "# b");
      writeFileSync(join(dir, "docs", "c.txt"), "x");
      writeFileSync(join(dir, "AGENTS.md"), "# agents");
      const files = expandTargets(dir, ["docs", "AGENTS.md"]);
      assert.equal(files.length, 3);
      assert.ok(files.some((f) => f.endsWith("a.md")));
      assert.ok(files.some((f) => f.endsWith("b.md")));
      assert.ok(files.some((f) => f.endsWith("AGENTS.md")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["termConsistency"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.termConsistency = { ...cfg.checks.termConsistency, ...overrides };
    return cfg;
  }

  test("术语表缺失 → TERM_FILE_MISSING error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-nofile-"));
    try {
      const result = await termConsistencyChecker.check(
        dir,
        makeConfig({ terminologyFile: "ghost.md" }),
      );
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "TERM_FILE_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("文档命中禁用词 → TERM_VIOLATION error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-hit-"));
    try {
      writeFileSync(join(dir, "terminology.md"), TERM_MD);
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "这里用 turn 表示一次交互。\n");
      const result = await termConsistencyChecker.check(
        dir,
        makeConfig({ terminologyFile: "terminology.md", scanTargets: ["docs"] }),
      );
      assert.equal(result.passed, false, JSON.stringify(result.diagnostics));
      assert.ok(result.diagnostics.some((d) => d.code === "TERM_VIOLATION" && d.severity === "error"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("术语表自身豁免（ignoreFiles）→ 不命中", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-self-"));
    try {
      writeFileSync(join(dir, "terminology.md"), TERM_MD); // 禁用词列含 turn
      const result = await termConsistencyChecker.check(
        dir,
        makeConfig({
          terminologyFile: "terminology.md",
          scanTargets: ["terminology.md"],
          ignoreFiles: ["terminology.md"],
        }),
      );
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("baseline 命中 → 降级 warning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-base-"));
    try {
      writeFileSync(join(dir, "terminology.md"), TERM_MD);
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "用 turn 表示迭代。\n");
      const cfg = makeConfig({ terminologyFile: "terminology.md", scanTargets: ["docs"] });
      cfg.baseline["term-consistency/TERM_VIOLATION/迭代级/docs/a.md"] = "存量文档待改";
      const result = await termConsistencyChecker.check(dir, cfg);
      assert.equal(result.passed, true); // warning 不判失败
      const d = result.diagnostics.find((x) => x.code === "TERM_VIOLATION");
      assert.ok(d);
      assert.equal(d.severity, "warning");
      assert.ok(d.message.includes("baseline"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parseTerminology 解析提示词列（可选列）", () => {
    const md = `# 术语表
| 概念 | 规范用词 | 禁用词 | 提示词 | 豁免上下文 | 作用域 | 语义 |
|------|---------|--------|--------|-----------|--------|------|
| 壳 | \`壳\` | \`自研壳\` | \`agent-runtime\` \\| \`mypi 自研\` |  | \`docs/**\` | 壳 = OpenHands |
`;
    const entries = parseTerminology(md);
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].hint, ["agent-runtime", "mypi 自研"]);
    assert.deepEqual(entries[0].banned, ["自研壳"]);
  });

  test("命中提示词 → TERM_HINT warning（不阻断 passed），禁用词不命中", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tc-hint-"));
    try {
      const md = `# 术语表
| 概念 | 规范用词 | 禁用词 | 提示词 | 豁免上下文 | 作用域 | 语义 |
|------|---------|--------|--------|-----------|--------|------|
| 壳 | \`壳\` | \`自研壳\` | \`agent-runtime\` |  | \`docs/**\` | 壳 = OpenHands |
`;
      writeFileSync(join(dir, "terminology.md"), md);
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "壳 = agent-runtime 是旧表述。\n");
      const cfg = makeConfig({ terminologyFile: "terminology.md", scanTargets: ["docs"] });
      const result = await termConsistencyChecker.check(dir, cfg);
      assert.equal(result.passed, true); // hint 是 warning，不判失败
      const hint = result.diagnostics.find((x) => x.code === "TERM_HINT");
      assert.ok(hint);
      assert.equal(hint.severity, "warning");
      assert.ok(hint.message.includes("短语级语义错位"));
      assert.ok(!result.diagnostics.some((x) => x.code === "TERM_VIOLATION")); // 禁用词未命中
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  term-consistency: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`term-consistency: ${failed} failed`);
}
