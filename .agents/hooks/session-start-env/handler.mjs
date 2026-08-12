// =============================================================================
// session-start-env：kimi SessionStart hook——环境文件 → AGENTS.md「大脑环境指示」节
// 创建日期: 2026-08-12
// 场景: 约束 3 三分屏环境准备（plan 35）——大脑闭环第一义务 = 确认 env.md 已注入
//      + 三分屏就位。机制（design e2e-supervision §4.4.1 定稿）：SessionStart hook
//      （startup/resume 都触发，kimi 原生）读 `.mypi/goal_memory/env.md`（用户最新
//      指示，用户随时改）→ 渲染 AGENTS.md 专属节「## 大脑环境指示（hook 维护）」
//      → 幂等更新项目根 AGENTS.md（内容相同跳过写入，防每次 SessionStart 产生 git diff）。
//      节模板过 check：写"指示/义务"不写"步骤"（doc-flow-diagram 不要求 mermaid）；
//      不引用路径/诊断码（doc-reference-freshness）。
// 事件: SessionStart，matcher 空（用户级 config.toml 注册；脚本 workDir 项目检测——
//      env.md 存在才继续，非本项目会话 no-op 防污染其他项目）
// 退出码: 0（observe-only 通知型 hook，fail-open——解析失败/读写失败不阻断会话启动）
// =============================================================================

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 专属节标题（hook 维护——strip/渲染以它为锚点；节内子标题用 ###，避免 ## 断节冲突） */
export const SECTION_TITLE = "## 大脑环境指示（hook 维护）";

/** 渲染专属节：`## 大脑环境指示（hook 维护）\n\n<body>\n`（body = env.md 内容 trim + 换行） */
export function renderSection(envContent) {
  const body = `${envContent.trim()}\n`;
  return `${SECTION_TITLE}\n\n${body}`;
}

/**
 * 剥离已存在的专属节（幂等更新第一步）：从节标题行起，到下一个 `## ` 标题（或文件尾）
 * 为止全部删除；其余内容原样保留（含节前空行——重建时统一尾部换行保证幂等）。
 * 节内子标题用 ###（不匹配 `/^##\s/`，不会提前断节）。
 */
export function stripSection(md) {
  const lines = md.split("\n");
  const kept = [];
  let inSection = false;
  for (const line of lines) {
    if (inSection) {
      if (/^##\s/.test(line)) inSection = false; // 下一个 H2 标题 → 节结束，保留该行
      else continue; // 节内内容跳过（含 ### 子标题）
    }
    if (line.startsWith(SECTION_TITLE)) {
      inSection = true; // 节标题行删除
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

/**
 * 幂等更新项目根 AGENTS.md：strip 旧节 → 渲染新节 → 内容相同跳过写入（防 git 工作区脏）。
 * 返回 true = 写入（节新增/内容更新）；false = 无变化跳过（幂等）。
 */
export function updateAgentsMd(agentsMdPath, envContent) {
  const section = renderSection(envContent);
  let agentsMd;
  try {
    agentsMd = readFileSync(agentsMdPath, "utf-8");
  } catch {
    return false; // 读失败 → no-op（fail-open）
  }
  const stripped = stripSection(agentsMd).replace(/\s+$/, "");
  const updated = stripped.length > 0 ? `${stripped}\n\n${section}` : section;
  if (updated === agentsMd) return false; // 幂等：无变化不写
  try {
    writeFileSync(agentsMdPath, updated, "utf-8");
  } catch {
    return false; // 写失败 → no-op（fail-open，不阻断会话启动）
  }
  return true;
}

/**
 * 事件处理（workDir 项目检测——非本项目会话 no-op）：
 * 1. cwd 项目根下 `.mypi/goal_memory/env.md` + `AGENTS.md` 都存在才继续
 * 2. 读 env.md → 幂等更新 AGENTS.md 专属节
 */
export function handleEvent(event) {
  const cwd = event?.cwd ?? process.cwd();
  const envMd = join(cwd, ".mypi", "goal_memory", "env.md");
  const agentsMd = join(cwd, "AGENTS.md");
  if (!existsSync(envMd) || !existsSync(agentsMd)) {
    return { updated: false, reason: "no-env-file" }; // 非本项目（env.md 不存在）→ no-op
  }
  let envContent;
  try {
    envContent = readFileSync(envMd, "utf-8");
  } catch {
    return { updated: false, reason: "read-env-fail" };
  }
  return { updated: updateAgentsMd(agentsMd, envContent) };
}

// ---- 主模块执行（kimi hook：stdin 事件 JSON → 处理 → exit 0；测试 import 不触发）----
if (import.meta.main) {
  try {
    const raw = await readStdin();
    const event = JSON.parse(raw);
    const r = handleEvent(event);
    if (r.updated) console.error("[session-start-env] AGENTS.md「大脑环境指示」节已更新（env.md → 注入）");
  } catch {
    // fail-open：解析失败/处理异常不阻断会话启动
  }
  process.exit(0);
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
  });
}
