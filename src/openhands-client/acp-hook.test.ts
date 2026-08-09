// =============================================================================
// 测试：acp-hook（ACP 审批 hook——壳 request_permission 注入 guardrail 判定）
// 覆盖（plan 验收标准）：
//   1 guardrailDecision 纯函数：布局模式命中（screen_window_move / SetWindowPos
//     / 观测面板 → reject 理由含 desc+id）/ 正常工具（bash echo/read → null 放行）
//     / 边界（正则编译失败跳过、大小写敏感决策、args 缺省、自定义模式注入）
//   2 acpHookPatchCode：monkey-patch 关键段（ACPAgent/request_permission/reject
//     逻辑/ACP_HOOK_ENABLED 开关）/ 幂等标记 / enabled=false no-op / 自定义模式
//     / 生成代码无盘符硬编码
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 ocr.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import { LAYOUT_GUARD_PATTERNS, acpHookPatchCode, guardrailDecision } from "./acp-hook.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 acp-hook（ACP 审批 hook——guardrail 判定 + monkey-patch 指令）");

  // ---- guardrailDecision：布局保护命中 → reject 理由（desc + id）----
  test("guardrailDecision：screen_window_move 命中 → 移动窗口（布局破坏）（layout-move）", () => {
    assert.equal(
      guardrailDecision({ tool: "screen_window_move", args: "window_id=3 x=0 y=0" }),
      "移动窗口（布局破坏）（layout-move）",
    );
  });

  test("guardrailDecision：screen_layout_windows 命中 → 重新布局窗口（布局破坏）（layout-arrange）", () => {
    assert.equal(
      guardrailDecision({ tool: "screen_layout_windows", args: "target=left" }),
      "重新布局窗口（布局破坏）（layout-arrange）",
    );
  });

  test("guardrailDecision：args 含 SetWindowPos（bash 调 Win32 API）→ 窗口移动 API（布局破坏）（layout-win32）", () => {
    const reason = guardrailDecision({
      tool: "bash",
      args: 'powershell -Command "SetWindowPos(hwnd, x, y)"',
    });
    assert.equal(reason, "窗口移动 API（布局破坏）（layout-win32）");
  });

  test("guardrailDecision：args 含 MoveWindow → 窗口移动 API（布局破坏）（layout-win32）", () => {
    const reason = guardrailDecision({
      tool: "bash",
      args: "python -c 'win32gui.MoveWindow(hwnd, 0, 0, 800, 600)'",
    });
    assert.equal(reason, "窗口移动 API（布局破坏）（layout-win32）");
  });

  test("guardrailDecision：观测面板（brain-dashboard）→ 观测面板操作（干扰观测）（layout-observe）", () => {
    const reason = guardrailDecision({
      tool: "bash",
      args: "python brain-dashboard/server.py --port 3000",
    });
    assert.equal(reason, "观测面板操作（干扰观测）（layout-observe）");
  });

  // ---- guardrailDecision：正常工具 → null 放行 ----
  test("guardrailDecision：正常工具 bash echo / read → null 放行", () => {
    assert.equal(guardrailDecision({ tool: "bash", args: "echo hello" }), null);
    assert.equal(guardrailDecision({ tool: "read", args: "src/index.ts" }), null);
    assert.equal(guardrailDecision({ tool: "bash" }), null, "无 args 的正常工具");
  });

  // ---- guardrailDecision：边界 ----
  test("guardrailDecision：正则编译失败跳过（坏规则不影响其他规则，也不抛）", () => {
    // 坏规则（非法正则）混在模式数组里：其他模式仍生效
    const mixed: Array<[string, string, string]> = [
      ["(", "坏规则", "bad"], // new RegExp("(") 编译失败 → 跳过
      ...LAYOUT_GUARD_PATTERNS,
    ];
    assert.equal(
      guardrailDecision({ tool: "screen_window_move" }, mixed),
      "移动窗口（布局破坏）（layout-move）",
      "坏规则跳过，后续有效规则仍命中",
    );
    // 只有坏规则 → null 放行（不抛异常）
    assert.equal(guardrailDecision({ tool: "screen_window_move" }, [["(", "坏规则", "bad"]]), null);
  });

  test("guardrailDecision：大小写敏感（对齐归档——SetWindowPos 是精确 API 名，tool 名恒小写）", () => {
    assert.equal(guardrailDecision({ tool: "SCREEN_WINDOW_MOVE" }), null, "大写 tool 名不命中");
    assert.equal(
      guardrailDecision({ tool: "bash", args: "Setwindowpos(x,y)" }),
      null,
      "大小写不一的 API 名不命中（保持归档精确匹配语义）",
    );
  });

  test("guardrailDecision：args 缺省时仅 tool 名参与判定", () => {
    assert.equal(
      guardrailDecision({ tool: "screen_layout_windows" }),
      "重新布局窗口（布局破坏）（layout-arrange）",
    );
  });

  test("guardrailDecision：自定义 layoutPatterns 注入生效", () => {
    const custom: Array<[string, string, string]> = [
      [String.raw`\bmy_custom_danger\b`, "自定义危险操作", "custom-1"],
    ];
    assert.equal(
      guardrailDecision({ tool: "bash", args: "my_custom_danger --force" }, custom),
      "自定义危险操作（custom-1）",
    );
    assert.equal(guardrailDecision({ tool: "bash", args: "echo ok" }, custom), null);
  });

  // ---- acpHookPatchCode：monkey-patch 关键段 ----
  test("acpHookPatchCode：包含 monkey-patch 关键段（ACPAgent/request_permission/reject/开关）", () => {
    const code = acpHookPatchCode();
    assert.ok(code.includes("ACPAgent"), "含 ACPAgent");
    assert.ok(code.includes("request_permission"), "含 request_permission（patch 目标方法）");
    assert.ok(code.includes("from openhands.sdk.agent.acp_agent import ACPAgent"), "含壳导入");
    assert.ok(code.includes("async def _hooked(self, options, session_id, tool_call, **kwargs)"), "签名对齐壳回调（acp_agent.py）");
    assert.ok(code.includes("DeniedOutcome(outcome=\"cancelled\")"), "reject 响应用 DeniedOutcome(cancelled)（ACP 协议合法——outcome ∈ {selected, cancelled}，无 rejected）");
    assert.ok(code.includes("from acp.schema import DeniedOutcome, RequestPermissionResponse"), "从 acp.schema 导入（acp_agent.py 不导出 DeniedOutcome）");
    assert.ok(!code.includes("rejection_reason"), "拒绝理由不入协议字段（记日志，extra=ignore 静默丢弃）");
    assert.ok(code.includes("ACP_HOOK_ENABLED"), "含 ACP_HOOK_ENABLED 开关");
    assert.ok(code.includes("_acp_hook_patched"), "含幂等标记");
    assert.ok(code.includes("_apply_acp_hook()"), "patch 自执行");
  });

  test("acpHookPatchCode：默认布局保护模式 4 条内嵌（与 TS 侧同源）", () => {
    const code = acpHookPatchCode();
    for (const [re, desc, id] of LAYOUT_GUARD_PATTERNS) {
      // Python 侧反斜杠双写（\\b），但子串匹配只断言关键内容
      assert.ok(code.includes(id), `模式 id ${id} 内嵌`);
      assert.ok(code.includes(desc), `模式 desc ${desc} 内嵌`);
      assert.ok(code.includes(re.replace(/\\/g, "\\\\")), `模式 regex 转义后内嵌（${re}）`);
    }
    assert.ok(code.includes('"layout-move"'), "含 layout-move tuple");
  });

  test("acpHookPatchCode：enabled=false → no-op（不注入 patch 主体，恢复 auto-approve）", () => {
    const code = acpHookPatchCode({ enabled: false });
    assert.ok(code.includes("enabled=false"), "注明禁用原因");
    assert.ok(!code.includes("def _apply_acp_hook"), "不含 patch 主体");
    assert.ok(!code.includes("def _guardrail_decision"), "不含判定函数");
    assert.ok(!code.includes("DeniedOutcome"), "不含 reject 响应构造（no-op）");
  });

  test("acpHookPatchCode：自定义 layoutPatterns 注入到生成的 Python", () => {
    const custom: Array<[string, string, string]> = [
      [String.raw`\bmy_custom_danger\b`, "自定义危险操作", "custom-1"],
    ];
    const code = acpHookPatchCode({ layoutPatterns: custom });
    assert.ok(code.includes('"custom-1"'), "自定义 id 内嵌");
    assert.ok(code.includes("自定义危险操作"), "自定义 desc 内嵌");
    assert.ok(code.includes("my_custom_danger"), "自定义 regex 内嵌");
    assert.ok(!code.includes("layout-move"), "默认模式被自定义替换");
  });

  test("acpHookPatchCode：生成代码无盘符硬编码（no-user-path）", () => {
    const code = acpHookPatchCode();
    assert.equal(/\b[A-Za-z]:[\\/]/.test(code), false, "无盘符路径");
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
  if (failed > 0) throw new Error(`acp-hook 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
