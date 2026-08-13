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
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  APPROVAL_GATE_ALLOW_PREFIXES,
  BASH_DANGEROUS,
  BASH_FILE_OPS,
  BASH_TOOL_NAMES,
  LAYOUT_GUARD_PATTERNS,
  approvalGatePatchCode,
  decideApprovalGate,
  decideBashSandbox,
  extractBashCommand,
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

  // ---- decideApprovalGate（Bash 沙箱门控 plan 38：workspace 内文件读写 approve / 其他 reject / 白名单 approve / 其他 pass）----
  test("decideApprovalGate：Bash → 无条件 reject（plan 35 原状；plan 38 沙箱门控废弃——2026-08-13 用户拍板：ACP 审批时点拿不到命令，沙箱判定不可行；大脑文件读写改 cu_save_* 工具面）", () => {
    // 所有 bash 一律 reject（不论命令内容/路径/形态）——工具面限制替代沙箱判定
    const d1 = decideApprovalGate({ tool: "bash", args: "echo hello > notes.md" });
    assert.equal(d1.action, "reject", "workspace 内文件写也 reject（无沙箱放行，plan 40 用 cu_save_*）");
    const d2 = decideApprovalGate({ tool: "bash", args: "echo hello > /tmp/out.txt" });
    assert.equal(d2.action, "reject", "workspace 外路径 reject");
    const d3 = decideApprovalGate({ tool: "bash", args: "npm run build" });
    assert.equal(d3.action, "reject", "非文件操作命令 reject");
    const d4 = decideApprovalGate({ tool: "bash", args: "python -c 'print(1)'" });
    assert.equal(d4.action, "reject", "python 命令 reject");
    const d5 = decideApprovalGate({
      tool: "bash",
      args: JSON.stringify({ command: "echo hi > a.md", timeout: 10 }),
    });
    assert.equal(d5.action, "reject", "JSON command 形态也 reject（不提取命令，直接拒）");
    const d6 = decideApprovalGate({ tool: "bash", args: 'powershell -Command "SetWindowPos(hwnd,0,0)"' });
    assert.equal(d6.action, "reject", "含布局 API 的 bash 也 reject（bash 全拒优先于布局理由）");
    for (const d of [d1, d2, d3, d4, d5, d6]) {
      if (d.action === "reject") {
        assert.ok(!d.reason.includes("bash-sandbox"), `理由不再含沙箱标识（${d.reason}）`);
        assert.ok(d.reason.includes("cu_save_*"), `理由指向 cu_save_* 工具面（${d.reason}）`);
      }
    }
  });

  test("decideApprovalGate：Bash 空命令（无 args）→ reject（无条件，fail-closed）", () => {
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

  // ---- decideBashSandbox（plan 38 沙箱门控纯函数：文件白名单 + 路径 workspace 检查 + fail-closed）----
  const wsRoot = mkdtempSync(join(tmpdir(), "sandbox-test-"));

  test("decideBashSandbox：白名单命令 workspace 内 approve（读写/目录/查找）", () => {
    assert.equal(decideBashSandbox("echo hello > notes.md", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("cat src/a.ts", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("mkdir -p dir/sub", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("rm -rf dist", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("grep foo file.txt", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("sed -i 's/a/b/' file", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("find . -name '*.md'", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("ls -la", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("wc -l src/index.ts", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("touch .mypi/x", wsRoot).action, "approve");
  });

  test("decideBashSandbox：workspace 外路径 reject（绝对路径 / .. 逃逸）", () => {
    const r1 = decideBashSandbox("echo x > /tmp/out", wsRoot);
    assert.equal(r1.action, "reject");
    if (r1.action === "reject") assert.ok(r1.reason.includes("bash-sandbox-path"), `路径逃逸理由（${r1.reason}）`);
    assert.equal(decideBashSandbox("cat /etc/passwd", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("echo x > ../out", wsRoot).action, "reject", ".. 逃逸 reject");
    assert.equal(decideBashSandbox("cp a b && echo x > ../../secret", wsRoot).action, "reject");
  });

  test("decideBashSandbox：非文件操作命令 reject（python/npm/网络/git/node）", () => {
    assert.equal(decideBashSandbox("python -c 'print(1)'", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("npm install", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("curl http://example.com", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("git status", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("node script.js", wsRoot).action, "reject");
  });

  test("decideBashSandbox：危险命令黑名单 reject（即使路径在 workspace 内）", () => {
    const r = decideBashSandbox("dd if=/dev/zero of=x bs=1M count=1", wsRoot);
    assert.equal(r.action, "reject");
    if (r.action === "reject") assert.ok(r.reason.includes("bash-dangerous"), `危险命令理由（${r.reason}）`);
    assert.equal(decideBashSandbox("mkfs /dev/sda", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("shutdown now", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("reboot", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("echo a && dd if=/dev/zero of=x", wsRoot).action, "reject", "组合命令中危险命令 → 全拒");
  });

  test("decideBashSandbox：变量路径 fail-closed reject（$HOME/$VAR 无法 resolve）", () => {
    const r1 = decideBashSandbox("echo x > $HOME/out", wsRoot);
    assert.equal(r1.action, "reject");
    if (r1.action === "reject") assert.ok(r1.reason.includes("bash-sandbox-path"), `变量路径理由（${r1.reason}）`);
    assert.equal(decideBashSandbox('cat "$HOME/foo"', wsRoot).action, "reject");
    assert.equal(decideBashSandbox("echo $VAR > out", wsRoot).action, "reject");
  });

  test("decideBashSandbox：&> 重定向家族 fail-closed reject（审查 🔴-1——曾当位置参数误判 workspace 内）", () => {
    assert.equal(decideBashSandbox("echo hi &>/tmp/x", wsRoot).action, "reject", "&> 写 workspace 外");
    assert.equal(decideBashSandbox("echo hi &>>/tmp/x", wsRoot).action, "reject", "&>> 追加 workspace 外");
    assert.equal(decideBashSandbox("echo hi >&/tmp/x", wsRoot).action, "reject", ">& workspace 外");
  });

  test("decideBashSandbox：~ 波浪线 fail-closed reject（审查 🔴-2——曾当 workspace 内路径放行）", () => {
    assert.equal(decideBashSandbox("echo x > ~/out.txt", wsRoot).action, "reject", "~ 写 HOME");
    assert.equal(decideBashSandbox("cat ~/.ssh/authorized_keys", wsRoot).action, "reject", "~ 读 HOME");
  });

  test("decideBashSandbox：进程替换 <(...) fail-closed reject（审查 🟡-2——任意子命令执行）", () => {
    assert.equal(decideBashSandbox("cat <(echo hi) > out", wsRoot).action, "reject", "进程替换子命令");
    assert.equal(decideBashSandbox("cat out < <(echo hi)", wsRoot).action, "reject", "重定向进程替换");
  });

  test("双端行为等价：生成 patch 的 _bash_sandbox_decide 与 TS decideBashSandbox 用例一致（审查 🟡-1 锁双端）", async () => {
    // 沙箱安全依赖双端一致（TS 判定源 + Python 运行时副本）——行为级断言锁定
    const { execSync } = await import("node:child_process");
    const { writeFileSync } = await import("node:fs");
    const patch = approvalGatePatchCode({ workspaceRoot: wsRoot });
    const cases = [
      "echo hello > notes.md",       // 沙箱内写 → approve
      "cat src/a.ts",                 // 沙箱内读 → approve
      "echo hi &>/tmp/x",            // &> workspace 外 → reject（🔴-1）
      "echo x > ~/out.txt",          // ~ HOME → reject（🔴-2）
      "cat <(echo hi) > out",        // 进程替换 → reject（🟡-2）
      "rm -rf ../x",                 // .. 逃逸 → reject
      "echo $VAR > out",             // 变量 → reject
      "python -c 'print(1)'",        // 非文件操作 → reject
    ];
    const tmpPy = join(tmpdir(), `p38-equi-${Date.now()}.py`);
    writeFileSync(
      tmpPy,
      patch + `\nimport json\nws = ${JSON.stringify(wsRoot)}\nout = [_bash_sandbox_decide(c, ws)[0] for c in ${JSON.stringify(cases)}]\nprint(json.dumps(out))\n`,
    );
    let pyResults: string[] = [];
    try {
      const pyOut = execSync(`python ${tmpPy}`, { encoding: "utf-8", timeout: 15000 }).trim();
      pyResults = JSON.parse(pyOut) as string[];
    } finally {
      rmSync(tmpPy, { force: true });
    }
    const tsResults = cases.map((c) => decideBashSandbox(c, wsRoot).action);
    assert.deepEqual(pyResults, tsResults, "Python 运行时副本与 TS 判定源结果一致");
  });

  test("双端行为等价：真实 ACP 审批流端到端（tool_call 真实形态 → _tool_name → _decide → 响应构造 → pydantic 校验，Bash 全拒 reject 链路 + 白名单 approve 链路各走一遍）", async () => {
    // 2026-08-13 集成验证暴露的两类"patch 真实形态失效"：
    //   ① kimi Bash title 是 "Running: echo ..."（首词=命令本身，非 bash）——旧 _tool_name 提取成
    //      echo/ls → 匹配不上 _BASH_TOOL_NAMES → Bash 分支从未命中 → pass → 壳原生 ask 无人应答 cancelled
    //   ② acp.schema 无 SelectedOutcome → ImportError → dict 兜底缺 AllowedOutcome 必需字段 option_id
    //      → ValidationError → 审批响应无效 → 客户端视作 cancelled（approve 从未成功过）
    // 单测只测分散细节（decide 判定 / 响应构造）抓不到——校验点必须是"一条真实审批流"：
    //   真实形态 tool_call → 提取 → 判定 → 响应构造 → SDK pydantic 可消费。
    //   Bash 全拒（plan 40 工具面限制）→ 两条 Bash 审批流都 reject；白名单 screen_* → approve 链路。
    const { execSync } = await import("node:child_process");
    const { writeFileSync } = await import("node:fs");
    const patch = approvalGatePatchCode({ workspaceRoot: wsRoot });
    const tmpPy = join(tmpdir(), `p38-flow-${Date.now()}.py`);
    writeFileSync(
      tmpPy,
      patch + `\nimport json\nfrom acp.schema import RequestPermissionResponse\n\nclass Opt:\n    option_id = "allow_once"\n\n# 模拟 ACP 审批时点 ToolCallUpdate（DIAG 实证：title='Bash' + raw_input 空——kimi 先问权限后提交命令，\n# 审批时点拿不到命令内容；这正是沙箱判定废弃的根本原因）\ncalls = [\n    {"title": "Bash", "raw_input": {}},\n    {"title": "Bash", "raw_input": {}},\n    {"title": "mcp__screen_tools__screen_perceive", "raw_input": {"target": "screen"}},\n    {"title": "Running: echo hello > notes.md", "raw_input": {"command": "echo hello > notes.md"}},\n]\nout = []\nfor c in calls:\n    name = _tool_name(c)\n    action, reason = _decide(c)\n    if action == "approve":\n        resp = _approve_response([Opt()])\n        validated = RequestPermissionResponse.model_validate(resp.model_dump() if hasattr(resp, "model_dump") else resp)\n        out.append({"name": name, "action": action, "outcome": validated.outcome.outcome, "option_id": getattr(validated.outcome, "option_id", None)})\n    elif action == "reject":\n        resp = _reject_response(reason)\n        validated = RequestPermissionResponse.model_validate(resp.model_dump() if hasattr(resp, "model_dump") else resp)\n        out.append({"name": name, "action": action, "outcome": validated.outcome.outcome, "option_id": getattr(validated.outcome, "option_id", None)})\n    else:\n        out.append({"name": name, "action": action})\nprint(json.dumps(out))\n`,
    );
    let pyOut = "";
    try {
      pyOut = execSync(`python ${tmpPy}`, { encoding: "utf-8", timeout: 15000 }).trim();
    } finally {
      rmSync(tmpPy, { force: true });
    }
    const results = JSON.parse(pyOut) as Array<{
      name: string;
      action: string;
      outcome?: string;
      option_id?: string | null;
    }>;
    assert.equal(results.length, 4, "四条审批流（Bash×2 审批时点 + MCP 白名单 + running: 形态）");
    // Bash 全拒（plan 40）：审批时点形态（title='Bash' + raw 空）也走 reject 完整链路——提取 bash → 判定 reject → DeniedOutcome(cancelled) → SDK 可消费
    assert.equal(results[0].name, "bash", "title 'Bash' 提取工具名 = bash（kimi 审批时点真实形态）");
    assert.equal(results[0].action, "reject", "Bash 无条件 reject（raw 空也拒——不依赖命令内容，沙箱废弃后全拒）");
    assert.equal(results[0].outcome, "cancelled", "reject 响应 outcome = cancelled（ACP 协议判别值，pydantic 校验通过）");
    assert.equal(results[1].name, "bash", "title 'Bash' 提取工具名 = bash");
    assert.equal(results[1].action, "reject", "Bash 无条件 reject（无命令内容也拒——审批时点拿不到命令正是沙箱废弃原因）");
    assert.equal(results[1].outcome, "cancelled", "reject 响应 outcome = cancelled");
    // 白名单 approve 链路（保留 _approve_response 修复锁：AllowedOutcome(selected, option_id) → SDK 可消费）
    assert.equal(results[2].name, "screen_perceive", "MCP 工具 title 'mcp__screen_tools__screen_perceive' 提取末节 tool 名");
    assert.equal(results[2].action, "approve", "白名单 screen_* → approve");
    assert.equal(results[2].outcome, "selected", "approve 响应 outcome = selected（pydantic 校验通过 = SDK 可消费）");
    assert.equal(results[2].option_id, "allow_once", "option_id 从 options 首项取（缺此字段 pydantic ValidationError → 审批无效变 cancelled）");
    // running: 形态（执行后 title，2026-08-13 修复①：running: 前缀 → bash，首词=命令本身非 bash）
    assert.equal(results[3].name, "bash", "title 'Running: echo ...' 提取工具名 = bash（running: 前缀修复）");
    assert.equal(results[3].action, "reject", "running: 形态 Bash 也 reject（全拒）");
    assert.equal(results[3].outcome, "cancelled", "reject 响应 outcome = cancelled");
  });

  test("decideBashSandbox：通配符基座 workspace 内 approve / 基座逃逸 reject", () => {
    assert.equal(decideBashSandbox("rm -rf *.md", wsRoot).action, "approve", "*.md 基座 = 当前目录（workspace）");
    assert.equal(decideBashSandbox("cat src/*.ts", wsRoot).action, "approve", "src/*.ts 基座 = src（workspace 内）");
    assert.equal(decideBashSandbox("rm -rf /tmp/*.md", wsRoot).action, "reject", "绝对路径通配符基座出 workspace");
    assert.equal(decideBashSandbox("rm -rf ../x/*.md", wsRoot).action, "reject", ".. 通配符基座逃逸");
  });

  test("decideBashSandbox：组合命令（&&/;/|/||）逐段全检", () => {
    assert.equal(decideBashSandbox("echo a && cat b.txt", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("echo a; cat b.txt", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("cat a.txt | grep foo", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("cat a.txt || echo b", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("echo a && cat /etc/passwd", wsRoot).action, "reject", "组合命令中一段逃逸 → 全拒");
    assert.equal(decideBashSandbox("echo a | npm run build", wsRoot).action, "reject", "管道一段非文件操作 → 全拒");
  });

  test("decideBashSandbox：重定向路径检查（> >> < 2> 及 fd 重定向跳过）", () => {
    assert.equal(decideBashSandbox("echo x > out.txt", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("echo x >> log.md", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("cat < in.txt", wsRoot).action, "approve");
    assert.equal(decideBashSandbox("echo x 2> err.txt", wsRoot).action, "approve", "2>err.txt 提取 err.txt 检查");
    assert.equal(decideBashSandbox("echo x > /etc/passwd", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("cat < /etc/passwd", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("echo x >> ../log", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("echo x 2>&1 > out.txt", wsRoot).action, "approve", "fd 重定向 2>&1 跳过（非文件路径）");
  });

  test("decideBashSandbox：空命令 / 无有效段 → reject（fail-closed）", () => {
    assert.equal(decideBashSandbox("", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("   ", wsRoot).action, "reject");
    assert.equal(decideBashSandbox(";", wsRoot).action, "reject");
    assert.equal(decideBashSandbox("&&", wsRoot).action, "reject", "只有分隔符无命令");
  });

  test("decideBashSandbox：fileOps/dangerous 可配注入（测试）", () => {
    assert.equal(decideBashSandbox("touch x", wsRoot, { fileOps: ["touch"] }).action, "approve");
    assert.equal(decideBashSandbox("echo x", wsRoot, { fileOps: ["touch"] }).action, "reject", "echo 不在注入白名单");
    assert.equal(decideBashSandbox("echo x", wsRoot, { dangerous: ["echo"] }).action, "reject", "危险黑名单注入生效");
  });

  test("decideBashSandbox：BASH_FILE_OPS / BASH_DANGEROUS 常量内容", () => {
    assert.ok(BASH_FILE_OPS.includes("echo"), "白名单含 echo");
    assert.ok(BASH_FILE_OPS.includes("rm"), "白名单含 rm");
    assert.ok((BASH_DANGEROUS as readonly string[]).includes("dd"), "黑名单含 dd");
    assert.ok(BASH_DANGEROUS.includes("mkfs"), "黑名单含 mkfs");
    assert.ok(!(BASH_FILE_OPS as readonly string[]).includes("dd"), "危险命令不在白名单");
  });

  test("extractBashCommand：命令字符串 / JSON command / 非 command JSON / 空", () => {
    assert.equal(extractBashCommand({ tool: "bash", args: "echo hi" }), "echo hi");
    assert.equal(extractBashCommand({ tool: "bash", args: '{"command":"echo hi","timeout":5}' }), "echo hi");
    assert.equal(extractBashCommand({ tool: "bash", args: '{"x":1}' }), '{"x":1}', "非 command JSON → 原样返回");
    assert.equal(extractBashCommand({ tool: "bash" }), "");
  });

  rmSync(wsRoot, { recursive: true, force: true });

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

  test("approvalGatePatchCode：三态门控关键段（Bash 沙箱 / 白名单 approve / AllowedOutcome）", () => {
    const code = approvalGatePatchCode();
    // Bash 沙箱（plan 38）
    assert.ok(code.includes('_BASH_TOOL_NAMES = ['), "含 Bash 工具名列表");
    assert.ok(code.includes('"bash"'), "含默认 Bash 工具名 bash");
    assert.ok(code.includes("def _bash_sandbox_decide"), "含沙箱判定函数（镜像 TS decideBashSandbox）");
    assert.ok(code.includes("def _bash_command"), "含 Bash 命令提取函数");
    assert.ok(code.includes("bash 非文件操作命令被拒绝"), "含非文件操作 reject 理由");
    assert.ok(code.includes("bash-sandbox"), "含沙箱门控标识 bash-sandbox");
    assert.ok(code.includes("bash-dangerous"), "含危险命令标识 bash-dangerous");
    // 白名单
    assert.ok(code.includes('_ALLOW_PREFIXES = ['), "含白名单前缀列表");
    assert.ok(code.includes('"screen_"'), "含默认白名单前缀 screen_");
    assert.ok(code.includes('action == "approve"'), "三态分发含 approve 分支");
    assert.ok(code.includes('action == "reject"'), "三态分发含 reject 分支");
    // approve 响应（2026-08-13 验收 7 修正：acp.schema 无 SelectedOutcome——
    // 用 AllowedOutcome(outcome=selected, option_id)——SDK 原生同款，缺 option_id 会 ValidationError）
    assert.ok(code.includes("AllowedOutcome(outcome=\"selected\", option_id=option_id)"), "approve 响应用 AllowedOutcome(selected, option_id)");
    assert.ok(code.includes("def _approve_response(options=None)"), "含 approve 响应构造函数（接收 options 取 option_id）");
    assert.ok(code.includes("_approve_response(options)"), "approve 分支传 options");
    // 三态判定函数（布局 → Bash 沙箱 → 白名单 → pass）
    assert.ok(code.includes("def _decide(tool_call)"), "含三态判定函数 _decide");
    assert.ok(code.includes('return ("pass", None)'), "含 pass 兜底分支");
    assert.ok(code.includes('return ("approve", None)'), "含 approve 分支");
    assert.ok(code.includes('return ("reject", reason)'), "含 reject 分支");
  });

  test("approvalGatePatchCode：Bash 沙箱数据内嵌（fileOps/dangerous/workspaceRoot——方案 A 生成）", () => {
    const ws = join("workspace", "root");
    const code = approvalGatePatchCode({ workspaceRoot: ws });
    assert.ok(code.includes("_BASH_FILE_OPS = ["), "含文件操作白名单列表");
    assert.ok(code.includes("_BASH_DANGEROUS = ["), "含危险黑名单列表");
    assert.ok(code.includes('"echo"'), "白名单默认含 echo");
    assert.ok(code.includes('"dd"'), "黑名单默认含 dd");
    assert.ok(code.includes(`_WORKSPACE_ROOT = "${ws.replace(/\\/g, "\\\\")}"`), "workspaceRoot 生成时内嵌（pyStr 转义）");
    // 自定义注入
    const custom = approvalGatePatchCode({
      workspaceRoot: join("x", "y"),
      fileOps: ["touch", "echo"],
      dangerous: ["mkfs"],
    });
    assert.ok(custom.includes("_BASH_FILE_OPS = ["), "自定义白名单列表");
    assert.ok(custom.includes('"touch"'), "自定义白名单含 touch");
    assert.ok(!custom.includes('"rm"'), "自定义白名单不含默认 rm");
    assert.ok(custom.includes('"mkfs"'), "自定义黑名单含 mkfs");
    assert.ok(custom.includes('_WORKSPACE_ROOT = "x\\\\y"'), "自定义 workspaceRoot 内嵌（pyStr 转义）");
  });

  test("approvalGatePatchCode：Bash 全拒分支（plan 40 工具面限制——不再沙箱判定）", () => {
    const code = approvalGatePatchCode();
    // Bash 无条件 reject（plan 38 沙箱废弃：_bash_sandbox_decide 不再被 _decide 调用）
    assert.ok(code.includes('Bash 被拒绝（大脑文件读写用 cu_save_* 工具面，plan 40）'), "Bash 全拒文案（指向 cu_save_* 工具面）");
    assert.ok(code.includes("if name in _BASH_TOOL_NAMES:"), "_decide 含 Bash 工具名分支");
    assert.ok(!code.includes("_bash_sandbox_decide(cmd, _WORKSPACE_ROOT)"), "不再沙箱判定（沙箱机制废弃）");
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
    assert.ok(!code.includes("def _bash_sandbox_decide"), "不含沙箱判定函数（no-op）");
    assert.ok(!code.includes("DeniedOutcome"), "不含 reject 响应构造（no-op）");
    assert.ok(!code.includes("AllowedOutcome"), "不含 approve 响应构造（no-op）");
    assert.ok(!code.includes("bash-sandbox"), "不含 Bash 沙箱门控（no-op）");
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
    // 2026-08-13 plan 38 验收 7 实测修正：kimi Bash 工具 title 是 "Running: echo ..."（首词=命令本身），
    // "running:" 前缀 → 返回 "bash"（此前假设首词是 bash 导致 Bash 分支从未命中 → 壳原生 ask 无人应答）
    assert.ok(code.includes('if title.startswith("running:"):'), "running: 前缀 → bash（kimi 真实形态）");
    assert.ok(code.includes('return "bash"'), "running: 前缀返回 bash");
    assert.ok(code.includes('for prefix in ("bash:", "tool:"):'), "title 前缀元组（bash/tool）");
    assert.ok(code.includes("title.startswith(prefix)"), "title 前缀匹配逻辑");
    assert.ok(code.includes("rest.split()[0]"), "title 前缀后首词提取");
    assert.ok(code.includes("command.strip().split()[0]"), "raw_input 命令首词提取");
  });

  test("approvalGatePatchCode：生成代码无盘符硬编码（no-user-path——传逻辑路径 workspaceRoot 不引入盘符）", () => {
    const code = approvalGatePatchCode({ workspaceRoot: join("workspace", "root") });
    assert.equal(/\b[A-Za-z]:[\\/]/.test(code), false, "无盘符路径");
    assert.ok(code.includes('_WORKSPACE_ROOT = "workspace\\\\root"'), "逻辑路径内嵌无盘符");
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
