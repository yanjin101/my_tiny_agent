// 已归档 2026-08-09：ACP 形态不消费壳确认链（🔴-1），无消费方；文档结论见 specs/modules/shell-self-discipline.md
// =============================================================================
// 测试：壳侧 self-discipline 约束配置器（shell-guardrail，延续 11-self-discipline）
// 覆盖：
//   1 buildShellGuardrailConfig：ConfirmRisky 格式（kind/threshold/confirm_unknown）
//     + security_analyzer 格式（PatternSecurityAnalyzer + high_patterns 布局保护）+ 默认值 + 显式覆盖
//   2 configureShellGuardrail：mock client.post（断言 POST 路径/body 正确）
//     / SHELL_GUARDRAIL_ENABLED=false 跳过 / 配置失败抛 ERR_SHELL_GUARDRAIL_CONFIG
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 guardrail.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import {
  buildShellGuardrailConfig,
  configureShellGuardrail,
  SHELL_GUARDRAIL_ANALYZER_KIND,
  DEFAULT_LAYOUT_GUARD_PATTERNS,
} from "./shell-guardrail.ts";

/** mock client.post（记录 path/body；failPost 模拟配置失败） */
function makePostClient(opts: { failPost?: boolean } = {}) {
  const posts: Array<{ path: string; body: unknown }> = [];
  const client = {
    post: async (path: string, body: unknown) => {
      posts.push({ path, body });
      if (opts.failPost) throw new Error("mock post failed");
      return {};
    },
  };
  return { client, posts };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 shell-guardrail（壳侧 self-discipline 约束配置器）");

  // ---- buildShellGuardrailConfig：ConfirmRisky 格式 ----
  test("buildShellGuardrailConfig：默认值（threshold HIGH + confirm_unknown true）", () => {
    const cfg = buildShellGuardrailConfig();
    assert.deepEqual(cfg.confirmationPolicy, {
      kind: "ConfirmRisky",
      threshold: "HIGH",
      confirm_unknown: true,
    }, "kind = 壳侧 ConfirmRisky 类名（DiscriminatedUnion 判别字段）");
  });

  test("buildShellGuardrailConfig：显式 threshold/confirmUnknown 覆盖", () => {
    const cfg = buildShellGuardrailConfig({ threshold: "LOW", confirmUnknown: false });
    assert.deepEqual(cfg.confirmationPolicy, {
      kind: "ConfirmRisky",
      threshold: "LOW",
      confirm_unknown: false,
    });
  });

  test("buildShellGuardrailConfig：threshold 排除 UNKNOWN（壳侧 validator 拒绝，类型已限制）", () => {
    // 类型层面 "LOW" | "MEDIUM" | "HIGH" 已排除 UNKNOWN——运行时传值不产生非法枚举
    assert.deepEqual(buildShellGuardrailConfig({ threshold: "MEDIUM" }).confirmationPolicy.threshold, "MEDIUM");
  });

  // ---- buildShellGuardrailConfig：security_analyzer 格式 ----
  test("buildShellGuardrailConfig：security_analyzer 用壳已注册 PatternSecurityAnalyzer + high_patterns（壳默认 11 + 布局 4）", () => {
    const cfg = buildShellGuardrailConfig();
    assert.equal(cfg.securityAnalyzer?.kind, SHELL_GUARDRAIL_ANALYZER_KIND, "kind = 壳已注册 PatternSecurityAnalyzer");
    assert.deepEqual(cfg.securityAnalyzer?.high_patterns, DEFAULT_LAYOUT_GUARD_PATTERNS, "high_patterns 注入");
    assert.equal((cfg.securityAnalyzer?.high_patterns ?? []).length, 14, "壳默认 10 + 布局 4 = 14 条（🔴-2：替换语义必须保留壳默认防护）");
    for (const [re, desc, id] of cfg.securityAnalyzer?.high_patterns ?? []) {
      assert.ok(re.length > 0 && desc.length > 0 && id.length > 0, `模式三元组完整: ${id}`);
      assert.doesNotThrow(() => new RegExp(re), `正则可编译: ${id}`);
    }
  });

  test("buildShellGuardrailConfig：high_patterns 保留壳默认高危模式 + 布局保护（🔴-2 防覆盖）", () => {
    const patterns = buildShellGuardrailConfig().securityAnalyzer?.high_patterns ?? [];
    const all = patterns.map(([re]) => re).join("|");
    // 壳默认 11 条（rm -rf 等）必须保留——替换语义否则防护消失
    assert.match(all, /rm\\s/, "保留 rm -rf 高危模式");
    assert.match(all, /sudo/, "保留 sudo rm 模式");
    assert.match(all, /mkfs/, "保留 mkfs 格式化模式");
    assert.match(all, /os\\.system/, "保留 os.system 模式");
    // 布局保护 4 条
    assert.match(all, /screen_window_move/, "覆盖 screen_window_move");
    assert.match(all, /screen_layout_windows/, "覆盖 screen_layout_windows");
    assert.match(all, /SetWindowPos|MoveWindow/, "覆盖 Win32 窗口移动 API");
    assert.match(all, /brain-dashboard/, "覆盖观测面板（brain-dashboard）");
  });

  // ---- configureShellGuardrail：mock client.post 断言 ----
  test("configureShellGuardrail：POST confirmation_policy + security_analyzer（路径/body 正确）", async () => {
    const { client, posts } = makePostClient();
    const res = await configureShellGuardrail(client, "conv-1");
    assert.equal(posts.length, 2, "两个端点各 POST 一次");
    assert.equal(posts[0]!.path, "/api/conversations/conv-1/confirmation_policy");
    assert.deepEqual(posts[0]!.body, {
      policy: { kind: "ConfirmRisky", threshold: "HIGH", confirm_unknown: true },
    }, "confirmation_policy body = { policy: ConfirmRisky 判别对象 }");
    assert.equal(posts[1]!.path, "/api/conversations/conv-1/security_analyzer");
    assert.deepEqual(posts[1]!.body, {
      security_analyzer: {
        kind: SHELL_GUARDRAIL_ANALYZER_KIND,
        high_patterns: DEFAULT_LAYOUT_GUARD_PATTERNS,
      },
    }, "security_analyzer body = { security_analyzer: kind + high_patterns 布局保护 }");
    assert.deepEqual(res, { configured: true, policy: "ConfirmRisky:HIGH" });
  });

  test("configureShellGuardrail：SHELL_GUARDRAIL_ENABLED=false → 跳过（configured:false，不发请求）", async () => {
    process.env.SHELL_GUARDRAIL_ENABLED = "false";
    try {
      const { client, posts } = makePostClient();
      const res = await configureShellGuardrail(client, "conv-1");
      assert.deepEqual(res, { configured: false, policy: "skipped" });
      assert.equal(posts.length, 0, "跳过时不发任何请求");
    } finally {
      delete process.env.SHELL_GUARDRAIL_ENABLED; // 清理防污染后续测试
    }
  });

  test("configureShellGuardrail：默认 enabled（env 未设置 → 正常下发）", async () => {
    delete process.env.SHELL_GUARDRAIL_ENABLED;
    const { client, posts } = makePostClient();
    const res = await configureShellGuardrail(client, "conv-1");
    assert.deepEqual(res, { configured: true, policy: "ConfirmRisky:HIGH" });
    assert.equal(posts.length, 2, "默认开启（未显式 false）");
  });

  test("configureShellGuardrail：配置失败 → 抛 ERR_SHELL_GUARDRAIL_CONFIG（不静默）", async () => {
    const { client } = makePostClient({ failPost: true });
    await assert.rejects(
      () => configureShellGuardrail(client, "conv-1"),
      /ERR_SHELL_GUARDRAIL_CONFIG/,
    );
  });

  test("configureShellGuardrail：失败错误保留原始原因（错误链可查）", async () => {
    const { client } = makePostClient({ failPost: true });
    const err = await configureShellGuardrail(client, "conv-1").then(
      () => null,
      (e: unknown) => e,
    );
    assert.ok(err instanceof Error && err.message.includes("mock post failed"), "错误消息含原始原因");
  });

  // 顺序执行（真正串行——沿用本项目模式）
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
  if (failed > 0) throw new Error(`shell-guardrail 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
