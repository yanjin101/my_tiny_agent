// =============================================================================
// src/openhands-tools/brain-save-mcp.ts — cu_memory 记忆读写工具面（独立 stdio MCP）
// 大脑记忆读写能力命令化（wrap-before-exposing）——大脑无 Bash（approval-gate 全拒），
// 文件写 = 固定写点命令（命令内写死目标路径，大脑只传 content + goalKey，零逃逸面）。
// **不进 brain-link**（职责域分离）：brain-link = 大脑控制小脑（http 长驻，跨会话操作）；
// cu_memory = 大脑操作自己记忆（本地读写）——独立 stdio MCP server，壳为大脑会话
//   spawn（OH_BRAIN_MCP_CONFIG 加 stdio 条目，openhands-sdk `_mcp_config_to_acp_servers`
//   映射 command → McpServerStdio），进程随会话生灭，本地直写文件零网络。
// 形态：官方 SDK McpServer + StdioServerTransport（对齐 e2e-mcp stdio 入口）；
//   inputSchema 用 jsonSchemaToZodShape（http-mcp.ts 共享）。
// plan 66（大脑工具面极简重构）：4 工具（cu_save_workflow/pitfall/audit + cu_recall）
//   → **cu_memory 单工具 4 command**（recall/save_workflow/save_pitfall/save_audit）——
//   输入 {command, ...扁平参数}（对齐 SWE-bench）、返回纯文本 body + 行尾 `[error: ...]`（数据非 isError）。
// 写点（命令内固定路径，goalKey 仅路由 key 非路径）：
//   save_workflow → {goalMemoryRoot}/{goalKey}/workflow-{v}.md（覆盖；v 命令内扫描递增）
//   save_pitfall  → {goalMemoryRoot}/{goalKey}/pitfalls.md（追加；多次调用内容累积）
//   save_audit    → {goalMemoryRoot}/audits/postmortem-{YYYY-MM-DD}-{goalKey}.md（覆盖）
// 安全：goalKey 字符校验（空/路径分隔符/`..`/绝对路径/`.` → reject）+ resolve 落点校验
//   （拼接后必须落在 goalMemoryRoot 内——纵深防御，防 `..` 逃逸）。
// =============================================================================

import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { jsonSchemaToZodShape } from "./http-mcp.ts";
import { ENV } from "./types.ts";

// ---------------------------------------------------------------------------
// 错误码（agent.md 纪律 8：ERR_OPENHANDS_TOOLS_* 前缀）
// ---------------------------------------------------------------------------

export const ERR_OPENHANDS_TOOLS_SAVE_GOALKEY = "ERR_OPENHANDS_TOOLS_SAVE_GOALKEY";
export const ERR_OPENHANDS_TOOLS_SAVE_CONTENT = "ERR_OPENHANDS_TOOLS_SAVE_CONTENT";
export const ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL = "ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL";

// ---------------------------------------------------------------------------
// 写点固定结构（命令内写死，无 path 参数）
// ---------------------------------------------------------------------------

const WORKFLOW_FILE_RE = /^workflow-(\d+)\.md$/;

/** audit 文件名日期（YYYY-MM-DD——导出供测试断言同一事实源） */
export function formatAuditDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** goalKey 校验——非路径仅路由 key（空/含路径分隔符/`..`/绝对路径/`.` → reject） */
function assertGoalKey(goalKey: string): void {
  if (goalKey.length === 0) {
    throw new Error(`${ERR_OPENHANDS_TOOLS_SAVE_GOALKEY}: goalKey 必填`);
  }
  if (
    goalKey.includes("/") || goalKey.includes("\\") || goalKey.includes("..") ||
    goalKey === "." || isAbsolute(goalKey)
  ) {
    throw new Error(
      `${ERR_OPENHANDS_TOOLS_SAVE_GOALKEY}: goalKey 仅路由 key（非路径）——含路径分隔符/\`..\`/绝对路径拒绝: ${goalKey}`,
    );
  }
}

/** resolve 落点校验——拼接后必须落在 goalMemoryRoot 内（防 `..` 逃逸纵深防御） */
function assertInsideRoot(goalMemoryRoot: string, target: string): void {
  const root = resolve(goalMemoryRoot);
  const t = resolve(target);
  if (t !== root && !t.startsWith(root + sep)) {
    throw new Error(`${ERR_OPENHANDS_TOOLS_SAVE_GOALKEY}: 路径逃逸 goalMemoryRoot 拒绝: ${target}`);
  }
}

/** 安全拼接（goalMemoryRoot 内固定结构；resolve 校验防逃逸） */
function joinSafe(goalMemoryRoot: string, ...parts: string[]): string {
  const target = resolve(goalMemoryRoot, ...parts);
  assertInsideRoot(goalMemoryRoot, target);
  return target;
}

