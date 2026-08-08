// =============================================================================
// 测试：formats — warning 超阈值提示（text + json 双格式）
// =============================================================================

import { strict as assert } from "node:assert";
import { buildWarningNotice, formatText } from "./text.ts";
import { formatJson } from "./json.ts";
import type { CheckResult } from "../types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];

  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 formats (warningThreshold)");

  // =========================================================================
  // buildWarningNotice 纯函数
  // =========================================================================

  console.log("  ── buildWarningNotice ──");

  test("低于阈值 → null（不提示）", () => {
    assert.equal(buildWarningNotice(5, 10), null);
    assert.equal(buildWarningNotice(9, 10), null);
    assert.equal(buildWarningNotice(0, 10), null);
  });

  test("达到阈值 → 提示消息（含数量与阈值）", () => {
    const notice = buildWarningNotice(10, 10);
    assert.ok(notice, "应返回提示");
    assert.ok(notice!.includes("10"), `提示应含 warning 数量: ${notice}`);
    assert.ok(notice!.includes("10"), `提示应含阈值: ${notice}`);
    assert.ok(notice!.includes("修复"), "提示应建议修复");
  });

  test("超过阈值 → 提示消息", () => {
    const notice = buildWarningNotice(13, 10);
    assert.ok(notice, "应返回提示");
    assert.ok(notice!.includes("13"));
  });

  test("阈值 <=0 → 关闭提示", () => {
    assert.equal(buildWarningNotice(100, 0), null);
    assert.equal(buildWarningNotice(100, -1), null);
  });

  // =========================================================================
  // formatText / formatJson 端到端（捕获 console）
  // =========================================================================

  console.log("  ── formatText / formatJson ──");

  function capture(fn: () => void): string {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...args: unknown[]) => lines.push(args.map(String).join(" "));
    try {
      fn();
    } finally {
      console.log = orig;
    }
    return lines.join("\n");
  }

  function makeResult(warnings: number): CheckResult[] {
    const diagnostics = Array.from({ length: warnings }, (_, i) => ({
      code: `WARN_TEST_${i}`,
      severity: "warning" as const,
      message: `测试 warning ${i}`,
    }));
    return [{ name: "test-checker", passed: true, diagnostics }];
  }

  test("formatText 低于阈值 → 无提示行", () => {
    const out = capture(() => formatText(makeResult(5), 10));
    assert.ok(!out.includes("⚠️"), `不应有提示: ${out}`);
  });

  test("formatText 超过阈值 → 含提示行", () => {
    const out = capture(() => formatText(makeResult(12), 10));
    assert.ok(out.includes("⚠️"), `应有提示: ${out}`);
    assert.ok(out.includes("12"), `提示应含数量: ${out}`);
  });

  test("formatJson 低于阈值 → 无 notice 字段", () => {
    const out = capture(() => formatJson(makeResult(3), 10));
    const json = JSON.parse(out.trim());
    assert.equal(json.notice, undefined);
    assert.equal(json.summary.warnings, 3);
  });

  test("formatJson 超过阈值 → 含 notice 字段", () => {
    const out = capture(() => formatJson(makeResult(11), 10));
    const json = JSON.parse(out.trim());
    assert.ok(json.notice, "应有 notice 字段");
    assert.ok(json.notice.includes("11"));
  });

  // =========================================================================
  // info 级诊断：渲染 [INFO]、不累计 warning、不触发 notice
  // =========================================================================

  console.log("  ── info severity ──");

  test("formatText 渲染 info 为 [INFO] 且不计入 warning 计数", () => {
    const infoResult: CheckResult[] = [{
      name: "test-checker",
      passed: true,
      diagnostics: [
        { code: "INFO_TEST", severity: "info", message: "测试 info 提示" },
        { code: "WARN_TEST", severity: "warning", message: "测试 warning" },
      ],
    }];
    const out = capture(() => formatText(infoResult, 10));
    assert.ok(out.includes("[INFO]"), `应有 [INFO] 前缀: ${out}`);
    assert.ok(out.includes("[WARN]"), `应有 [WARN] 前缀: ${out}`);
    assert.ok(!out.includes("⚠️"), "info 不应计入 warning 阈值提示");
    assert.ok(out.includes("1 警告"), `汇总应只计 1 个 warning: ${out}`);
    assert.ok(out.includes("1 提示"), `汇总应计 1 个 info: ${out}`);
  });

  test("formatJson 的 summary 统计 infos 且 warnings 不含 info", () => {
    const infoResult: CheckResult[] = [{
      name: "test-checker",
      passed: true,
      diagnostics: [
        { code: "INFO_TEST", severity: "info", message: "测试 info 提示" },
        { code: "WARN_TEST", severity: "warning", message: "测试 warning" },
      ],
    }];
    const out = capture(() => formatJson(infoResult, 10));
    const json = JSON.parse(out.trim());
    assert.equal(json.summary.infos, 1);
    assert.equal(json.summary.warnings, 1);
    assert.equal(json.summary.errors, 0);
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

  console.log(`  formats: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`formats: ${failed} failed`);
}
