// =============================================================================
// approval-gate.ts — 壳侧审批门控（openhands-client 消费层：审批决策业务定义）
// 归属：openhands-client（`src/openhands-client/`）= agent 消费层（术语表：消费壳
//   接口 + 状态翻译 + **审批决策**）——本模块定义"审批决策"（Bash/白名单/布局保护
//   三态门控判定 + 生成给 agent-server 的 monkey-patch 指令字符串）。**ACP 协议
//   wire 细节由 agent-server 壳内处理（request_permission 回调在 _OpenHandsACPBridge），
//   不暴露到消费层**——消费层不直接调 ACP，只生成 patch 指令交给编排层注入。
// 机制：每次工具执行前**程序化判定**（非主 agent/LLM 自觉）——大脑/小脑（kimi
//   acp 子进程）调工具 → kimi 权限门（manual → fallback-ask）→ ACP
//   request_permission → **壳 _OpenHandsACPBridge.request_permission 回调（决策端，
//   当前 auto-approve）**。本模块定义门控判定（约束 3 Bash 门控，plan 35 → plan 38 沙箱
//   门控已废弃（2026-08-13，审批时点拿不到命令不可行）→ Bash 全拒 + cu_save_* 工具面）：
//     - 观测面板保护命中（LAYOUT_GUARD_PATTERNS）→ reject（拒绝执行）
//     - Bash 工具 → 无条件 reject（大脑文件读写用 cu_save_* 工具面，plan 40）
//     - 白名单工具（screen_* MCP 等）→ approve（程序化秒批，不卡审批）
//     - 其他 → 调原方法放行
// 本模块是**纯定义**（判定函数 + monkey-patch 指令字符串），不改 openhands-sdk
//   源码、不注入运行时——注入由 service-manager 的 agent-server def 包装落地
//   （生成 wrapper + patch 文件，plan 35）。参考源 = MYPI_REF
//   （壳 _OpenHandsACPBridge.request_permission，acp_agent.py）。
// 曾用名：acp-hook（2026-08-12 改名，术语表登记）。
// 依赖方向：零业务模块依赖（纯函数 + 字符串生成）；无盘符硬编码。
// =============================================================================

import path from "node:path";

/** 审批门控选项（对齐 spec 接口定义） */
export interface ApprovalGateOptions {
  /** 布局保护规则（[regex, desc, id]——复用归档 LAYOUT_GUARD_PATTERNS 模式） */
  layoutPatterns?: Array<[string, string, string]>;
  /** Bash 工具名（默认 ["bash"]——kimi 内置 Bash 工具；tool 名恒小写） */
  bashToolNames?: string[];
  /** 白名单工具名前缀（默认 ["screen_"]——小脑 screen_* MCP 工具，程序化秒批不卡审批） */
  allowPrefixes?: string[];
  /** Bash 沙箱 workspaceRoot（patch 生成时内嵌——默认 env OH_PROJECT_ROOT ?? process.cwd()） */
  workspaceRoot?: string;
  /** Bash 沙箱白名单/黑名单可配（patch 生成时内嵌；默认 BASH_FILE_OPS / BASH_DANGEROUS） */
  fileOps?: readonly string[];
  dangerous?: readonly string[];
  /** 开关（默认 true；false = 生成的 patch 为 no-op，恢复壳原生 auto-approve） */
  enabled?: boolean;
}

/** Bash 工具名（kimi 内置 Bash 工具；门控目标——Bash → reject，无脚本捷径） */
export const BASH_TOOL_NAMES = ["bash"] as const;

/** 白名单工具名前缀（默认 screen_*——小脑正常屏幕操作工具，程序化秒批；
 *  窗口移动类（screen_window_move/screen_layout_windows）已从布局保护移除（plan 36
 *  决策 5：小脑可执行，决策归 workflow）——不再被保护拒绝，按白名单秒批。 */
export const APPROVAL_GATE_ALLOW_PREFIXES = ["screen_"] as const;

/** 门控决策（三态）：reject（拒绝，kimi 不执行）/ approve（白名单秒批）/
 *  pass（未命中任何规则——调原方法放行，壳原生 auto-approve） */
export type ApprovalGateDecision =
  | { action: "reject"; reason: string }
  | { action: "approve" }
  | { action: "pass" };

/** decideApprovalGate 选项（默认 = 全局常量；测试注入自定义） */
export interface DecideApprovalGateOptions {
  layoutPatterns?: Array<[string, string, string]>;
  bashToolNames?: string[];
  allowPrefixes?: string[];
  /** Bash 沙箱 workspaceRoot（默认 env OH_PROJECT_ROOT ?? process.cwd()） */
  workspaceRoot?: string;
  /** Bash 沙箱白名单/黑名单可配（测试注入；默认 BASH_FILE_OPS / BASH_DANGEROUS） */
  bashFileOps?: readonly string[];
  bashDangerous?: readonly string[];
}

