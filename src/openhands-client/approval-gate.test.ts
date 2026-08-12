// =============================================================================
// 测试：approval-gate（壳侧审批门控——_OpenHandsACPBridge.request_permission 注入门控判定）
// 覆盖（plan 验收标准）：
//   1 guardrailDecision 纯函数：布局模式命中（观测面板 brain-dashboard → reject 理由含
//     desc+id）/ **窗口移动类已移除保护**（screen_window_move/screen_layout_windows/
//     SetWindowPos → null 放行——plan 36 决策 5 小脑可执行）/ 正常工具（bash echo/read
//     → null 放行）/ 边界（正则编译失败跳过、大小写敏感决策、args 缺省、自定义模式注入）
//   2 approvalGatePatchCode：monkey-patch 关键段（ACPAgent/request_permission/reject
//     逻辑/APPROVAL_GATE_ENABLED 开关）/ 幂等标记 / enabled=false no-op / 自定义模式
//     / 生成代码无盘符硬编码
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 ocr.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import {
  APPROVAL_GATE_ALLOW_PREFIXES,
  BASH_TOOL_NAMES,
  LAYOUT_GUARD_PATTERNS,
  approvalGatePatchCode,
  decideApprovalGate,
  guardrailDecision,
} from "./approval-gate.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 approval-gate（壳侧审批门控——guardrail 判定 + monkey-patch 指令）");

  // ---- guardrailDecision：窗口移动类已移除保护（plan 36 决策 5——小脑可执行，决策归 workflow）----
  test("guardrailDecision：screen_window_move → null 放行（窗口移动类保护已移除）", () => {
    assert.equal(
      guardrailDecision({ tool: "screen_window_move", args: "window_id=3 x=0 y=0" }),
      null,
    );
  });

  test("guardrailDecision：screen_layout_windows → null 放行（布局保护已移除）", () => {
    assert.equal(
      guardrailDecision({ tool: "screen_layout_windows", args: "target=left" }),
      null,
    );
  });

  test("guardrailDecision：args 含 SetWindowPos（bash 调 Win32 API）→ null 放行（layout-win32 已移除）", () => {
    const reason = guardrailDecision({
      tool: "bash",
      args: 'powershell -Command "SetWindowPos(hwnd, x, y)"',
    });
    assert.equal(reason, null);
  });

  test("guardrailDecision：args 含 MoveWindow → null 放行（layout-win32 已移除）", () => {
    const reason = guardrailDecision({
      tool: "bash",
      args: "python -c 'win32gui.MoveWindow(hwnd, 0, 0, 800, 600)'",
    });
    assert.equal(reason, null);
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
      guardrailDecision({ tool: "bash", args: "brain-dashboard/server.py" }, mixed),
      "观测面板操作（干扰观测）（layout-observe）",
      "坏规则跳过，后续有效规则仍命中",
    );
    // 只有坏规则 → null 放行（不抛异常）
    assert.equal(guardrailDecision({ tool: "bash", args: "brain-dashboard" }, [["(", "坏规则", "bad"]]), null);
  });

  test("guardrailDecision：大小写敏感（对齐归档——精确匹配语义，tool 名恒小写）", () => {
    assert.equal(guardrailDecision({ tool: "BRAIN-DASHBOARD" }), null, "大写 tool 名不命中");
    assert.equal(
      guardrailDecision({ tool: "bash", args: "Brain-Dashboard/server.py" }),
      null,
      "大小写不一的名称不命中（保持精确匹配语义）",
    );
  });

  test("guardrailDecision：args 缺省时仅 tool 名参与判定", () => {
    assert.equal(
      guardrailDecision({ tool: "brain-dashboard" }),
      "观测面板操作（干扰观测）（layout-observe）",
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

  // ---- decideApprovalGate（约束 3 Bash 门控三态：布局 reject / Bash reject / 白名单 approve / 其他 pass）----
  test("decideApprovalGate：Bash → reject（bash-gate，物理禁脚本捷径）", () => {
    const d = decideApprovalGate({ tool: "bash", args: "echo hello" });
    assert.equal(d.action, "reject");
    if (d.action === "reject") assert.ok(d.reason.includes("bash-gate"), `理由含门控标识（${d.reason}）`);
  });

  test("decideApprovalGate：Bash 大小写不敏感（tool 名归一防御）", () => {
    assert.equal(decideApprovalGate({ tool: "Bash" }).action, "reject");
    assert.equal(decideApprovalGate({ tool: "BASH" }).action, "reject");
  });

  test("decideApprovalGate：bash 无 args（纯工具名）→ 仍 reject", () => {
    assert.equal(decideApprovalGate({ tool: "bash" }).action, "reject");
  });

  test("decideApprovalGate：白名单 screen_* → approve（程序化秒批）", () => {
    assert.equal(decideApprovalGate({ tool: "screen_perceive", args: "target=screen" }).action, "approve");
    assert.equal(decideApprovalGate({ tool: "screen_click", args: "x=10 y=20" }).action, "approve");
    assert.equal(decideApprovalGate({ tool: "screen_type" }).action, "approve");
  });

  test("decideApprovalGate：白名单 screen_window_move → approve（窗口移动类保护已移除——plan 36 决策 5）", () => {
    const d = decideApprovalGate({ tool: "screen_window_move", args: "window_id=3" });
    assert.equal(d.action, "approve", "screen_window_move 属白名单 → 秒批（小脑可执行，布局决策归 workflow）");
    assert.equal(decideApprovalGate({ tool: "screen_layout_windows", args: "target=left" }).action, "approve");
  });

  test("decideApprovalGate：bash 参数含布局 API → Bash 门控 reject（bash-gate 而非 layout-win32）", () => {
    const d = decideApprovalGate({ tool: "bash", args: 'powershell -Command "SetWindowPos(hwnd,0,0)"' });
    assert.equal(d.action, "reject");
    if (d.action === "reject") assert.ok(d.reason.includes("bash-gate"), `理由含 bash-gate（${d.reason}）`);
  });

  test("decideApprovalGate：观测面板（brain-dashboard）→ 布局保护 reject（保留 layout-observe）", () => {
    const d = decideApprovalGate({ tool: "bash", args: "brain-dashboard/server.py --port 3000" });
    assert.equal(d.action, "reject");
    if (d.action === "reject") assert.equal(d.reason, "观测面板操作（干扰观测）（layout-observe）");
  });

  test("decideApprovalGate：kimi 默认 approve 工具（read/grep/web_search）→ pass（本就不 ask，调原方法）", () => {
    assert.equal(decideApprovalGate({ tool: "read", args: "src/index.ts" }).action, "pass");
    assert.equal(decideApprovalGate({ tool: "grep", args: "foo" }).action, "pass");
    assert.equal(decideApprovalGate({ tool: "web_search" }).action, "pass");
  });

  test("decideApprovalGate：自定义 bashToolNames / allowPrefixes / layoutPatterns 注入", () => {
    // 自定义 Bash 工具名（含命名空间形态 bash:bash）
    assert.equal(decideApprovalGate({ tool: "bash:bash" }, { bashToolNames: ["bash:bash"] }).action, "reject");
    // 自定义白名单前缀
    assert.equal(decideApprovalGate({ tool: "cu_run" }, { allowPrefixes: ["cu_"] }).action, "approve");
    // 自定义布局模式优先
    const d = decideApprovalGate(
      { tool: "screen_perceive", args: "danger-flag" },
      { layoutPatterns: [[String.raw`\bdanger-flag\b`, "自定义危险", "custom-1"]], allowPrefixes: ["screen_"] },
    );
    assert.equal(d.action, "reject", "自定义布局模式优先于白名单");
    if (d.action === "reject") assert.equal(d.reason, "自定义危险（custom-1）");
  });

  test("decideApprovalGate：默认常量（BASH_TOOL_NAMES / APPROVAL_GATE_ALLOW_PREFIXES）可配置进 patch", () => {
    assert.deepEqual([...BASH_TOOL_NAMES], ["bash"], "Bash 工具名常量");
    assert.deepEqual([...APPROVAL_GATE_ALLOW_PREFIXES], ["screen_"], "白名单前缀常量");
  });

  // ---- approvalGatePatchCode：monkey-patch 关键段 ----
  test("approvalGatePatchCode：包含 monkey-patch 关键段（_OpenHandsACPBridge/request_permission/reject/开关）", () => {
    const code = approvalGatePatchCode();
    assert.ok(code.includes("_OpenHandsACPBridge"), "含 _OpenHandsACPBridge（patch 目标类）");
    assert.ok(code.includes("request_permission"), "含 request_permission（patch 目标方法）");
    assert.ok(code.includes("from openhands.sdk.agent.acp_agent import _OpenHandsACPBridge"), "含壳导入");
    assert.ok(code.includes("async def _hooked(self, options, session_id, tool_call, **kwargs)"), "签名对齐壳回调（acp_agent.py）");
    assert.ok(code.includes("DeniedOutcome(outcome=\"cancelled\")"), "reject 响应用 DeniedOutcome(cancelled)（ACP 协议合法——outcome ∈ {selected, cancelled}，无 rejected）");
    assert.ok(code.includes("from acp.schema import DeniedOutcome, RequestPermissionResponse"), "从 acp.schema 导入（acp_agent.py 不导出 DeniedOutcome）");
    assert.ok(!code.includes("rejection_reason"), "拒绝理由不入协议字段（记日志，extra=ignore 静默丢弃）");
    assert.ok(code.includes("APPROVAL_GATE_ENABLED"), "含 APPROVAL_GATE_ENABLED 开关");
    assert.ok(code.includes("_approval_gate_patched"), "含幂等标记");
    assert.ok(code.includes("_apply_approval_gate()"), "patch 自执行");
  });

  test("approvalGatePatchCode：三态门控关键段（Bash reject / 白名单 approve / SelectedOutcome）", () => {
    const code = approvalGatePatchCode();
    // Bash 规则
    assert.ok(code.includes('_BASH_TOOL_NAMES = ['), "含 Bash 工具名列表");
    assert.ok(code.includes('"bash"'), "含默认 Bash 工具名 bash");
    assert.ok(code.includes("bash 工具被门控拒绝"), "含 Bash reject 理由");
    assert.ok(code.includes("bash-gate"), "含门控标识 bash-gate");
    // 白名单
    assert.ok(code.includes('_ALLOW_PREFIXES = ['), "含白名单前缀列表");
    assert.ok(code.includes('"screen_"'), "含默认白名单前缀 screen_");
    assert.ok(code.includes('action == "approve"'), "三态分发含 approve 分支");
    assert.ok(code.includes('action == "reject"'), "三态分发含 reject 分支");
    // approve 响应（SelectedOutcome(selected)——ACP 协议 outcome 判别值）
    assert.ok(code.includes("SelectedOutcome(outcome=\"selected\")"), "approve 响应用 SelectedOutcome(selected)");
    assert.ok(code.includes("def _approve_response"), "含 approve 响应构造函数");
    // 三态判定函数（布局 → Bash → 白名单 → pass）
    assert.ok(code.includes("def _decide(tool_call)"), "含三态判定函数 _decide");
    assert.ok(code.includes('return ("pass", None)'), "含 pass 兜底分支");
    assert.ok(code.includes('return ("approve", None)'), "含 approve 分支");
    assert.ok(code.includes('return ("reject", reason)'), "含 reject 分支");
  });

  test("approvalGatePatchCode：默认布局保护模式 1 条内嵌（观测面板；窗口移动类已移除——plan 36）", () => {
    const code = approvalGatePatchCode();
    for (const [re, desc, id] of LAYOUT_GUARD_PATTERNS) {
      // Python 侧反斜杠双写（\\b），但子串匹配只断言关键内容
      assert.ok(code.includes(id), `模式 id ${id} 内嵌`);
      assert.ok(code.includes(desc), `模式 desc ${desc} 内嵌`);
      assert.ok(code.includes(re.replace(/\\/g, "\\\\")), `模式 regex 转义后内嵌（${re}）`);
    }
    assert.ok(code.includes('"layout-observe"'), "含 layout-observe tuple");
    assert.ok(!code.includes("layout-move"), "不含 layout-move（窗口移动类保护已移除）");
    assert.ok(!code.includes("layout-arrange"), "不含 layout-arrange");
    assert.ok(!code.includes("layout-win32"), "不含 layout-win32");
  });

  test("approvalGatePatchCode：enabled=false → no-op（不注入 patch 主体，恢复 auto-approve）", () => {
    const code = approvalGatePatchCode({ enabled: false });
    assert.ok(code.includes("enabled=false"), "注明禁用原因");
    assert.ok(!code.includes("def _apply_approval_gate"), "不含 patch 主体（no-op 不注入）");
    assert.ok(!code.includes("def _decide"), "不含三态判定函数");
    assert.ok(!code.includes("DeniedOutcome"), "不含 reject 响应构造（no-op）");
    assert.ok(!code.includes("SelectedOutcome"), "不含 approve 响应构造（no-op）");
    assert.ok(!code.includes("bash-gate"), "不含 Bash 门控（no-op）");
  });

  test("approvalGatePatchCode：自定义 layoutPatterns 注入到生成的 Python", () => {
    const custom: Array<[string, string, string]> = [
      [String.raw`\bmy_custom_danger\b`, "自定义危险操作", "custom-1"],
    ];
    const code = approvalGatePatchCode({ layoutPatterns: custom });
    assert.ok(code.includes('"custom-1"'), "自定义 id 内嵌");
    assert.ok(code.includes("自定义危险操作"), "自定义 desc 内嵌");
    assert.ok(code.includes("my_custom_danger"), "自定义 regex 内嵌");
    assert.ok(!code.includes("layout-move"), "默认模式被自定义替换");
  });

  test("approvalGatePatchCode：ACP ToolCallUpdate 字段提取（title/raw_input——2026-08-12 集成验证修复）", () => {
    const code = approvalGatePatchCode();
    // _tool_name 支持 ACP ToolCallUpdate 的 title/raw_input（壳回调收到的是 ACP SDK 对象，无 name/tool 字段）
    assert.ok(code.includes("def _tool_name_from_title"), "含 title 提取辅助函数");
    assert.ok(code.includes("def _tool_name_from_command"), "含 raw_input 提取辅助函数");
    assert.ok(code.includes('getattr(tool_call, "title", None)'), "含 title 属性提取");
    assert.ok(code.includes('getattr(tool_call, "raw_input", None)'), "含 raw_input 属性提取");
    assert.ok(code.includes('"raw_input"'), "含 raw_input dict 提取");
    // _layout_reject 组合 title+name+raw 判定
    assert.ok(code.includes('f"{title} {name} {raw}"'), "布局保护组合判定文本（title+name+raw）");
    // 行为断言：title 前缀提取（防提取逻辑错误——2026-08-12 修复的那类 bug）
    assert.ok(code.includes('for prefix in ("running:", "bash:", "tool:")'), "title 前缀元组（running/bash/tool）");
    assert.ok(code.includes("title.startswith(prefix)"), "title 前缀匹配逻辑");
    assert.ok(code.includes("rest.split()[0]"), "title 前缀后首词提取");
    assert.ok(code.includes("command.strip().split()[0]"), "raw_input 命令首词提取");
  });

  test("approvalGatePatchCode：生成代码无盘符硬编码（no-user-path）", () => {
    const code = approvalGatePatchCode();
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
  if (failed > 0) throw new Error(`approval-gate 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
