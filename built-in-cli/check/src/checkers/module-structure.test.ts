// =============================================================================
// 测试：module-structure（types.ts / README.md / agent.md 结构检查）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { moduleStructureChecker } from "./module-structure.ts";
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

  console.log("\n📦 module-structure");

  const makeConfig = (overrides: Partial<CheckConfig["checks"]["moduleStructure"]> = {}): CheckConfig => {
    const cfg = loadConfig();
    cfg.checks.moduleStructure = {
      enabled: true,
      requireTypes: true,
      requireReadme: true,
      requireAgentMd: false,
      skipModules: [],
      ...overrides,
    };
    return cfg;
  };

  test("requireAgentMd=true 且模块无 agent.md → error（MODULE_AGENT_MD_MISSING）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ms-"));
    try {
      mkdirSync(join(dir, "src", "x"), { recursive: true });
      writeFileSync(join(dir, "src", "x", "types.ts"), "export type X = 1;\n", "utf-8");
      writeFileSync(join(dir, "src", "x", "README.md"), "# x\n", "utf-8");
      // 无 agent.md
      const r = await moduleStructureChecker.check(dir, makeConfig({ requireAgentMd: true }));
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "MODULE_AGENT_MD_MISSING" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("requireAgentMd=false 且模块无 agent.md → pass（试点期间不强制）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ms-"));
    try {
      mkdirSync(join(dir, "src", "x"), { recursive: true });
      writeFileSync(join(dir, "src", "x", "types.ts"), "export type X = 1;\n", "utf-8");
      const r = await moduleStructureChecker.check(dir, makeConfig({ requireAgentMd: false }));
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.some((d) => d.code === "MODULE_AGENT_MD_MISSING"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("requireAgentMd=true 且有 agent.md → pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ms-"));
    try {
      mkdirSync(join(dir, "src", "x"), { recursive: true });
      writeFileSync(join(dir, "src", "x", "types.ts"), "export type X = 1;\n", "utf-8");
      writeFileSync(join(dir, "src", "x", "README.md"), "# x\n", "utf-8");
      writeFileSync(join(dir, "src", "x", "agent.md"), "# agent.md: x\n", "utf-8");
      const r = await moduleStructureChecker.check(dir, makeConfig({ requireAgentMd: true }));
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("skipModules 命中 → 不检查（含 agent.md）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ms-"));
    try {
      mkdirSync(join(dir, "src", "skip-me"), { recursive: true });
      // 无 types/README/agent.md 也不报（被 skip）
      const r = await moduleStructureChecker.check(dir, makeConfig({ requireAgentMd: true, skipModules: ["skip-me"] }));
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);
  console.log(`  module-structure: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`module-structure 测试失败 ${failed} 项`);
}