// ---------------------------------------------------------------------------
// 沙箱门控（plan 38：Bash 从无条件 reject → workspace 内文件读写放行）
// 确定性工程：文件操作白名单 + 路径 workspace 检查 + fail-closed（无法解析 reject）
// ---------------------------------------------------------------------------

/** 文件操作命令白名单（命令名——bash 子命令首词；不在白名单的命令 → reject 非文件操作） */
export const BASH_FILE_OPS = [
  "echo", "printf", "cat", "tee", "touch", "mkdir", "mv", "cp", "rm",
  "ls", "head", "tail", "wc", "grep", "sed", "find", "chmod", "chown",
] as const;

/** 危险命令黑名单（绝对禁止——即使路径在 workspace 内也 reject） */
export const BASH_DANGEROUS = ["mkfs", "format", "shutdown", "reboot", "dd"] as const;

/** Bash 沙箱判定选项（workspaceRoot 注入 + 白名单可配——测试注入） */
export interface BashSandboxOptions {
  workspaceRoot: string;
  fileOps?: readonly string[];
  dangerous?: readonly string[];
}

/** fd 重定向 token（2>&1 / 1 / &1——非文件路径） */
const FD_REDIRECT_RE = /^\d*&?\d*$/;

/** 重定向前缀（> / >> / < / 2> / 2>&1 / &> / &>> / >&——匹配后取剩余路径部分；
 *   &> 家族（审查 🔴-1：&>/tmp/x 曾落入位置参数误判 workspace 内） */
const REDIRECT_RE = /^(?:\d+)?[&<>]+/;

