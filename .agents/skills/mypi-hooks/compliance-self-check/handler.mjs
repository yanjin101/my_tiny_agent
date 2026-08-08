#!/usr/bin/env node
/**
 * 规范合规检查 Hook — 双模式单文件（一份代码两端用）
 *
 * 模式 A（mypi 端，动态 import）：命名导出 handle(hookEvent)
 *   - event.type === "UserPromptSubmit" → 输出信息性 TODO List（observe-only）
 *   - event.type === "Stop"            → 输出检查结果到审计日志（不阻断，observe-only）
 * 模式 B（kimi-code 端，CLI 拉起读 stdin）：node check.mjs
 *   - hook_event_name === "UserPromptSubmit" → 输出信息性 TODO List
 *   - hook_event_name === "Stop"            → 有严重合规问题时 exit 2 阻断
 *
 * kimi-code 注册（UserPromptSubmit / Stop）：
 *   [[hooks]]
 *   event = "UserPromptSubmit"   # 或 "Stop"
 *   matcher = ""
 *   command = "node <项目根>/.agents/skills/mypi-hooks/compliance-self-check/check.mjs"
 *   timeout = 15
 */

import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// ================================================================
// 定位项目根（兼容 hook 文件在 .agents/skills/mypi-hooks/ 或 .kimi-code/hooks/ 两种位置）
// ================================================================
function findProjectRoot(fromUrl) {
  let current = dirname(fileURLToPath(fromUrl));
  while (true) {
    if (existsSync(join(current, "AGENTS.md"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

const projectRoot = findProjectRoot(import.meta.url);

/** 项目级限定：仅当 cwd 在 mypi 项目内（含子目录）才执行；其他项目放行 */
function isInProject(cwd) {
  if (!projectRoot) return false;
  const rel = relative(projectRoot, cwd);
  return !rel.startsWith("..") && !rel.includes(":");
}

// ================================================================
// 检查引擎（单一事实源，两模式共享）
// ================================================================
function runCheck(cwd) {
  const done = [];
  const todo = [];

  const docsDir = join(projectRoot, "project_develop_docs");
  const auditsDir = join(docsDir, "audits");
  const workflowsDir = join(docsDir, "dev-workflows");

  // ---- 1. 存在 dev-workflows ----
  if (existsSync(workflowsDir)) {
    done.push("开发工作流已定义（dev-workflows/）");
  } else {
    todo.push("定义开发工作流 dev-workflows/");
  }

  // ---- 2. 有代码变更时有 postmortem ----
  const today = new Date();
  const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  // 兼容两种 audit 命名风格：早期 "YYYY-MM-DD-postmortem-xxx.md"（日期在前）与
  // 近期 "postmortem-YYYY-MM-DD-xxx.md"（前缀在后）——startsWith 只能命中前者，
  // 用 includes 兼容两者，避免今日 audit 存在却被误报"缺少今日后标日"。
  const todayAudits = existsSync(auditsDir)
    ? readdirSync(auditsDir).filter((f) => f.includes(localDate) && f.endsWith(".md"))
    : [];

  const hasSrcChanges = hasRecentChanges(join(projectRoot, "src"), 3600_000);
  if (hasSrcChanges && todayAudits.length > 0) {
    done.push(`已记录 ${todayAudits.length} 份今日后标日`);
  } else if (hasSrcChanges && todayAudits.length === 0) {
    todo.push("有代码变更，需要写后标日后标日到 audits/");
  }

  // ---- 3. AGENTS.md 与实际目录一致 ----
  const agentsPath = join(projectRoot, "AGENTS.md");
  if (existsSync(agentsPath)) {
    const agentsContent = readFileSync(agentsPath, "utf-8");
    let agentsOk = true;
    // 仅当 AGENTS.md 用目录树（├──/└── 标记）维护结构时才做树检查；
    // 章节式 AGENTS.md（如 kimi-code 仓库）没有树，跳过检查。
    const hasStructureTree = /[├└]──/.test(agentsContent);
    if (hasStructureTree) {
      const topDirs = readdirSync(projectRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules"
          && d.name !== "coderead" && d.name !== "sessions" && d.name !== ".mypi")
        .map((d) => d.name);

      for (const dir of topDirs) {
        if (!agentsContent.includes(dir + "/") && !agentsContent.includes("├── " + dir)) {
          agentsOk = false;
          todo.push(`根目录 "${dir}/" 存在但 AGENTS.md 未列出，需更新项目结构树`);
        }
      }
    }
    if (agentsOk) {
      done.push(hasStructureTree ? "AGENTS.md 项目结构与实际一致" : "AGENTS.md 采用章节式，跳过目录树检查");
    }
  } else {
    todo.push("缺少 AGENTS.md 项目说明文件");
  }

  // ---- 4. dev-workflow 文件完整 ----
  const workflowFiles = [
    "vibe-quick-fix.md",
    "vibe-implement.md",
    "vibe-spec-driven.md",
    "vibe-design-first.md",
  ];
  let workflowsOk = true;
  for (const wf of workflowFiles) {
    if (!existsSync(join(workflowsDir, wf))) {
      workflowsOk = false;
      todo.push(`缺少工作流定义文件 dev-workflows/${wf}`);
    }
  }
  if (workflowsOk) done.push("四个标准工作流定义完整");

  // ---- 5. 当前工作流是否产出了应有的文档 ----
  const hasRecentDesign = hasRecentChanges(join(docsDir, "designs"), 3600_000);
  const hasRecentSpec = hasRecentChanges(join(docsDir, "specs"), 3600_000);
  const hasRecentResearch = hasRecentChanges(join(docsDir, "research"), 3600_000);
  const docCategories = [];
  if (hasRecentResearch) docCategories.push("research");
  if (hasRecentDesign) docCategories.push("designs");
  if (hasRecentSpec) docCategories.push("specs");
  if (todayAudits.length > 0) docCategories.push("audits");

  // ---- 严重缺失项（Stop 阻断判定） ----
  const severeIssues = [];
  if (hasSrcChanges && todayAudits.length === 0) {
    severeIssues.push("本轮有代码变更但缺少今日后标日文档（audits/）");
  }
  if (todo.some((t) => t.includes("AGENTS.md"))) {
    severeIssues.push("AGENTS.md 项目结构未同步，请检查并更新");
  }

  return { done, todo, docCategories, severeIssues };
}

// ================================================================
// 输出格式
// ================================================================

/** UserPromptSubmit 信息提示（两模式共用） */
function formatPromptResult({ done, todo, docCategories }) {
  const lines = [];
  if (done.length > 0) {
    lines.push("✅ 已完成：");
    for (const d of done) lines.push(`  - ${d}`);
  }
  if (todo.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("📋 待办：");
    for (const t of todo) lines.push(`  - ${t}`);
  }
  if (docCategories.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(`📄 本轮有文档产出：${docCategories.join("、")}`);
  }
  if (lines.length === 0) {
    lines.push("✅ 规范合规检查通过");
  }
  return lines.join("\n");
}

/** Stop 阻断文案（kimi-code 端专用；mypi 端不阻断，仅记录） */
function formatStopBlock(severeIssues) {
  const lines = [
    "## ⚠️ 本轮任务完成后需要进行规范合规检查",
    "",
    "检测到以下严重合规问题：",
  ];
  for (const issue of severeIssues) lines.push(`- ${issue}`);
  lines.push("");
  lines.push("**请按以下顺序处理：**");
  lines.push("");
  lines.push("1. 先运行 `npm run check`（check CLI 程序化检查，秒级给出精确违规点与修复方向——不要手动 grep/读文档）");
  lines.push("2. 根据 check 输出修复 🔴 严重缺失项（缺少 postmortem、AGENTS.md 未同步）");
  lines.push("3. 修复后重跑 `npm run check` 确认 0 错误");
  lines.push("4. 仅当 check 无法判断的工作流遵循问题（如 spec→design→plan 是否走对）时，才启动 explore 子 Agent 深查");
  return lines.join("\n");
}

// ================================================================
// 模式 A：mypi 端（动态 import，observe-only）
// ================================================================
/**
 * @param {{id: string, ts: number, event: {type: string, input?: string, cwd?: string}, ctx: {sessionId: string}}} hookEvent
 */
export function handle(hookEvent) {
  const { event } = hookEvent;
  if (!projectRoot) return;
  const cwd = event.cwd ?? process.env.INIT_CWD ?? process.cwd();
  if (!isInProject(cwd)) return;

  const result = runCheck(cwd);

  if (event.type === "UserPromptSubmit") {
    // mypi 端：信息提示（observe-only）
    console.log(JSON.stringify({ message: formatPromptResult(result) }));
  } else if (event.type === "Stop") {
    // mypi 端：不阻断（observe-only 硬约束），记录检查结果到审计日志
    console.log(JSON.stringify({
      audit: "compliance-self-check",
      ts: Date.now(),
      sessionId: hookEvent.ctx?.sessionId,
      severeIssues: result.severeIssues,
      todo: result.todo,
    }));
  }
}

// ================================================================
// 模式 B：kimi-code 端（CLI 拉起读 stdin）
// ================================================================
const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop() ?? "");
if (isMain) {
  const input = await Promise.race([
    new Promise((resolve) => {
      let data = "";
      process.stdin.setEncoding("utf-8");
      process.stdin.on("data", (chunk) => (data += chunk));
      process.stdin.on("end", () => resolve(data));
      if (process.stdin.isTTY) resolve("");
    }),
    new Promise((resolve) => setTimeout(() => resolve(""), 2000)),
  ]);

  let eventName = "";
  let finishReason = "";
  try {
    const p = JSON.parse(input);
    eventName = p.hook_event_name ?? "";
    finishReason = p.finish_reason ?? "";
  } catch {
    process.exit(0);
  }

  const cwd = process.env.INIT_CWD ?? process.cwd();
  if (!projectRoot || !isInProject(cwd)) process.exit(0);

  if (eventName === "UserPromptSubmit") {
    const result = runCheck(cwd);
    console.log(JSON.stringify({ message: formatPromptResult(result) }));
    process.exit(0);
  }

  if (eventName === "Stop") {
    // LLM 异常停止（中断/取消）不阻断
    if (finishReason === "cancelled" || finishReason === "interrupted") process.exit(0);
    const result = runCheck(cwd);
    if (result.severeIssues.length === 0) process.exit(0);
    // block 协议：exit 2 + 原因写 stderr（引擎注入 context 的 reason）
    console.error(formatStopBlock(result.severeIssues));
    process.exit(2);
  }

  process.exit(0);
}

// ================================================================
// 工具函数
// ================================================================
function hasRecentChanges(dir, windowMs) {
  try {
    if (!existsSync(dir)) return false;
    const entries = readdirSync(dir, { withFileTypes: true, recursive: true });
    const now = Date.now();
    for (const entry of entries) {
      if (typeof entry === "string") continue;
      try {
        const entryPath = entry.parentPath ?? entry.path;
        const stats = statSync(join(entryPath, entry.name));
        if (now - stats.mtimeMs < windowMs) return true;
      } catch {}
    }
  } catch {}
  return false;
}
