// =============================================================================
// 测试：cli-contract（validateCliHelp 纯函数 + 检查器行为：违规/通过/未配置跳过）
// 假 CLI 用临时目录 .cjs 脚本（node 直跑，无依赖）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { validateCliHelp, cliContractChecker } from "./cli-contract.ts";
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

  console.log("\n📦 cli-contract");

  /** 写一个假 CLI .cjs（node 直跑）：输出固定 help JSON */
  const writeFakeCli = (dir: string, output: string): string => {
    const p = join(dir, "fake-cli.cjs");
    writeFileSync(p, `process.stdout.write(${JSON.stringify(output)});\n`);
    return p;
  };

  // =========================================================================
  // validateCliHelp 纯函数（spawn 假 CLI）
  // =========================================================================

  test("合规 help（顶层 CLIHelpResponse）→ ok", () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = writeFakeCli(
        dir,
        JSON.stringify({ version: "1.0", cli: "fake", description: "d", base_dir: dir, commands: [{ name: "a", description: "A", params: { type: "object", properties: { x: { type: "string" } } } }] }),
      );
      const r = validateCliHelp(process.execPath, [cli], dir);
      assert.equal(r.ok, true);
      assert.ok(r.message.includes("契约通过"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("help 被 ok() 包裹（含 status 键）→ 违规（04 三审 🔴-1 同类）", () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = writeFakeCli(
        dir,
        JSON.stringify({ status: "ok", data: { version: "1.0", cli: "fake", description: "d", base_dir: dir, commands: [] } }),
      );
      const r = validateCliHelp(process.execPath, [cli], dir);
      assert.equal(r.ok, false);
      assert.ok(r.message.includes("ok() 包裹"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("缺 base_dir → 违规（scanner 消费必填）", () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = writeFakeCli(dir, JSON.stringify({ version: "1.0", cli: "fake", description: "d", commands: [] }));
      const r = validateCliHelp(process.execPath, [cli], dir);
      assert.equal(r.ok, false);
      assert.ok(r.message.includes("base_dir"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("params.properties 键带 -- 前缀 → 违规（JSON Schema 键名契约）", () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = writeFakeCli(
        dir,
        JSON.stringify({ version: "1.0", cli: "fake", description: "d", base_dir: dir, commands: [{ name: "run", description: "R", params: { type: "object", properties: { "--workflow": { type: "string" } } } }] }),
      );
      const r = validateCliHelp(process.execPath, [cli], dir);
      assert.equal(r.ok, false);
      assert.ok(r.message.includes("--"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("CLI 退出非 0 → 违规", () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = join(dir, "boom.cjs");
      writeFileSync(cli, "process.exit(3);\n");
      const r = validateCliHelp(process.execPath, [cli], dir);
      assert.equal(r.ok, false);
      assert.ok(r.message.includes("退出码"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // cliContractChecker（配置驱动）
  // =========================================================================

  const makeConfig = (clis: Array<{ exe: string; args?: string[] }>): CheckConfig => {
    const cfg = loadConfig();
    cfg.checks.cliContract = { enabled: true, clis, severity: "error" };
    return cfg;
  };

  test("未配置 clis → 跳过（passed，可移植）", async () => {
    const cfg = loadConfig();
    cfg.checks.cliContract = { enabled: true, clis: [], severity: "error" };
    const r = await cliContractChecker.check(mkdtempSync(join(tmpdir(), "cc-")), cfg);
    assert.equal(r.passed, true);
    assert.equal(r.diagnostics.length, 0);
  });

  test("注册 CLI 契约违规 → error（CLI_CONTRACT_VIOLATION）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = writeFakeCli(dir, JSON.stringify({ status: "ok", data: {} }));
      const r = await cliContractChecker.check(dir, makeConfig([{ exe: process.execPath, args: [cli] }]));
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "CLI_CONTRACT_VIOLATION" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("注册 CLI 契约合规 → pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cc-"));
    try {
      const cli = writeFakeCli(
        dir,
        JSON.stringify({ version: "1.0", cli: "fake", description: "d", base_dir: dir, commands: [] }),
      );
      const r = await cliContractChecker.check(dir, makeConfig([{ exe: process.execPath, args: [cli] }]));
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);
  console.log(`  cli-contract: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`cli-contract 测试失败 ${failed} 项`);
}