/** 通配符字符（* ? [——取基座目录解析） */
const GLOB_CHARS_RE = /[*?[]/;

/** 拆分组合命令（&& / || / | / ; 分隔子命令——逐段全检） */
function splitBashSegments(command: string): string[] {
  return command
    .split(/\s*(?:&&|\|\||\||;)\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 剥外层引号（"..." / '...'，支持嵌套剥多层） */
function stripQuotes(token: string): string {
  let t = token.trim();
  while (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
  ) {
    t = t.slice(1, -1).trim();
  }
  return t;
}

/** 提取候选路径 token（重定向 > >> < 2> 后 + 位置参数；跳过选项 / fd 重定向） */
function extractPathCandidates(tokens: string[]): string[] {
  const candidates: string[] = [];
  for (const tok of tokens.slice(1)) {
    if (FD_REDIRECT_RE.test(tok)) continue; // fd 重定向（2>&1 等）非文件路径
    const rm = REDIRECT_RE.exec(tok);
    if (rm) {
      const rest = tok.slice(rm[0].length);
      if (rest.length > 0) candidates.push(rest); // >out.txt → out.txt
      continue;
    }
    if (tok.startsWith("-") && tok !== "-") continue; // 选项（-r/--force；单独 "-" = stdin 位置参数）
    candidates.push(tok);
  }
  return candidates;
}

/** 候选路径 → 归一化绝对路径（相对 workspace 解析）；无法解析 → null（fail-closed） */
function resolveSandboxPath(token: string, workspaceRoot: string): string | null {
  const p = stripQuotes(token);
  if (p.length === 0) return null;
  if (p.includes("$") || p.includes("`")) return null; // 变量/命令替换无法解析（fail-closed）
  if (p.startsWith("~")) return null; // ~ 波浪线展开（HOME——审查 🔴-2：曾当 workspace 内路径放行，fail-closed）
  if (p.startsWith("(")) return null; // 进程替换 <(...)/>(...)（审查 🟡-2：rest 以 ( 开头 = 括号内任意子命令执行，fail-closed）
  let target = p;
  const globIdx = p.search(GLOB_CHARS_RE);
  if (globIdx >= 0) {
    // 通配符：取基座目录（通配符前的目录部分）——*.md → 当前目录；sub/*.md → sub
    const base = p.slice(0, globIdx);
    const slashIdx = base.lastIndexOf("/");
    target = slashIdx >= 0 ? base.slice(0, slashIdx) || "." : ".";
  }
  return path.normalize(path.resolve(workspaceRoot, target));
}

/** 归一化前缀检查（Windows 大小写不敏感；root + sep 防根前缀误匹配同前缀兄弟目录） */
function isWithinWorkspace(resolved: string, workspaceRoot: string): boolean {
  const root = path.normalize(workspaceRoot);
  const r = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  const rt = process.platform === "win32" ? root.toLowerCase() : root;
  return r === rt || r.startsWith(rt + path.sep);
}

/**
 * Bash 沙箱判定（纯函数，plan 38）：只放行"对 workspace 内文件读写"的 bash，其他 reject（fail-closed）。
 * 判定流程（确定性工程——程序化强制，非 LLM 自觉）：
 *   ① 拆分组合命令（&& / || / | / ; 分隔子命令）——逐段全检（任一不满足 → reject）
 *   ② 每段：
 *      a. 命令名 ∈ 文件操作白名单（BASH_FILE_OPS）；命中危险黑名单（BASH_DANGEROUS）→ reject
 *      b. 提取候选路径 token（重定向 > >> < 2> 后 + 命令参数）→ resolve → 必须在 workspace 前缀内
 *   ③ 全部满足 → approve；任一不满足 / 无法解析 → reject（fail-closed——沙箱是安全底座，漏判代价 > 误拦）
 * 判定边界：通配符（*.md）取基座目录检查（基座在 workspace 内 → 允许）；变量路径（$HOME/$VAR）
 *   无法 resolve → fail-closed reject；非文件操作（python -c / npm / 网络）不在白名单 → reject；
 *   危险命令即使路径在 workspace 内 → reject；`..` 逃逸 resolve 后出 workspace → reject。
 * kimi bash 前提（源码取证）：命令执行 = cd <cwd> && <command>（cwd = workspace）——相对路径默认在沙箱内。
 */
export function decideBashSandbox(
  command: string,
  workspaceRoot: string,
  opts: Pick<BashSandboxOptions, "fileOps" | "dangerous"> = {},
): { action: "approve" } | { action: "reject"; reason: string } {
  const fileOps = opts.fileOps ?? BASH_FILE_OPS;
  const dangerous = opts.dangerous ?? BASH_DANGEROUS;
  const segments = splitBashSegments(command ?? "");
  if (segments.length === 0) {
    return { action: "reject", reason: "bash 命令为空（fail-closed）（bash-sandbox）" };
  }
  for (const seg of segments) {
    const tokens = seg.split(/\s+/);
    const cmd = tokens[0];
    if (dangerous.includes(cmd)) {
      return { action: "reject", reason: `bash 危险命令被拒绝（${cmd}）（bash-dangerous）` };
    }
    if (!fileOps.includes(cmd)) {
      return { action: "reject", reason: `bash 非文件操作命令被拒绝（${cmd}）（bash-sandbox）` };
    }
    for (const cand of extractPathCandidates(tokens)) {
      const resolved = resolveSandboxPath(cand, workspaceRoot);
      if (resolved === null) {
        return { action: "reject", reason: `bash 路径无法解析被拒绝（${cand}）（bash-sandbox-path）` };
      }
      if (!isWithinWorkspace(resolved, workspaceRoot)) {
        return { action: "reject", reason: `bash 路径超出工作区被拒绝（${cand}）（bash-sandbox-path）` };
      }
    }
  }
  return { action: "approve" };
}

/**
 * 提取 Bash 完整命令（tool_call → 命令字符串）。形态：
 *   - args 直接为命令字符串（"echo hi"）——kimi Bash 工具 args
 *   - args 为 JSON 对象（{"command": "..."}）——取 command 字段
 * 注：ACP 形态下壳回调收到 ToolCallUpdate（title/raw_input），TS 侧 decideApprovalGate
 *   主要消费 args；title/raw_input 提取由 Python patch 侧 _bash_command 承担（同源逻辑）。
 */
export function extractBashCommand(toolCall: { tool: string; args?: string }): string {
  const raw = (toolCall.args ?? "").trim();
  if (raw.length === 0) return "";
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { command?: unknown };
      if (typeof parsed.command === "string") return parsed.command.trim();
    } catch {
      // 非 JSON → 原样返回
    }
  }
  return raw;
}

/** 布局保护模式（仅观测面板——窗口移动类已移除，plan 36 决策 5：小脑可执行，
 *  决策归 workflow，不做状态化门控）。匹配语义：tool 名 + 参数文本上的有界正则
 *  （\b 锚定），避免 `.*X.*` 过度宽松误拦。 */
export const LAYOUT_GUARD_PATTERNS: Array<[string, string, string]> = [
  [String.raw`\bbrain-dashboard\b`, "观测面板操作（干扰观测）", "layout-observe"],
];

/**
 * guardrail 判定（纯函数）：tool_call 是否命中布局保护规则。
 * - tool 名 + args 拼接后逐一匹配 layoutPatterns 正则（new RegExp(re)），
 *   命中返回 `${desc}（${id}）`（reject 理由）；未命中返回 null（放行）。
 * - 正则编译失败跳过（不抛——坏规则不阻断其他规则判定，也不误拦正常工具）。
 * - 大小写敏感（对齐归档模式：SetWindowPos/MoveWindow 是精确 API 名，tool 名恒小写）。
 */
export function guardrailDecision(
  toolCall: { tool: string; args?: string },
  layoutPatterns: Array<[string, string, string]> = LAYOUT_GUARD_PATTERNS,
): string | null {
  const text = toolCall.args ? `${toolCall.tool} ${toolCall.args}` : toolCall.tool;
  for (const [re, desc, id] of layoutPatterns) {
    let regex: RegExp;
    try {
      regex = new RegExp(re);
    } catch {
      continue; // 正则编译失败跳过（不抛）
    }
    if (regex.test(text)) {
      return `${desc}（${id}）`;
    }
  }
  return null;
}

/**
 * 门控决策（三态，约束 3 Bash 门控——plan 35 → plan 38 沙箱门控已废弃（2026-08-13，
 * 审批时点 tool_call 无命令内容不可行）→ Bash 全拒）。判定顺序（优先级从高到低）：
 *   1. 观测面板保护命中（guardrailDecision）→ reject（观测面板干扰观测，最严格）
 *   2. Bash 工具名匹配 → 无条件 reject（大脑文件读写用 cu_save_* 工具面，plan 40）
 *   3. 白名单前缀匹配 → approve（程序化秒批，不卡正常 screen_* 操作审批）
 *   4. 其他 → pass（调原方法放行，壳原生 auto-approve）
 * - tool 名大小写不敏感（kimi tool 名恒小写，防御性 toLowerCase——对齐 guardrailDecision
 *   的精确匹配语义：布局模式本身大小写敏感，tool 名层不敏感）。
 * - 窗口移动类已移除保护（plan 36 决策 5）——screen_window_move/screen_layout_windows
 *   按白名单 approve（小脑可执行，布局决策归 workflow）。
 */
export function decideApprovalGate(
  toolCall: { tool: string; args?: string },
  opts: DecideApprovalGateOptions = {},
): ApprovalGateDecision {
  // 1 布局保护（默认 LAYOUT_GUARD_PATTERNS）
  const reason = guardrailDecision(toolCall, opts.layoutPatterns);
  if (reason !== null) return { action: "reject", reason };
  // 2 Bash → 无条件 reject（plan 35 原状；plan 38 沙箱门控已废弃——2026-08-13 用户拍板：
  //   ACP 审批时点 tool_call 无命令内容（title='Bash'、raw_input 空），沙箱路径判定拿不到命令
  //   不可行；大脑文件读写改由 plan 40 cu_save_* 工具面承接，bash 保持全拒）
  const name = (toolCall.tool ?? "").trim().toLowerCase();
  const bashNames = opts.bashToolNames ?? [...BASH_TOOL_NAMES];
  if (bashNames.includes(name)) {
    return { action: "reject", reason: "Bash 被拒绝（大脑文件读写用 cu_save_* 工具面，plan 40）" };
  }
  // 3 白名单前缀 → approve
  const allowPrefixes = opts.allowPrefixes ?? [...APPROVAL_GATE_ALLOW_PREFIXES];
  if (allowPrefixes.some((p) => name.startsWith(p.toLowerCase()))) {
    return { action: "approve" };
  }
  // 4 其他 → pass
  return { action: "pass" };
}

// ---------------------------------------------------------------------------
// approvalGatePatchCode —— monkey-patch 指令（Python 代码字符串）
// ---------------------------------------------------------------------------

/** JS 字符串 → Python 双引号字符串字面量（转义反斜杠/引号/换行） */
function pyStr(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

/** 生成 Python 模式列表源码（[regex, desc, id] tuple 数组） */
function pyPatterns(patterns: Array<[string, string, string]>): string {
  return patterns
    .map(([re, desc, id]) => `    ("${pyStr(re)}", "${pyStr(desc)}", "${pyStr(id)}"),`)
    .join("\n");
}

/** 生成 Python 字符串列表源码（Bash 工具名 / 白名单前缀 / 沙箱白名单黑名单） */
function pyStrList(items: readonly string[]): string {
  return items.map((s) => `    "${pyStr(s)}",`).join("\n");
}

/** 无盘符/无 `${` 注入风险的 Python 代码段（三态门控判定 + monkey-patch 主体） */
const _PATCH_BODY_TEMPLATE = (
  patterns: Array<[string, string, string]>,
  bashNames: string[],
  allowPrefixes: string[],
  fileOps: readonly string[],
  dangerous: readonly string[],
  workspaceRoot: string,
) => `import logging
import os as _os
import re as _re

_LOG = logging.getLogger("approval_gate")

# 布局保护模式（[regex, desc, id]——与 TS 侧 guardrailDecision 同源，生成时内嵌）
_LAYOUT_GUARD_PATTERNS = [
${pyPatterns(patterns)}
]

# Bash 工具名（与 TS 侧 BASH_TOOL_NAMES 同源——Bash → 沙箱判定，plan 38）
_BASH_TOOL_NAMES = [
${pyStrList(bashNames)}
]

# 白名单工具名前缀（与 TS 侧 APPROVAL_GATE_ALLOW_PREFIXES 同源——screen_* 程序化秒批；
# 窗口移动类已移除保护（plan 36 决策 5）——screen_window_move 等按白名单 approve）
_ALLOW_PREFIXES = [
${pyStrList(allowPrefixes)}
]

# Bash 沙箱（plan 38——与 TS 侧 BASH_FILE_OPS / BASH_DANGEROUS 同源，生成时内嵌数据）
# 文件操作白名单（命令名——不在白名单的命令 → reject 非文件操作）
_BASH_FILE_OPS = [
${pyStrList(fileOps)}
]

# 危险命令黑名单（绝对禁止——即使路径在 workspace 内也 reject）
_BASH_DANGEROUS = [
${pyStrList(dangerous)}
]

# 沙箱根（workspaceRoot——与 TS decideApprovalGate 的 workspaceRoot 同源，生成时内嵌）
_WORKSPACE_ROOT = "${pyStr(workspaceRoot)}"

_FD_REDIRECT_RE = _re.compile(r"^\\d*&?\\d*$")
_REDIRECT_RE = _re.compile(r"^(?:\\d+)?[&<>]+")
_GLOB_CHARS_RE = _re.compile(r"[*?[]")

_PATCH_MARKER = "_approval_gate_patched"


def _tool_name(tool_call):
    """提取 tool 名（dict / 对象双形态；小写归一）。
    ACP ToolCallUpdate 无 name/tool 字段——工具名在 title（2026-08-13 修正：kimi Bash 工具
    title 是 "Running: echo ..."——首词是命令本身 echo/ls 非 bash；MCP 工具 title 是
    "mcp__screen_tools__screen_act"——提取末节 tool 名）或 raw_input（command）；
    壳回调收到的是 ACP SDK ToolCallUpdate 对象。"""
    if tool_call is None:
        return ""
    if isinstance(tool_call, dict):
        name = str(tool_call.get("name") or tool_call.get("tool") or "").lower()
        if name:
            return name
        title = str(tool_call.get("title") or "").lower()
        if title:
            return _tool_name_from_title(title)
        raw = str(tool_call.get("raw_input") or tool_call.get("rawInput") or "").lower()
        if raw:
            return _tool_name_from_command(raw)
        return ""
    name = str(getattr(tool_call, "name", None) or getattr(tool_call, "tool", None) or "").lower()
    if name:
        return name
    title = str(getattr(tool_call, "title", None) or "").lower()
    if title:
        return _tool_name_from_title(title)
    raw = str(getattr(tool_call, "raw_input", None) or getattr(tool_call, "rawInput", None) or "").lower()
    if raw:
        return _tool_name_from_command(raw)
    return ""


def _tool_name_from_title(title):
    """title 形态（2026-08-13 集成验证实测修正——plan 38 验收 7 暴露）：
    - kimi Bash 工具 title 是 "Running: echo ..."——**前缀是 Running:，首词是命令本身
      （echo/ls/cat），不是 bash**（此前假设 "Running: bash -c ..." 首词 bash 是错的，
      导致 Bash 分支从未命中 → pass → 壳原生 ask → 无人应答 cancelled）
    - MCP 工具 title 是 "mcp__server__tool"（如 mcp__screen_tools__screen_act）——**提取末节
      tool 名**（白名单前缀 screen_ 匹配 tool 节，mcp__ 前缀本身匹配不上——2026-08-13 实测暴露，
      此前白名单 approve 从未对 MCP 工具生效过，pass → 壳原生 auto-approve 掩盖）
    - 其他工具 title 是 "Reading ..."/"Writing ..."/"Searching ..."（工具名 + 动作）
    → "running:" 前缀 → 返回 "bash"；"mcp__" 前缀 → 取末节（tool 名）；其余前缀取首词。"""
    if title.startswith("running:"):
        return "bash"
    if title.startswith("mcp__"):
        parts = title.split("__")
        return parts[-1] if len(parts) >= 2 else ""
    for prefix in ("bash:", "tool:"):
        if title.startswith(prefix):
            rest = title[len(prefix):].strip()
            return rest.split()[0] if rest else ""
    # 无前缀：整个 title 首词
    return title.split()[0] if title else ""


def _tool_name_from_command(command):
    """raw_input 形态 "echo foo" / "bash -c ..." ——命令首词。"""
    return command.strip().split()[0] if command.strip() else ""


def _layout_reject(tool_call):
    """布局保护命中 → reject 理由；否则 None（镜像 TS guardrailDecision）。
    组合判定文本 = tool 名（title 提取）+ 原始输入（raw_input/arguments/args）——ACP
    ToolCallUpdate 用 title/raw_input，dict 形态兼容 name/arguments。"""
    if tool_call is None:
        return None
    name = _tool_name(tool_call)
    if isinstance(tool_call, dict):
        raw = str(tool_call.get("raw_input") or tool_call.get("rawInput") or tool_call.get("arguments") or tool_call.get("args") or "")
        title = str(tool_call.get("title") or "")
    else:
        raw = str(getattr(tool_call, "raw_input", None) or getattr(tool_call, "rawInput", None) or getattr(tool_call, "arguments", None) or getattr(tool_call, "args", None) or "")
        title = str(getattr(tool_call, "title", None) or "")
    text = f"{title} {name} {raw}" if (title or raw) else f"{name}"
    for pattern, desc, pid in _LAYOUT_GUARD_PATTERNS:
        try:
            if _re.search(pattern, text):
                return f"{desc}（{pid}）"
        except _re.error:
            # 正则编译失败跳过（不抛，对齐 TS guardrailDecision）
            continue
    return None


def _bash_command(tool_call):
    """提取 Bash 完整命令（镜像 TS extractBashCommand）：raw_input/arguments/args 的 command 字段
    → 字符串参数 → title 兜底。ACP ToolCallUpdate 形态：raw_input.command（dict 兼容 arguments/args/command）。"""
    if tool_call is None:
        return ""
    if isinstance(tool_call, dict):
        raw = tool_call.get("raw_input") or tool_call.get("rawInput")
        if isinstance(raw, dict) and raw.get("command"):
            return str(raw["command"])
        for key in ("arguments", "args", "command"):
            val = tool_call.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
            if isinstance(val, dict) and val.get("command"):
                return str(val["command"])
        return _bash_command_from_title(str(tool_call.get("title") or ""))
    raw = getattr(tool_call, "raw_input", None)
    if isinstance(raw, dict) and raw.get("command"):
        return str(raw["command"])
    cmd_attr = getattr(raw, "command", None) if raw is not None else None
    if cmd_attr:
        return str(cmd_attr)
    for attr in ("arguments", "args", "command"):
        val = getattr(tool_call, attr, None)
        if isinstance(val, str) and val.strip():
            return val.strip()
        if isinstance(val, dict) and val.get("command"):
            return str(val["command"])
    return _bash_command_from_title(str(getattr(tool_call, "title", None) or ""))


def _bash_command_from_title(title):
    """title 形态 "Running: bash -c <command>" → 提取 -c 后命令；无 -c → 去前缀取余。"""
    text = str(title or "").strip()
    for prefix in ("running:", "bash:", "tool:"):
        if text.lower().startswith(prefix):
            text = text[len(prefix):].strip()
            break
    m = _re.match(r"^bash(?:\s+(?:-c|--command))?\s*", text, _re.S)
    if m:
        text = text[m.end():].strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "'\\\"":
        text = text[1:-1].strip()
    return text


def _bash_path_candidates(tokens):
    """提取候选路径 token（镜像 TS extractPathCandidates）：重定向（> >> < 2>）后 + 位置参数（跳过选项 / fd 重定向）。"""
    candidates = []
    for tok in tokens:
        if _FD_REDIRECT_RE.match(tok):
            continue
        m = _REDIRECT_RE.match(tok)
        if m:
            rest = tok[m.end():]
            if rest:
                candidates.append(rest)
            continue
        if tok.startswith("-") and tok != "-":
            continue
        candidates.append(tok)
    return candidates


def _resolve_sandbox_path(cand, workspace_root):
    """候选路径 → 归一化绝对路径（相对 workspace 解析）；无法解析 → None（fail-closed）。"""
    p = str(cand).strip()
    while len(p) >= 2 and p[0] == p[-1] and p[0] in "'\\\"":
        p = p[1:-1].strip()
    if not p:
        return None
    if "$" in p or "\`" in p:
        return None
    if p.startswith("~"):
        return None  # ~ 波浪线展开（HOME——与 TS 侧一致 fail-closed）
    if p.startswith("("):
        return None  # 进程替换 <(...)/>(...)（与 TS 侧一致 fail-closed）
    glob_m = _GLOB_CHARS_RE.search(p)
    if glob_m:
        base = p[:glob_m.start()]
        slash = base.rfind("/")
        if slash >= 0:
            base = base[:slash] or "."
        else:
            base = "."
        p = base
    if _os.path.isabs(p):
        resolved = _os.path.abspath(p)
    else:
        resolved = _os.path.abspath(_os.path.join(workspace_root, p))
    return _os.path.normpath(resolved).lower()


def _bash_sandbox_decide(command, workspace_root):
    """镜像 TS decideBashSandbox：拆分 → 逐段（命令名白名单/危险黑名单 + 路径 workspace 检查）→ fail-closed。
    返回 (action, reason)：("approve", None) / ("reject", 理由)。"""
    if command is None:
        return ("reject", "bash 命令为空（fail-closed）（bash-sandbox）")
    segments = [s.strip() for s in _re.split(r"\\s*(?:&&|\\|\\||;)\\s*", str(command))]
    segments = [s for s in segments if s]
    if not segments:
        return ("reject", "bash 命令为空（fail-closed）（bash-sandbox）")
    root_norm = _os.path.normpath(workspace_root).lower()
    for seg in segments:
        tokens = seg.split()
        cmd = tokens[0]
        if cmd in _BASH_DANGEROUS:
            return ("reject", "bash 危险命令被拒绝（%s）（bash-dangerous）" % cmd)
        if cmd not in _BASH_FILE_OPS:
            return ("reject", "bash 非文件操作命令被拒绝（%s）（bash-sandbox）" % cmd)
        for cand in _bash_path_candidates(tokens[1:]):
            resolved = _resolve_sandbox_path(cand, workspace_root)
            if resolved is None:
                return ("reject", "bash 路径无法解析被拒绝（%s）（bash-sandbox-path）" % cand)
            if resolved != root_norm and not resolved.startswith(root_norm + _os.sep):
                return ("reject", "bash 路径超出工作区被拒绝（%s）（bash-sandbox-path）" % cand)
    return ("approve", None)


def _decide(tool_call):
    """三态门控判定（镜像 TS decideApprovalGate，判定顺序：观测面板保护 → Bash 沙箱 → 白名单 → pass）。
    返回 (action, reason)：("reject", 理由) / ("approve", None) / ("pass", None)。"""
    # 1 观测面板保护（最严格——干扰观测仍拒）
    reason = _layout_reject(tool_call)
    if reason is not None:
        return ("reject", reason)
    name = _tool_name(tool_call)
    # 2 Bash → 无条件 reject（plan 35 原状；plan 38 沙箱门控已废弃——2026-08-13 用户拍板：
    #   ACP 审批时点 tool_call 无命令内容（title='Bash'、raw_input 空），沙箱路径判定拿不到命令
    #   不可行；大脑文件读写改由 plan 40 cu_save_* 工具面承接，bash 保持全拒）
    if name in _BASH_TOOL_NAMES:
        return ("reject", "Bash 被拒绝（大脑文件读写用 cu_save_* 工具面，plan 40）")
    # 3 白名单前缀 → approve（程序化秒批）
    for prefix in _ALLOW_PREFIXES:
        if name.startswith(prefix.lower()):
            return ("approve", None)
    # 4 其他 → pass（调原方法，壳原生 auto-approve）
    return ("pass", None)


def _reject_response(reason):
    """构造 reject 响应（RequestPermissionResponse + outcome=DeniedOutcome(cancelled)）。
    ACP 协议 outcome 判别值 ∈ [selected, cancelled]——没有 rejected（09 审查 🔴-1
    实测确认：扁平 outcome=rejected 抛 ValidationError）。拒绝理由无法入协议字段，记日志。
    壳类型导入失败 → 协议等价 dict 兜底（嵌套 outcome）。"""
    try:
        from acp.schema import DeniedOutcome, RequestPermissionResponse
        return RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))
    except Exception:
        return {"outcome": {"outcome": "cancelled"}}


def _approve_response(options=None):
    """构造 approve 响应（RequestPermissionResponse + outcome=AllowedOutcome(selected, option_id)）——
    白名单工具程序化秒批。
    2026-08-13 plan 38 验收 7 实测修正：acp.schema **没有 SelectedOutcome**（ImportError → dict 兜底
    {"outcome":{"outcome":"selected"}} 缺 AllowedOutcome 必需字段 option_id → ValidationError → 审批
    响应无效 → 客户端视作 cancelled——approve 从未成功过）。SDK 原生用 AllowedOutcome(outcome="selected",
    option_id=option_id)（acp_agent.py:1426 取证）。option_id 取请求 options 首个选项（SDK 同款
    "allow_once" 兜底）。dict 兜底同 _reject_response。"""
    try:
        from acp.schema import AllowedOutcome, RequestPermissionResponse
        option_id = options[0].option_id if options else "allow_once"
        return RequestPermissionResponse(outcome=AllowedOutcome(outcome="selected", option_id=option_id))
    except Exception:
        return {"outcome": {"outcome": "selected", "option_id": "allow_once"}}


def _apply_approval_gate():
    """monkey-patch _OpenHandsACPBridge.request_permission（幂等；失败记日志不阻断启动）。
    注意：request_permission 在 _OpenHandsACPBridge（acp_agent.py:1041），**不在 ACPAgent**（:1500）
    ——2026-08-12 plan 35 集成验证实证（patch ACPAgent 抛 AttributeError → fail-open 门控失效）。"""
    try:
        from openhands.sdk.agent.acp_agent import _OpenHandsACPBridge
    except Exception as exc:
        _LOG.warning("approval_gate: _OpenHandsACPBridge 导入失败，hook 未注入（不影响启动）: %s", exc)
        return False
    if getattr(_OpenHandsACPBridge, _PATCH_MARKER, False):
        return True  # 幂等：已注入不重复叠加（防嵌套包装）
    _orig = _OpenHandsACPBridge.request_permission

    async def _hooked(self, options, session_id, tool_call, **kwargs):
        # 可开关：env APPROVAL_GATE_ENABLED（默认 true；false = 恢复壳原生 auto-approve）
        if _os.environ.get("APPROVAL_GATE_ENABLED", "true").strip().lower() != "false":
            try:
                action, reason = _decide(tool_call)
                if action == "reject":
                    _LOG.warning("approval_gate reject: %s", reason)
                    return _reject_response(reason)
                if action == "approve":
                    _LOG.info("approval_gate approve（白名单/Bash 沙箱）: %s", _tool_name(tool_call))
                    return _approve_response(options)
            except Exception as exc:
                # hook 内部异常 → 放行（fail-open：hook bug 不误伤正常工具，记日志）
                _LOG.warning("approval_gate 判定异常，放行（fail-open）: %s", exc)
        return await _orig(self, options, session_id, tool_call, **kwargs)

    _hooked.__name__ = "request_permission"  # 保持壳可观测性（自省时名字一致）
    setattr(_OpenHandsACPBridge, _PATCH_MARKER, True)
    _OpenHandsACPBridge.request_permission = _hooked
    _LOG.info("approval_gate: _OpenHandsACPBridge.request_permission 已注入门控（%d 条布局保护 + Bash 沙箱门控 + %d 条白名单前缀）", len(_LAYOUT_GUARD_PATTERNS), len(_ALLOW_PREFIXES))
    return True


_apply_approval_gate()
`;

/** 生成 no-op 脚本（enabled=false——不注入，保持壳原生 auto-approve） */
const _DISABLED_BODY = `import logging

_LOG = logging.getLogger("approval_gate")
_LOG.info("approval_gate: disabled（enabled=false），未注入 guardrail——保持壳原生 auto-approve")
`;

/**
 * monkey-patch 指令（给 agent-server 启动注入——Python 代码字符串）。
 * 注入点 = agent-server 启动 wrapper（service-manager 生成，plan 35）：wrapper
 *   exec 本字符串后 runpy 起 openhands.agent_server。对齐壳 ACPAgent.request_permission
 *   （acp_agent.py）签名（self/options/session_id/tool_call/**kwargs）与响应
 *   （RequestPermissionResponse + outcome：reject → DeniedOutcome(cancelled)；
 *   approve → AllowedOutcome(selected, option_id)（2026-08-13 修正：acp.schema 无
 *   SelectedOutcome，且 AllowedOutcome 必需 option_id——缺则 pydantic ValidationError）；
 *   否则调原方法放行）。
 * - opts.enabled === false → no-op（不注入，恢复 auto-approve）
 * - opts.layoutPatterns 注入自定义布局模式（默认 LAYOUT_GUARD_PATTERNS）
 * - opts.bashToolNames 注入 Bash 工具名（默认 ["bash"]）；opts.allowPrefixes 注入
 *   白名单前缀（默认 ["screen_"]）
 * - **沙箱门控（plan 38）已废弃（2026-08-13）**：Bash 分支改无条件 reject（审批时点
 *   tool_call 无命令内容，沙箱路径判定不可行）；opts.workspaceRoot / fileOps /
 *   dangerous 仍内嵌（_WORKSPACE_ROOT / _BASH_FILE_OPS / _BASH_DANGEROUS）但
 *   _bash_sandbox_decide **不再被 _decide 调用**（保留作参考实现）
 * - 幂等（_approval_gate_patched 标记防重复叠加）；patch 失败记日志不阻断启动
 */
export function approvalGatePatchCode(opts: ApprovalGateOptions = {}): string {
  const enabled = opts.enabled ?? true;
  const patterns = opts.layoutPatterns ?? LAYOUT_GUARD_PATTERNS;
  const bashNames = opts.bashToolNames ?? [...BASH_TOOL_NAMES];
  const allowPrefixes = opts.allowPrefixes ?? [...APPROVAL_GATE_ALLOW_PREFIXES];
  const fileOps = opts.fileOps ?? [...BASH_FILE_OPS];
  const dangerous = opts.dangerous ?? [...BASH_DANGEROUS];
  const workspaceRoot = opts.workspaceRoot ?? process.env.OH_PROJECT_ROOT ?? process.cwd();
  const header = [
    "# =============================================================================",
    "# approval-gate monkey-patch（由 my_tiny_agent src/openhands-client/approval-gate.ts 生成）",
    "# 门控语义：每次工具执行前程序化判定（非主 agent/LLM）——kimi 权限门 ask →",
    "#   ACP request_permission → 壳 ACPAgent.request_permission 回调（决策端）。",
    "#   本 patch 把壳 auto-approve 替换为三态门控：布局保护命中 → reject；",
    "#   Bash → 无条件 reject（plan 38 沙箱门控已废弃——审批时点拿不到命令；",
    "#   大脑文件读写用 cu_save_* 工具面，plan 40）；",
    "#   白名单（screen_*）→ approve 秒批；否则调原方法放行。不改 openhands-sdk 源码",
    "#   （monkey-patch 运行时覆盖）。",
    "# 可开关：env APPROVAL_GATE_ENABLED（默认 true；false = 恢复壳原生 auto-approve）。",
    "# 幂等：已注入不重复叠加；失败记日志不阻断启动。参考源 = MYPI_REF。",
    "# =============================================================================",
  ].join("\n");
  const body = enabled ? _PATCH_BODY_TEMPLATE(patterns, bashNames, allowPrefixes, fileOps, dangerous, workspaceRoot) : _DISABLED_BODY;
  return `${header}\n${body}`;
}
