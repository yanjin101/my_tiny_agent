// =============================================================================
// 测试：openhands-ocr 纯函数（merge 双通道合并 + qualityScore + parseV6Dict 坑位）
// 覆盖（plan 验收标准）：
//   1 parseV6Dict 坑位测试：YAML 单引号转义 `''` + 全角空格 U+3000（历史根因，勿"优化"）
//   2 mergeOcrTexts：IoU 匹配 / 质量择优 / 不重叠各自保留
//   3 qualityScore：conf 加成 / 乱码率衰减 / 完整性扣分 / 长度兜底
//   4 lineMergePaddle：det 拆行按 y 中心对齐合并
// =============================================================================

import { strict as assert } from "node:assert";

import { parseV6Dict } from "./paddle.ts";
import { lineMergePaddle, mergeOcrTexts, qualityScore, rectIou } from "./merge.ts";
import type { UiElement } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 openhands-ocr（纯函数）");

  // ---- parseV6Dict 坑位测试（v6 字典解析历史根因）----
  test("parseV6Dict：单引号转义 `''` + 全角空格 U+3000 保留（坑位）", () => {
    // 构造 ≥100 项 YAML 字典（parseV6Dict 有 <100 字符报错防静默），混合裸字符/引号包裹/转义单引号/全角空格
    const items = ["'!'", "$", "''''", "　", "a", "b", "c"]; // 转义单引号 + 全角空格在 3/4 位
    while (items.length < 105) items.push(`- '${items.length}'`);
    const yml = ["  character_dict:", ...items.map((it) => `  - ${it}`)].join("\n");
    const chars = parseV6Dict(yml);
    assert.equal(chars.length, 105, "105 项全部解析");
    assert.equal(chars[2], "'", "YAML 单引号转义 `''''` → 单引号字符");
    assert.equal(chars[3], "\u3000", "全角空格 U+3000 保留（trim() 不得吃掉）");
    assert.equal(chars[0], "!", "引号包裹字符剥离引号");
  });

  test("parseV6Dict：空字典段 → 抛 ERR_SCREEN_MCP_MODEL_MISSING（防静默设计）", () => {
    assert.throws(() => parseV6Dict("no dict here"), /ERR_SCREEN_MCP_MODEL_MISSING/);
  });

  // ---- rectIou ----
  test("rectIou：重叠/不重叠/部分重叠", () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    assert.equal(rectIou(a, { x: 0, y: 0, w: 10, h: 10 }), 1);
    assert.equal(rectIou(a, { x: 20, y: 20, w: 10, h: 10 }), 0);
    const partial = rectIou(a, { x: 5, y: 0, w: 10, h: 10 });
    assert.ok(partial > 0.3 && partial < 0.5, `部分重叠 IoU ∈ (0.3,0.5)（实测 ${partial}）`);
  });

  // ---- qualityScore ----
  test("qualityScore：高 conf 加成 + 乱码率衰减 + 完整性", () => {
    const clean = qualityScore("hello world", 0.95);
    const mojibake = qualityScore("�乱码测试��", 0.95);
    assert.ok(clean.score > mojibake.score, "干净文本分数 > 乱码文本（乱码率衰减）");
    const lowConf = qualityScore("hello", 0.3);
    assert.ok(clean.score > lowConf.score, "高 conf 加成");
    const split = qualityScore("现 在 a nt", undefined);
    const whole = qualityScore("现在 ant", undefined);
    assert.ok(whole.score > split.score, "完整文本 > 拆字（win 拆字扣分）");
  });

  // ---- lineMergePaddle ----
  test("lineMergePaddle：同 y 中心拆行合并为整行", () => {
    const elems: UiElement[] = [
      { text: "Hello", x: 0, y: 0, w: 50, h: 20, kind: "text", source: "paddle" },
      { text: "World", x: 55, y: 0, w: 55, h: 20, kind: "text", source: "paddle" },
      { text: "下一行", x: 0, y: 30, w: 60, h: 20, kind: "text", source: "paddle" },
    ];
    const merged = lineMergePaddle(elems);
    assert.equal(merged.length, 2, "两行合并成 2 个块");
    assert.ok(merged[0]!.text.includes("Hello") && merged[0]!.text.includes("World"), "同行文本合并");
  });

  // ---- mergeOcrTexts ----
  test("mergeOcrTexts：IoU 重叠取高 conf，不重叠各自保留", () => {
    const paddle: UiElement[] = [
      { text: "文件管理", x: 0, y: 0, w: 80, h: 20, kind: "text", source: "paddle", conf: 0.95 },
    ];
    const winLines = [
      { text: "文件", x: 0, y: 0, w: 40, h: 20 },   // 与 paddle 重叠
      { text: "Settings", x: 100, y: 0, w: 60, h: 20 }, // 不重叠（英文小字 win 保留）
    ];
    const merged = mergeOcrTexts(paddle, winLines);
    assert.ok(merged.some((e) => e.text === "文件管理" && e.source === "paddle"), "IoU 重叠取高 conf（paddle 保留）");
    assert.ok(merged.some((e) => e.text === "Settings" && e.source === "win"), "不重叠 win 小字保留");
  });

  // 顺序执行（真正串行——沿用 computer-use 修复判定）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`openhands-ocr 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
