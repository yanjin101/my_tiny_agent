// =============================================================================
// 测试：agent-md-rules（size + freshness）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { agentMdRulesChecker } from "./agent-md-rules.ts";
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

  console.log("\n📦 agent-md-rules");

  const makeConfig = (): CheckConfig => {
    const cfg = loadConfig();
    cfg.checks.agentMdRules = {
      enabled: true,
      maxLines: 60,
      maxRules: 15,
      dirs: ["src"],
      severity: "error",
    };
    return cfg;
  };

  const writeAgentMd = (dir: string, module: string, content: string) => {
    mkdirSync(join(dir, "src", module), { recursive: true });
    writeFileSync(join(dir, "src", module, "agent.md"), content, "utf-8");
  };

  test("合法 agent.md（≤60 行 + 规则 ≤15 + 引用存在）→ pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      // 引用真实存在的文件（先建目录再写）
      mkdirSync(join(dir, "src", "x"), { recursive: true });
      writeFileSync(join(dir, "src", "x", "types.ts"), "export type X = 1;\n", "utf-8");
      // 占位 spec 也建出来（freshness 校验引用必须真实存在）
      mkdirSync(join(dir, "project_develop_docs", "specs", "modules"), { recursive: true });
      writeFileSync(join(dir, "project_develop_docs", "specs", "modules", "x.md"), "# Spec x\n", "utf-8");
      writeAgentMd(dir, "x", [
        "# agent.md: x",
        "> 关联 spec: `project_develop_docs/specs/modules/x.md`（占位引用——测试只查路径存在性）",
        "",
        "## 模块世界观",
        "| 组件 | Scope |",
        "|------|-------|",
        "| C | App |",
        "",
        "## 接口规范",
        "- 新增工具 → 注册表",
        "",
        "## 开发纪律",
        "1. 规则一",
        "2. 规则二",
        "",
        "## 文档地图",
        "- types: `src/x/types.ts`",
      ].join("\n"));
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("超 60 行 → error（AGENT_MD_TOO_LONG）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      const lines = Array.from({ length: 65 }, (_, i) => `line ${i}`);
      writeAgentMd(dir, "x", lines.join("\n"));
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "AGENT_MD_TOO_LONG" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("恰好 60 行带尾换行 → pass（边界不误报）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
      writeAgentMd(dir, "x", lines.join("\n") + "\n"); // 60 内容行 + 尾换行
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.some((d) => d.code === "AGENT_MD_TOO_LONG"), false, "60 行 + 尾换行不误报");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("开发纪律超 15 条 → error（AGENT_MD_TOO_MANY_RULES）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      const rules = Array.from({ length: 17 }, (_, i) => `${i + 1}. rule ${i}`);
      writeAgentMd(dir, "x", ["## 开发纪律", ...rules].join("\n"));
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "AGENT_MD_TOO_MANY_RULES" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("引用路径不存在 → error（AGENT_MD_STALE_REF）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      writeAgentMd(dir, "x", "引用 `src/x/gone.ts` 不存在\n");
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "AGENT_MD_STALE_REF" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("引用目录（文档地图指向目录）→ pass（文件或目录均合法）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      mkdirSync(join(dir, "src", "x", "sub"), { recursive: true });
      writeAgentMd(dir, "x", "指向 `src/x/sub/` 目录合法\n");
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.some((d) => d.code === "AGENT_MD_STALE_REF"), false, "目录引用不误报");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("非 agent.md 文件不扫 + 目录递归收集", async () => {
    const dir = mkdtempSync(join(tmpdir(), "amr-"));
    try {
      mkdirSync(join(dir, "src", "a", "sub"), { recursive: true });
      writeFileSync(join(dir, "src", "a", "README.md"), "not agent\n", "utf-8");
      writeFileSync(join(dir, "src", "a", "sub", "agent.md"), "合法\n", "utf-8");
      const r = await agentMdRulesChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0, "README 不扫 + 子目录 agent.md 正常收集");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);
  console.log(`  agent-md-rules: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`agent-md-rules 测试失败 ${failed} 项`);
}
