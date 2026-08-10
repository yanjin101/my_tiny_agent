// =============================================================================
// 测试：plan-ticket-closure（状态解析 + 验收 checkbox 统计 + 闭环判定）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { parsePlanTicket, planTicketClosureChecker } from "./plan-ticket-closure.ts";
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

  console.log("\n📦 plan-ticket-closure");

  // =========================================================================
  // parsePlanTicket 纯函数
  // =========================================================================

  test("解析状态行（中英文冒号）+ 验收 checkbox 统计", () => {
    const s = parsePlanTicket("# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] a\n- [ ] b\n- [x] c\n");
    assert.deepEqual(s, { status: "已完成", acceptanceTotal: 3, acceptanceChecked: 2, acceptanceUnchecked: 1, checklistPresent: false, checklistTotal: 0, checklistChecked: 0, checklistUnchecked: 0, checklistAuditRefs: [] });
    const s2 = parsePlanTicket("# Plan\n> 状态: 进行中\n\n## 验收标准\n- [x] a\n");
    assert.deepEqual(s2, { status: "进行中", acceptanceTotal: 1, acceptanceChecked: 1, acceptanceUnchecked: 0, checklistPresent: false, checklistTotal: 0, checklistChecked: 0, checklistUnchecked: 0, checklistAuditRefs: [] });
  });

  test("解析 ## 完成 checklist 节（独立于验收标准，到下一个 ## 截止）", () => {
    const s = parsePlanTicket(
      "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] a\n\n## 完成 checklist\n- [x] 决策变更已同步 spec\n- [ ] 模块 README 同步\n\n## 分步执行\n- [ ] 步骤 checkbox 不算\n",
    );
    assert.deepEqual(s, {
      status: "已完成",
      acceptanceTotal: 1, acceptanceChecked: 1, acceptanceUnchecked: 0,
      checklistPresent: true, checklistTotal: 2, checklistChecked: 1, checklistUnchecked: 1,
      checklistAuditRefs: [],
    });
  });

  test("template 占位状态行（三词分隔）→ null 跳过", () => {
    const s = parsePlanTicket("# Plan\n> 状态：待实施 / 进行中 / 已完成\n\n## 验收标准\n- [ ] a\n");
    assert.equal(s, null);
  });

  test("无状态行 → status unknown，仍统计验收节", () => {
    const s = parsePlanTicket("# Plan\n\n## 验收标准\n- [ ] a\n- [x] b\n");
    assert.deepEqual(s, { status: "unknown", acceptanceTotal: 2, acceptanceChecked: 1, acceptanceUnchecked: 1, checklistPresent: false, checklistTotal: 0, checklistChecked: 0, checklistUnchecked: 0, checklistAuditRefs: [] });
  });

  test("验收节边界：下一个 ## 标题截止，前置条件/分步的 checkbox 不算", () => {
    const s = parsePlanTicket(
      "# Plan\n> 状态：已完成\n\n## 前置条件\n- [x] spec 已确认\n\n## 验收标准\n- [x] a\n\n## 分步执行\n- [ ] 未执行步骤的 checkbox\n",
    );
    assert.deepEqual(s, { status: "已完成", acceptanceTotal: 1, acceptanceChecked: 1, acceptanceUnchecked: 0, checklistPresent: false, checklistTotal: 0, checklistChecked: 0, checklistUnchecked: 0, checklistAuditRefs: [] });
  });

  test("验收节为空的 plan → total 0", () => {
    const s = parsePlanTicket("# Plan\n> 状态：已完成\n\n## 变更范围\n- x\n");
    assert.deepEqual(s, { status: "已完成", acceptanceTotal: 0, acceptanceChecked: 0, acceptanceUnchecked: 0, checklistPresent: false, checklistTotal: 0, checklistChecked: 0, checklistUnchecked: 0, checklistAuditRefs: [] });
  });

  test("checklist 已勾行提取 audits 引用（相对路径 + project_develop_docs/ 前缀均归一）", () => {
    const s = parsePlanTicket(
      "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] a\n\n## 完成 checklist\n- [x] 审查报告落盘 audits/2026-08-10-x-review.md\n- [x] postmortem 落盘 project_develop_docs/audits/2026-08-10-x-postmortem.md\n- [ ] 未勾行引用 audits/2026-08-10-y.md 不算\n",
    );
    assert.deepEqual(s.checklistAuditRefs, [
      "project_develop_docs/audits/2026-08-10-x-review.md",
      "project_develop_docs/audits/2026-08-10-x-postmortem.md",
    ]);
  });

  // =========================================================================
  // planTicketClosureChecker（临时目录）
  // =========================================================================

  const makeConfig = (): CheckConfig => {
    const cfg = loadConfig();
    cfg.checks.planTicketClosure = {
      enabled: true,
      plansDir: "plans",
      ignorePatterns: ["template.md"],
      severity: "error",
    };
    return cfg;
  };

  test("已完成 + 有未勾验收 → error（PLAN_TICKET_UNCLOSED）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n- [ ] 2\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "PLAN_TICKET_UNCLOSED" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 + 验收全勾 + checklist 全勾 → pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n- [x] 2\n\n## 完成 checklist\n- [x] a\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("进行中 + 验收全勾 → warning（PLAN_TICKET_READY_DONE），不阻塞", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：进行中\n\n## 验收标准\n- [x] 1\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.some((d) => d.code === "PLAN_TICKET_READY_DONE" && d.severity === "warning"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 + checklist 未勾 → error（PLAN_CHECKLIST_UNCLOSED）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n\n## 完成 checklist\n- [x] 决策变更已同步 spec\n- [ ] 模块 README 同步\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "PLAN_CHECKLIST_UNCLOSED" && d.severity === "error"), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 + 缺完成 checklist 节 → error（PLAN_CHECKLIST_UNCLOSED）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "PLAN_CHECKLIST_UNCLOSED" && d.message.includes("缺 ## 完成 checklist")), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 + checklist 全勾 → pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n\n## 完成 checklist\n- [x] a\n- [x] b\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 + checklist 引用 audits 文件但不存在 → error（PLAN_AUDIT_FILE_MISSING）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n\n## 完成 checklist\n- [x] 审查报告落盘 audits/2026-08-10-nonexistent-review.md\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(
        r.diagnostics.some((d) => d.code === "PLAN_AUDIT_FILE_MISSING" && d.severity === "error" && d.message.includes("2026-08-10-nonexistent-review.md")),
        true,
        "引用不存在的 audits 文件应报 error",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("已完成 + checklist 引用 audits 文件且存在 → pass", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      mkdirSync(join(dir, "project_develop_docs", "audits"), { recursive: true });
      writeFileSync(join(dir, "project_develop_docs", "audits", "2026-08-10-real-review.md"), "# Review\n");
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n\n## 完成 checklist\n- [x] 审查报告落盘 audits/2026-08-10-real-review.md\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("待实施 → 不查（pass）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "a.md"), "# Plan\n> 状态：待实施\n\n## 验收标准\n- [ ] 1\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("archive/ 子目录不扫描（只读 plansDir 根目录文件）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans", "archive"), { recursive: true });
      writeFileSync(join(dir, "plans", "archive", "x.md"), "# Plan\n> 状态：已完成\n\n## 验收标准\n- [ ] 未勾\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignorePatterns 命中（template.md）→ 跳过", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "template.md"), "# Plan\n> 状态：待实施 / 进行中 / 已完成\n\n## 验收标准\n- [ ] 1\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, true);
      assert.equal(r.diagnostics.length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("2 张 plan 同时进行中 → error（PLAN_MULTIPLE_IN_PROGRESS）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "26-a.md"), "# Plan A\n> 状态：进行中\n\n## 验收标准\n- [ ] 1\n");
      writeFileSync(join(dir, "plans", "27-b.md"), "# Plan B\n> 状态：进行中\n\n## 验收标准\n- [ ] 1\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.passed, false);
      assert.equal(r.diagnostics.some((d) => d.code === "PLAN_MULTIPLE_IN_PROGRESS" && d.severity === "error"), true);
      assert.equal(r.diagnostics.some((d) => d.message.includes("26-a") && d.message.includes("27-b")), true, "消息列出两张进行中 plan");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("单张进行中 + 单张已完成 → pass（无双进行中）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ptc-"));
    try {
      mkdirSync(join(dir, "plans"), { recursive: true });
      writeFileSync(join(dir, "plans", "26-a.md"), "# Plan A\n> 状态：进行中\n\n## 验收标准\n- [ ] 1\n");
      writeFileSync(join(dir, "plans", "25-b.md"), "# Plan B\n> 状态：已完成\n\n## 验收标准\n- [x] 1\n\n## 完成 checklist\n- [x] 1\n");
      const r = await planTicketClosureChecker.check(dir, makeConfig());
      assert.equal(r.diagnostics.some((d) => d.code === "PLAN_MULTIPLE_IN_PROGRESS"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);
  console.log(`  plan-ticket-closure: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`plan-ticket-closure 测试失败 ${failed} 项`);
}
