// =============================================================================
// 测试：rules 配置式规则引擎（dir-readme / file-naming / no-todo / doc-header）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { rulesChecker } from "./rules.ts";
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

  console.log("\n📦 rules");

  function makeConfig(items: CheckConfig["checks"]["rules"]["items"]): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.rules = { enabled: true, items };
    cfg.dirs.docs = "docs"; // 测试环境文档目录
    return cfg;
  }

  // =========================================================================
  // dir-readme
  // =========================================================================

  console.log("  ── dir-readme ──");

  test("目录缺 README → RULE_DIR_README_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-dr-"));
    try {
      mkdirSync(join(dir, "docs", "specs"), { recursive: true });
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "dir-readme", dirs: ["docs/specs"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_DIR_README_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("目录存在且 README 存在 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-dr-ok-"));
    try {
      mkdirSync(join(dir, "docs", "specs"), { recursive: true });
      writeFileSync(join(dir, "docs", "specs", "README.md"), "# specs\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "dir-readme", dirs: ["docs/specs"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("目录不存在 → RULE_DIR_NOT_FOUND warning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-dr-miss-"));
    try {
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "dir-readme", dirs: ["docs/ghost"] },
      ]));
      assert.equal(result.passed, true); // warning 不判失败
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_DIR_NOT_FOUND"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // file-naming
  // =========================================================================

  console.log("  ── file-naming ──");

  test("命名合规 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-fn-ok-"));
    try {
      mkdirSync(join(dir, "research"), { recursive: true });
      writeFileSync(join(dir, "research", "2026-07-31-1000-slug.md"), "");
      writeFileSync(join(dir, "research", "README.md"), ""); // 默认排除
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "file-naming", dirs: ["research"], pattern: "^\\d{4}-\\d{2}-\\d{2}-\\d{4}-[a-z0-9-]+\\.md$" },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("命名违规 → RULE_FILE_NAMING_VIOLATION", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-fn-"));
    try {
      mkdirSync(join(dir, "research"), { recursive: true });
      writeFileSync(join(dir, "research", "bad-name.md"), "");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "file-naming", dirs: ["research"], pattern: "^\\d{4}-\\d{2}-\\d{2}-\\d{4}-[a-z0-9-]+\\.md$" },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_FILE_NAMING_VIOLATION"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("pattern 无效 → RULE_PATTERN_INVALID", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-fn-pat-"));
    try {
      mkdirSync(join(dir, "research"), { recursive: true });
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "file-naming", dirs: ["research"], pattern: "[" },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_PATTERN_INVALID"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // no-todo
  // =========================================================================

  console.log("  ── no-todo ──");

  test("TODO 残留 → RULE_TODO_RESIDUE warning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-nt-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "a.md"), "正文\nTODO: 未完成\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "no-todo", excludeDirs: [] },
      ]));
      assert.equal(result.passed, true); // warning
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_TODO_RESIDUE"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("excludeDirs / excludeFiles 豁免", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-nt-ex-"));
    try {
      mkdirSync(join(dir, "docs", "plans"), { recursive: true });
      writeFileSync(join(dir, "docs", "plans", "p.md"), "TODO\n");
      writeFileSync(join(dir, "docs", "rules.md"), "TODO\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "no-todo", excludeDirs: ["plans"], excludeFiles: ["rules.md"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignorePatterns 行级忽略（规则文档描述自身）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-nt-ig-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "design.md"),
        "> 场景: 定义 no-todo 规则\n规则要求文档无 TODO/FIXME 残留。\n真实残留 TODO: 未完成\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "no-todo", excludeDirs: [], ignorePatterns: ["TODO/FIXME 残留"] },
      ]));
      assert.equal(result.passed, true); // warning 不判失败
      // 只剩真实残留那一行
      assert.equal(result.diagnostics.filter((d) => d.code === "RULE_TODO_RESIDUE").length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("dirs 缺省时扫描 docs 目录（config.dirs.docs）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-nt-docs-"));
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(join(dir, "docs", "x.md"), "FIXME\n");
      const cfg = makeConfig([{ type: "no-todo", excludeDirs: [] }]);
      const result = await rulesChecker.check(dir, cfg);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_TODO_RESIDUE"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // doc-header
  // =========================================================================

  console.log("  ── doc-header ──");

  test("缺头部 → 复用 DOC_MISSING_DATE / DOC_MISSING_SCENE", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-dh-"));
    try {
      mkdirSync(join(dir, "docs", "specs"), { recursive: true });
      writeFileSync(join(dir, "docs", "specs", "a.md"), "# A\n正文\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "doc-header", dirs: ["docs/specs"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_MISSING_DATE"));
      assert.ok(result.diagnostics.some((d) => d.code === "DOC_MISSING_SCENE"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("日期文件名豁免创建日期", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-dh-date-"));
    try {
      mkdirSync(join(dir, "research"), { recursive: true });
      writeFileSync(join(dir, "research", "2026-07-31-1000-slug.md"), "> 场景: 调研\n正文\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "doc-header", dirs: ["research"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  // =========================================================================
  // skill-name
  // =========================================================================

  console.log("  ── skill-name ──");

  const skillTest = async (name: string, fn: () => void | Promise<void>) => {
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

  await skillTest("合规：name 连字符 + 匹配文件夹 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-sn-ok-"));
    try {
      const skillDir = join(dir, ".agents", "skills", "my-skill");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, "SKILL.md"), "---\nname: my-skill\ndescription: test\n---\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "skill-name", dirs: [".agents/skills"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await skillTest("name 含下划线 → RULE_SKILL_NAME_INVALID", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-sn-us-"));
    try {
      const skillDir = join(dir, ".agents", "skills", "bad_skill");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, "SKILL.md"), "---\nname: bad_skill\ndescription: test\n---\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "skill-name", dirs: [".agents/skills"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_SKILL_NAME_INVALID"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await skillTest("name 不匹配文件夹 → RULE_SKILL_NAME_MISMATCH", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-sn-mm-"));
    try {
      const skillDir = join(dir, ".agents", "skills", "folder-a");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, "SKILL.md"), "---\nname: other-name\ndescription: test\n---\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "skill-name", dirs: [".agents/skills"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_SKILL_NAME_MISMATCH"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await skillTest("缺 name 字段 → RULE_SKILL_NAME_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-sn-miss-"));
    try {
      const skillDir = join(dir, ".agents", "skills", "no-name");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, "SKILL.md"), "---\ndescription: test\n---\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "skill-name", dirs: [".agents/skills"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_SKILL_NAME_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await skillTest("子目录嵌套 skill 也查（非 SKILL.md 跳过）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-sn-nest-"));
    try {
      const skillDir = join(dir, ".agents", "skills", "parent", "nested");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(join(skillDir, "SKILL.md"), "---\nname: nested\ndescription: test\n---\n");
      writeFileSync(join(dir, ".agents", "skills", "parent", "README.md"), "not a skill\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "skill-name", dirs: [".agents/skills"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // module-three-files（三种 md 文件的定位）
  // =========================================================================

  console.log("  ── module-three-files ──");

  test("三件套齐全（README+agent+SKILL.md）→ 通过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-mtf-ok-"));
    try {
      mkdirSync(join(dir, "mod"));
      writeFileSync(join(dir, "mod", "README.md"), "# mod\n");
      writeFileSync(join(dir, "mod", "agent.md"), "# agent\n");
      writeFileSync(join(dir, "mod", "SKILL.md"), "# skill\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "module-three-files", dirs: ["mod"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("SKILL 为 skills 目录形态（无 SKILL.md）→ 通过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-mtf-sd-"));
    try {
      mkdirSync(join(dir, "mod", "skills"), { recursive: true });
      mkdirSync(join(dir, "mod", "skills", "foo"));
      writeFileSync(join(dir, "mod", "README.md"), "# mod\n");
      writeFileSync(join(dir, "mod", "agent.md"), "# agent\n");
      writeFileSync(join(dir, "mod", "skills", "foo", "SKILL.md"), "# skill\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "module-three-files", dirs: ["mod"] },
      ]));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("缺 README.md → RULE_MODULE_README_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-mtf-r-"));
    try {
      mkdirSync(join(dir, "mod"));
      writeFileSync(join(dir, "mod", "agent.md"), "# agent\n");
      writeFileSync(join(dir, "mod", "SKILL.md"), "# skill\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "module-three-files", dirs: ["mod"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_MODULE_README_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("缺 agent.md → RULE_MODULE_AGENT_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-mtf-a-"));
    try {
      mkdirSync(join(dir, "mod"));
      writeFileSync(join(dir, "mod", "README.md"), "# mod\n");
      writeFileSync(join(dir, "mod", "SKILL.md"), "# skill\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "module-three-files", dirs: ["mod"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_MODULE_AGENT_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("缺 SKILL（无 SKILL.md 无 skills 目录）→ RULE_MODULE_SKILL_MISSING", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-mtf-s-"));
    try {
      mkdirSync(join(dir, "mod"));
      writeFileSync(join(dir, "mod", "README.md"), "# mod\n");
      writeFileSync(join(dir, "mod", "agent.md"), "# agent\n");
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "module-three-files", dirs: ["mod"] },
      ]));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_MODULE_SKILL_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("规则配置的目录不存在 → RULE_DIR_NOT_FOUND（warning）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-mtf-nf-"));
    try {
      const result = await rulesChecker.check(dir, makeConfig([
        { type: "module-three-files", dirs: ["ghost"] },
      ]));
      assert.equal(result.passed, true); // warning 不阻断
      assert.ok(result.diagnostics.some((d) => d.code === "RULE_DIR_NOT_FOUND"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  rules: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`rules: ${failed} failed`);
}
