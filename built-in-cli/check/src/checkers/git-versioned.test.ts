// =============================================================================
// 测试：git-versioned（项目必须由 git 管理 + 检测工作区变更）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

import { gitVersionedChecker, isGitRepo, getUncommittedChanges, tryGit } from "./git-versioned.ts";
import { loadConfig, type CheckConfig } from "../config.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 git-versioned");

  // =========================================================================
  // 辅助：临时 git 仓库
  // =========================================================================

  function makeGitRepo(): string {
    const dir = mkdtempSync(join(tmpdir(), "gv-repo-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@test"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "test"], { cwd: dir });
    return dir;
  }

  function commitAll(dir: string): void {
    execFileSync("git", ["add", "-A"], { cwd: dir });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  }

  function makeConfig(overrides: Partial<CheckConfig["checks"]["gitVersioned"]>): CheckConfig {
    const cfg = loadConfig();
    // 显式启用：引擎默认可移植（enabled: false），测试构造的是"启用该检查项"的配置
    cfg.checks.gitVersioned = { ...cfg.checks.gitVersioned, enabled: true, ...overrides };
    return cfg;
  }

  // =========================================================================
  // 纯函数
  // =========================================================================

  console.log("  ── tryGit / isGitRepo ──");

  test("git 命令成功 → 返回输出", () => {
    const dir = makeGitRepo();
    try {
      const out = tryGit(["rev-parse", "--is-inside-work-tree"], dir);
      assert.equal(out, "true");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("git 命令失败（非仓库）→ null", () => {
    const dir = mkdtempSync(join(tmpdir(), "gv-nongit-"));
    try {
      const out = tryGit(["rev-parse", "--is-inside-work-tree"], dir);
      assert.equal(out, null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("isGitRepo：.git 目录存在 → true", () => {
    const dir = makeGitRepo();
    try {
      assert.equal(isGitRepo(dir), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("isGitRepo：无 .git → false", () => {
    const dir = mkdtempSync(join(tmpdir(), "gv-nodir-"));
    try {
      assert.equal(isGitRepo(dir), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  console.log("  ── getUncommittedChanges ──");

  test("干净工作区 → 空数组", () => {
    const dir = makeGitRepo();
    try {
      writeFileSync(join(dir, "a.txt"), "hello\n");
      commitAll(dir);
      const changes = getUncommittedChanges(dir);
      assert.deepEqual(changes, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("有未提交变更 → 列出变更", () => {
    const dir = makeGitRepo();
    try {
      writeFileSync(join(dir, "a.txt"), "hello\n");
      commitAll(dir);
      writeFileSync(join(dir, "b.txt"), "new\n");
      writeFileSync(join(dir, "a.txt"), "hello2\n");
      const changes = getUncommittedChanges(dir);
      assert.ok(changes !== null);
      const joined = changes.join("\n");
      assert.ok(joined.includes("b.txt"), "新增文件应在变更列表");
      assert.ok(joined.includes("a.txt"), "修改文件应在变更列表");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("非 git 仓库 → null", () => {
    const dir = mkdtempSync(join(tmpdir(), "gv-null-"));
    try {
      assert.equal(getUncommittedChanges(dir), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // checker
  // =========================================================================

  console.log("  ── checker ──");

  test("非 git 仓库 → NOT_GIT_REPO (error)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gv-check-norepo-"));
    try {
      const result = await gitVersionedChecker.check(dir, makeConfig({ enabled: true }));
      assert.equal(result.passed, false);
      const d = result.diagnostics.find((x) => x.code === "NOT_GIT_REPO");
      assert.ok(d, "应有 NOT_GIT_REPO");
      assert.equal(d!.severity, "error");
      assert.ok(d!.hint, "应有 hint（git init 指引）");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("git 仓库 + 干净工作区 → 通过", async () => {
    const dir = makeGitRepo();
    try {
      writeFileSync(join(dir, "a.txt"), "hello\n");
      commitAll(dir);
      const result = await gitVersionedChecker.check(dir, makeConfig({ enabled: true, checkUncommitted: true }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("git 仓库 + 未提交变更 → UNCOMMITTED_CHANGES (info)，不阻断不累计 warning", async () => {
    const dir = makeGitRepo();
    try {
      writeFileSync(join(dir, "a.txt"), "hello\n");
      commitAll(dir);
      writeFileSync(join(dir, "b.txt"), "new\n");
      const result = await gitVersionedChecker.check(dir, makeConfig({ enabled: true, checkUncommitted: true }));
      const d = result.diagnostics.find((x) => x.code === "UNCOMMITTED_CHANGES");
      assert.ok(d, "应有 UNCOMMITTED_CHANGES");
      assert.equal(d!.severity, "info");
      assert.ok(d!.message.includes("b.txt"));
      // info 不产生 error → passed = true
      assert.equal(result.passed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("git 仓库 + checkUncommitted=false → 不查变更，通过", async () => {
    const dir = makeGitRepo();
    try {
      writeFileSync(join(dir, "a.txt"), "hello\n");
      commitAll(dir);
      writeFileSync(join(dir, "b.txt"), "new\n");
      const result = await gitVersionedChecker.check(dir, makeConfig({ enabled: true, checkUncommitted: false }));
      assert.equal(result.passed, true, JSON.stringify(result.diagnostics));
      assert.ok(!result.diagnostics.some((x) => x.code === "UNCOMMITTED_CHANGES"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("disabled → 通过且无诊断", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gv-disabled-"));
    try {
      const result = await gitVersionedChecker.check(dir, makeConfig({ enabled: false }));
      assert.equal(result.passed, true);
      assert.deepEqual(result.diagnostics, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  console.log(`  git-versioned: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`git-versioned: ${failed} failed`);
}