/** workflow 版本递增——扫描 {goalKey} 目录现有 workflow-*.md，取最大 v + 1（无则 1） */
function nextWorkflowVersion(dir: string): number {
  let maxV = 0;
  try {
    for (const f of readdirSync(dir)) {
      const m = WORKFLOW_FILE_RE.exec(f);
      if (m) maxV = Math.max(maxV, Number(m[1]));
    }
  } catch { /* 目录未建 = v1 */ }
  return maxV + 1;
}

// ---------------------------------------------------------------------------
// 工具面（cu_memory 单工具 4 command——plan 66：扁平输入 + 纯文本返回）
// ---------------------------------------------------------------------------

export const TOOLS = [
  {
    name: "cu_memory",
    description: `读写任务记忆。命令 = recall | save_workflow | save_pitfall | save_audit。
- recall {goalKey?, keywords?} —— 读自己的坑记录/工作流（keywords 子串筛选；决策前按需召回）
- save_workflow {goalKey, content} —— 保存 workflow 修订（版本递增）
- save_pitfall {goalKey, content} —— 保存坑记录（追加）
- save_audit {goalKey, content} —— 保存复盘审计（postmortem）
目标路径命令内固定，不传 path。`,
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", enum: ["recall", "save_workflow", "save_pitfall", "save_audit"] },
        goalKey: { type: "string", description: "goal 主题路由 key（非路径，如 e2e-msrikg33）" },
        content: { type: "string", description: "写入内容（save_* 命令）" },
        keywords: { type: "array", items: { type: "string" }, description: "筛选关键词（recall，可选——子串匹配，任一命中保留）" },
      },
      required: ["command"],
    },
  },
] as const;

// ---------------------------------------------------------------------------
// 工具分发（导出供测试直接调用；协议层经 McpServer tool handler 分发到这里）
// ---------------------------------------------------------------------------

/** 写命令（save_*）——写死路径落盘 + 纯文本返回（写成功 → `{command} ok {path}`，零开销 body） */
function handleSaveCommand(
  command: "save_workflow" | "save_pitfall" | "save_audit",
  args: Record<string, unknown>,
  goalMemoryRoot: string,
): string {
  const content = typeof args.content === "string" ? args.content : "";
  const goalKey = typeof args.goalKey === "string" ? args.goalKey : "";
  if (content.length === 0) {
    throw new Error(`${ERR_OPENHANDS_TOOLS_SAVE_CONTENT}: content 必填`);
  }
  assertGoalKey(goalKey);
  if (command === "save_workflow") {
    const dir = joinSafe(goalMemoryRoot, goalKey);
    const v = nextWorkflowVersion(dir);
    const target = joinSafe(dir, `workflow-${v}.md`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, content, "utf-8"); // 覆盖写（新版本文件 = 天然覆盖，旧版本保留）
    return `save_workflow ok ${target}`;
  }
  if (command === "save_pitfall") {
    const dir = joinSafe(goalMemoryRoot, goalKey);
    const target = joinSafe(dir, "pitfalls.md");
    mkdirSync(dir, { recursive: true });
    appendFileSync(target, content, "utf-8"); // 追加写（多次调用内容累积）
    return `save_pitfall ok ${target}`;
  }
  // save_audit
  const auditsDir = joinSafe(goalMemoryRoot, "audits");
  const target = joinSafe(auditsDir, `postmortem-${formatAuditDate(new Date())}-${goalKey}.md`);
  mkdirSync(auditsDir, { recursive: true });
  writeFileSync(target, content, "utf-8"); // 覆盖写（postmortem 单文件，每次复盘更新）
  return `save_audit ok ${target}`;
}

// ---------------------------------------------------------------------------
// recall（决策前按需召回——读自己记忆，补读写闭环）
// ---------------------------------------------------------------------------

/** recall 命中条目（source = pitfalls/workflow，content 子串筛选） */
export interface RecallHit {
  source: "pitfalls" | "workflow";
  goalKey: string;
  content: string;
}

/**
 * 读取大脑记忆（决策前按需召回——plan 60）：读 {goalMemoryRoot}/{goalKey}/pitfalls.md + workflow-*.md，
 * 按 keywords 子串筛选（简单 includes，不引 RAG）。goalKey 指定读该 goal；不指定跨 goal 读全部 pitfalls。
 * 无命中/目录不存在 → {ok:true, hits:[], count:0}（记忆缺失正常，不报错）。
 */
