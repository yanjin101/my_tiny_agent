// =============================================================================
// 测试：engram-store（记忆痕读写 + 旧记忆迁移）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { EngramStore, migrateLegacyEngram } from "./engram-store.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve().then(fn).then(
        () => {
          passed++;
        },
        (e) => {
          console.error(`  ❌ ${name}: ${(e as Error).message}`);
          failed++;
        },
      ),
    );
  };

  console.log("\n📦 memory/engram-store");

  test("append/read：追加带日期前缀，read 返回完整内容", () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-engram-"));
    try {
      const engram = new EngramStore(dir);
      assert.equal(engram.read("a1"), ""); // 初始空
      engram.append("a1", "记住：项目叫 mypi");
      const content = engram.read("a1");
      assert.ok(content.includes("- ["));
      assert.ok(content.includes("记住：项目叫 mypi"));
      engram.append("a1", "再记一条");
      assert.ok(engram.read("a1").includes("再记一条"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("buildMemoryBlock：无记忆返回空串，有记忆生成注入块", () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-engram-block-"));
    try {
      const engram = new EngramStore(dir);
      assert.equal(engram.buildMemoryBlock("a1"), "");
      engram.append("a1", "记住：mypi");
      const block = engram.buildMemoryBlock("a1");
      assert.ok(block.includes("你过去记住的信息"));
      assert.ok(block.includes("mypi"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("migrateLegacyEngram：旧记忆并入空 engram；已有记忆不覆盖", () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-migrate-"));
    try {
      const engram = new EngramStore(dir);
      // 旧记忆文件
      const legacyPath = join(dir, "legacy", "MEMORY.md");
      mkdirSync(join(dir, "legacy"), { recursive: true });
      writeFileSync(legacyPath, "- [2026-07-30] 旧记忆一\n", "utf-8");

      // 空 engram → 迁移
      migrateLegacyEngram(dir, "a1", legacyPath, engram);
      assert.ok(engram.read("a1").includes("旧记忆一"));
      assert.ok(engram.read("a1").includes("迁移自旧记忆"));

      // 已有记忆 → 不覆盖（幂等）
      migrateLegacyEngram(dir, "a1", legacyPath, engram);
      const once = engram.read("a1");
      assert.equal(once.split("旧记忆一").length - 1, 1); // 只迁移一次
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("migrateLegacyEngram：旧文件不存在则跳过（不报错）", () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-migrate-none-"));
    try {
      const engram = new EngramStore(dir);
      assert.doesNotThrow(() =>
        migrateLegacyEngram(dir, "a1", join(dir, "ghost", "MEMORY.md"), engram),
      );
      assert.equal(engram.read("a1"), "");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  memory/engram-store: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`memory/engram-store: ${failed} failed`);
}
