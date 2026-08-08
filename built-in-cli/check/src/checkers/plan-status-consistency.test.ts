// =============================================================================
// 测试：plan-status-consistency（状态解析 + 引用提取 + 缺失拦截 + 豁免）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { parsePlan, planStatusConsistencyChecker } from "./plan-status-consistency.ts";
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

  console.log("\n📦 plan-status-consistency");

  // =========================================================================
  // parsePlan 纯函数
  // =========================================================================

  console.log("  ── parsePlan ──");

  test("识别 状态：已完成（中英文冒号）", () => {
    const a = parsePlan("# Plan\n> 状态：已完成\n引用 `src/index.ts`\n");
    assert.equal(a.done, true);
    const b = parsePlan("# Plan\n> 状态: 已完成\n");
    assert.equal(b.done, true);
    const c = parsePlan("# Plan\n> 状态：待实施\n");
    assert.equal(c.done, false);
    const d = parsePlan("# Plan\n无状态行\n");
    assert.equal(d.done, false);
  });

  test("提取反引号引用 + markdown 链接（去锚点）", () => {
    const { refs } = parsePlan("# Plan\n> 状态：已完成\n改 `src/agent.ts`，见 [设计](designs/x.md#section)\n");
    assert.deepEqual(refs, ["src/agent.ts", "designs/x.md"]);
  });

  test("删除清单代码块中的路径不是引用（删除目标是 plan 承诺删除的）", () => {
    const { refs } = parsePlan(
      "# Plan\n> 状态：已完成\n**删除：**\n```\nsrc/ghost.ts\n.mypi/traces/tool-calls.jsonl\n```\n修改 `src/keep.ts`\n",
    );
    assert.deepEqual(refs, ["src/keep.ts"]);
  });

  test("删除清单列表项中的路径不是引用（`- 路径` 形态）", () => {
    const { refs } = parsePlan(
      "# Plan\n> 状态：已完成\n删除：\n- `src/ghost.ts` — 废弃\n- `src/ghost2.ts` — 配套\n修改 `src/keep.ts`\n",
    );
    assert.deepEqual(refs, ["src/keep.ts"]);
  });

  test("删除操作说明行（文件：x（删除/清理））中的路径不是引用", () => {
    const { refs } = parsePlan(
      "# Plan\n> 状态：已完成\n- 文件：`src/ghost.ts`、`src/ghost2.ts`（删除）；`src/ghost3.ts`（清理）\n保留 `src/keep.ts`\n",
    );
    assert.deepEqual(refs, ["src/keep.ts"]);
  });

  test("删除步骤行（删/删除/移除 开头）中的路径不是引用", () => {
    const { refs } = parsePlan(
      "# Plan\n> 状态：已完成\n- 删 `src/ghost.ts`、`src/ghost2.ts`\n- 删除 `src/ghost3.ts`\n保留 `src/keep.ts`\n",
    );
    assert.deepEqual(refs, ["src/keep.ts"]);
  });

  test("grep 无残留验证行（删除完成后验证）中的路径不是引用", () => {
    const { refs } = parsePlan(
      "# Plan\n> 状态：已完成\n- **验证**：grep 全 src 无 `src/ghost.ts` 残留（除 hooks 模块自身）\n保留 `src/keep.ts`\n",
    );
    assert.deepEqual(refs, ["src/keep.ts"]);
  });

  // =========================================================================
  // checker（临时目录）
  // =========================================================================

  console.log("  ── checker ──");

  function makeConfig(overrides: Partial<CheckConfig["checks"]["planStatusConsistency"]>): CheckConfig {
    const cfg = loadConfig();
    cfg.checks.planStatusConsistency = { ...cfg.checks.planStatusConsistency, ...overrides };
    return cfg;
  }

  test("已完成 plan 引用路径存在 → 无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "psc-ok-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "agent.ts"), "");
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n实现 `src/agent.ts`\n");
      const result = await planStatusConsistencyChecker.check(dir, makeConfig({
        plansDir: "plans",
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 plan 引用路径缺失 → PLAN_STATUS_STALE", async () => {
    const dir = mkdtempSync(join(tmpdir(), "psc-stale-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n实现 `src/ghost.ts`\n");
      const result = await planStatusConsistencyChecker.check(dir, makeConfig({
        plansDir: "plans",
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, false);
      assert.ok(result.diagnostics.some((d) => d.code === "PLAN_STATUS_STALE"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("待实施/无状态 plan 不检查", async () => {
    const dir = mkdtempSync(join(tmpdir(), "psc-pending-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：待实施\n将实现 `src/ghost.ts`\n");
      writeFileSync(join(dir, "plans", "b.md"), "# Plan\n将实现 `src/ghost.ts`\n");
      const result = await planStatusConsistencyChecker.check(dir, makeConfig({
        plansDir: "plans",
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("URL / 锚点 / 含空格 / 非 rootPrefixes → 跳过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "psc-skip-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"),
        "# Plan\n> 状态：已完成\n见 https://example.com/x 和 #section 与 多 空格，及 `ToolCLI`\n");
      const result = await planStatusConsistencyChecker.check(dir, makeConfig({
        plansDir: "plans",
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("plans 目录不存在 → PLANS_DIR_MISSING warning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "psc-nodir-"));
    try {
      const result = await planStatusConsistencyChecker.check(dir, makeConfig({
        plansDir: "plans",
        rootPrefixes: ["src"],
        ignorePatterns: [],
      }));
      assert.equal(result.passed, true); // warning
      assert.ok(result.diagnostics.some((d) => d.code === "PLANS_DIR_MISSING"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  plan-status-consistency: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`plan-status-consistency: ${failed} failed`);
}