export async function handleRecall(
  args: Record<string, unknown>,
  goalMemoryRoot: string,
): Promise<{ ok: true; hits: RecallHit[]; count: number }> {
  const goalKey = typeof args.goalKey === "string" ? args.goalKey : "";
  const rawKeywords = args.keywords;
  const keywords = Array.isArray(rawKeywords)
    ? rawKeywords.filter((k): k is string => typeof k === "string" && k.length > 0)
    : [];
  if (goalKey.length > 0) assertGoalKey(goalKey); // 指定 goalKey 时校验（防穿越）

  const hits: RecallHit[] = [];
  const matches = (content: string): boolean =>
    keywords.length === 0 || keywords.some((k) => content.includes(k));

  // ① 确定读取范围：指定 goalKey → 该目录；不指定 → 遍历 {root}/*/pitfalls.md（跨 goal）
  if (goalKey.length > 0) {
    const dir = joinSafe(goalMemoryRoot, goalKey);
    // pitfalls.md
    const pitfallPath = joinSafe(dir, "pitfalls.md");
    try {
      const content = readFileSync(pitfallPath, "utf-8");
      if (matches(content)) hits.push({ source: "pitfalls", goalKey, content });
    } catch { /* 文件不存在 = 该 goal 无坑记录，跳过 */ }
    // workflow-*.md（全部版本）
    try {
      for (const f of readdirSync(dir)) {
        if (!WORKFLOW_FILE_RE.test(f)) continue;
        const content = readFileSync(joinSafe(dir, f), "utf-8");
        if (matches(content)) hits.push({ source: "workflow", goalKey, content });
      }
    } catch { /* 目录不存在 = 无 workflow，跳过 */ }
  } else {
    // 跨 goal：遍历 {root}/*/pitfalls.md
    let entries: string[] = [];
    try { entries = readdirSync(goalMemoryRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* root 未建 = 无记忆 */ }
    for (const key of entries) {
      if (key === "audits") continue; // audits 是全局复盘目录非 goal
      const pitfallPath = joinSafe(goalMemoryRoot, key, "pitfalls.md");
      try {
        const content = readFileSync(pitfallPath, "utf-8");
        if (matches(content)) hits.push({ source: "pitfalls", goalKey: key, content });
      } catch { /* 无 pitfalls 跳过 */ }
    }
  }

  return { ok: true, hits, count: hits.length };
}

// ---------------------------------------------------------------------------
// cu_memory 命令分发（plan 66——单工具 4 command，扁平输入 + 纯文本返回）
// ---------------------------------------------------------------------------

/**
 * cu_memory 命令分发：save_* → 写点落盘（纯文本 `{command} ok {path}`）；recall → 命中条目纯文本。
 * 失败抛错（错误码）——协议层包装为 `[error: ...]` 文本（决策 1：数据非 isError）。
 */
export async function handleMemory(
  command: string,
  args: Record<string, unknown>,
  goalMemoryRoot: string,
): Promise<string> {
  switch (command) {
    case "save_workflow":
    case "save_pitfall":
    case "save_audit":
      return handleSaveCommand(command, args, goalMemoryRoot);
    case "recall": {
      const result = await handleRecall(args, goalMemoryRoot);
      if (result.hits.length === 0) return "recall ok（无命中）";
      const lines = result.hits.map((h) => `[${h.source}:${h.goalKey}]\n${h.content}`);
      return `recall ok（${result.count} 条命中）\n${lines.join("\n---\n")}`;
    }
    default:
      throw new Error(`${ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL}: cu_memory command 非法（${command === "" ? "空" : command}）——合法命令: recall/save_workflow/save_pitfall/save_audit`);
  }
}

// ---------------------------------------------------------------------------
// 生产入口（测试注入 goalMemoryRoot；stdio 由壳/测试提供流）
// ---------------------------------------------------------------------------

export function startBrainSaveMcpServer(options: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  /** 复盘写点根（默认 ENV GOAL_MEMORY_ROOT——测试注入临时目录） */
  goalMemoryRoot?: string;
} = {}): { close(): void } {
  const goalMemoryRoot = options.goalMemoryRoot ?? ENV.goalMemoryRoot;
  const server = new McpServer({ name: "brain-save", version: "0.1.0" });
  for (const t of TOOLS) {
    // 与 http-mcp 同 API（tool() 旧签名 + jsonSchemaToZodShape——registerTool 新签名 cb 类型推断不兼容）
    server.tool(t.name, t.description, jsonSchemaToZodShape(t.inputSchema), async (args: Record<string, unknown>) => {
      try {
        const command = typeof args?.command === "string" ? args.command : "";
        // plan 66：纯文本返回（决策 1——body 直出）；失败 → `[error: ...]` 文本（数据非 isError）
        return { content: [{ type: "text", text: await handleMemory(command, args ?? {}, goalMemoryRoot) }] };
      } catch (e) {
        return { content: [{ type: "text", text: `[error: ${(e as Error).message}]` }] };
      }
    });
  }
  const transport = new StdioServerTransport(
    (options.input ?? process.stdin) as never,
    (options.output ?? process.stdout) as never,
  );
  void server.connect(transport);
  return { close: () => { void server.close(); } };
}

// ---------------------------------------------------------------------------
// 入口（stdio——壳 mcpServers spawn，进程随大脑会话生灭）
// ---------------------------------------------------------------------------

if (import.meta.main) {
  const server = startBrainSaveMcpServer({});
  process.on("SIGINT", () => { server.close(); process.exit(0); });
  process.on("SIGTERM", () => { server.close(); process.exit(0); });
  process.on("uncaughtException", (e) => {
    process.stderr.write(`[brain-save-mcp] uncaught: ${e?.stack ?? String(e)}\n`);
  });
}
