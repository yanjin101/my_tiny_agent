// =============================================================================
// src/openhands-tools/brain-save-mcp.ts — cu_save_* 复盘写点工具面（独立 stdio MCP，plan 40）
// 大脑文件写能力命令化（wrap-before-exposing）——大脑无 Bash（approval-gate 全拒），
// 文件写 = 三个固定写点命令（命令内写死目标路径，大脑只传 content + goalKey，零逃逸面）。
// **不进 brain-link**（职责域分离）：brain-link = 大脑控制小脑（http 长驻，跨会话操作）；
// cu_save_* = 大脑写自己 workspace 文件（本地操作）——独立 stdio MCP server，壳为大脑会话
//   spawn（OH_BRAIN_MCP_CONFIG 加 stdio 条目，openhands-sdk `_mcp_config_to_acp_servers`
//   映射 command → McpServerStdio），进程随会话生灭，本地直写文件零网络。
// 形态：官方 SDK McpServer + StdioServerTransport（对齐 e2e-mcp stdio 入口）；
//   inputSchema 用 jsonSchemaToZodShape（http-mcp.ts 共享）。
// 写点（命令内固定路径，goalKey 仅路由 key 非路径）：
//   cu_save_workflow → {goalMemoryRoot}/{goalKey}/workflow-{v}.md（覆盖；v 命令内扫描递增）
//   cu_save_pitfall  → {goalMemoryRoot}/{goalKey}/pitfalls.md（追加；多次调用内容累积）
//   cu_save_audit    → {goalMemoryRoot}/audits/postmortem-{YYYY-MM-DD}-{goalKey}.md（覆盖）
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
// 工具面（3 个 cu_save_*——复盘三写点，白名单）
// ---------------------------------------------------------------------------

export const TOOLS = [
  {
    name: "cu_save_workflow",
    description:
      "保存 workflow 修订（版本迭代，覆盖写新版本文件）：写死目标路径 {goalMemoryRoot}/{goalKey}/workflow-{v}.md（v 由命令内扫描现有 workflow-*.md 自动递增，不覆盖旧版本）。参数：content（完整 workflow 文本）、goalKey（goal 主题路由 key，非路径，如 e2e-msrikg33）。返回 {ok: true, path}。",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: "完整 workflow 文本（写入新版本文件 workflow-{v}.md）" },
        goalKey: { type: "string", description: "goal 主题路由 key（非路径，如 e2e-msrikg33）" },
      },
      required: ["content", "goalKey"],
    },
  },
  {
    name: "cu_save_pitfall",
    description:
      "保存坑记录（累积追加）：写死目标路径 {goalMemoryRoot}/{goalKey}/pitfalls.md（多次调用内容追加累积）。参数：content（坑记录文本）、goalKey（goal 主题路由 key，非路径）。返回 {ok: true, path}。",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: "坑记录文本（追加到 pitfalls.md 末尾）" },
        goalKey: { type: "string", description: "goal 主题路由 key（非路径，如 e2e-msrikg33）" },
      },
      required: ["content", "goalKey"],
    },
  },
  {
    name: "cu_save_audit",
    description:
      "保存复盘审计（postmortem，覆盖写）：写死目标路径 {goalMemoryRoot}/audits/postmortem-{YYYY-MM-DD}-{goalKey}.md。参数：content（完整审计文本）、goalKey（goal 主题路由 key，非路径）。返回 {ok: true, path}。",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: "完整复盘审计文本（覆盖写入 postmortem 文件）" },
        goalKey: { type: "string", description: "goal 主题路由 key（非路径，如 e2e-msrikg33）" },
      },
      required: ["content", "goalKey"],
    },
  },
  {
    name: "cu_recall",
    description:
      "读取自己的记忆（决策前按需召回——补读写闭环，plan 60）：读 {goalMemoryRoot}/{goalKey}/pitfalls.md + workflow-*.md，按 keywords 子串筛选（简单 includes，不引 RAG）。参数：goalKey（可选——指定读该 goal 记忆；不指定读全部 goal 的 pitfalls 跨 goal 经验）、keywords（可选字符串数组——子串匹配，任一命中保留；无 = 返回全部）。返回 {ok, hits: [{source, goalKey, content}], count}；无命中/目录不存在 → {ok:true, hits:[], count:0}。",
    inputSchema: {
      type: "object",
      properties: {
        goalKey: { type: "string", description: "goal 主题路由 key（可选——指定读该 goal 记忆；不指定跨 goal 读 pitfalls）" },
        keywords: { type: "array", items: { type: "string" }, description: "筛选关键词（可选——子串匹配，任一命中保留；无 = 返回全部）" },
      },
    },
  },
] as const;

// ---------------------------------------------------------------------------
// 工具分发（导出供测试直接调用；协议层经 McpServer tool handler 分发到这里）
// ---------------------------------------------------------------------------

export async function handleSave(
  name: string,
  args: Record<string, unknown>,
  goalMemoryRoot: string,
): Promise<{ ok: true; path: string }> {
  const content = typeof args.content === "string" ? args.content : "";
  const goalKey = typeof args.goalKey === "string" ? args.goalKey : "";
  if (content.length === 0) {
    throw new Error(`${ERR_OPENHANDS_TOOLS_SAVE_CONTENT}: content 必填`);
  }
  assertGoalKey(goalKey);
  switch (name) {
    case "cu_save_workflow": {
      const dir = joinSafe(goalMemoryRoot, goalKey);
      const v = nextWorkflowVersion(dir);
      const target = joinSafe(dir, `workflow-${v}.md`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(target, content, "utf-8"); // 覆盖写（新版本文件 = 天然覆盖，旧版本保留）
      return { ok: true, path: target };
    }
    case "cu_save_pitfall": {
      const dir = joinSafe(goalMemoryRoot, goalKey);
      const target = joinSafe(dir, "pitfalls.md");
      mkdirSync(dir, { recursive: true });
      appendFileSync(target, content, "utf-8"); // 追加写（多次调用内容累积）
      return { ok: true, path: target };
    }
    case "cu_save_audit": {
      const auditsDir = joinSafe(goalMemoryRoot, "audits");
      const target = joinSafe(auditsDir, `postmortem-${formatAuditDate(new Date())}-${goalKey}.md`);
      mkdirSync(auditsDir, { recursive: true });
      writeFileSync(target, content, "utf-8"); // 覆盖写（postmortem 单文件，每次复盘更新）
      return { ok: true, path: target };
    }
    default:
      throw new Error(`${ERR_OPENHANDS_TOOLS_SAVE_UNKNOWN_TOOL}: unknown tool: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// cu_recall（plan 60：决策前按需召回——读自己记忆，补读写闭环）
// ---------------------------------------------------------------------------

/** cu_recall 命中条目（source = pitfalls/workflow，content 子串筛选） */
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
        // cu_recall（读）走 handleRecall——返回 {ok, hits, count}；其余 cu_save_*（写）走 handleSave
        const result = t.name === "cu_recall"
          ? await handleRecall(args ?? {}, goalMemoryRoot)
          : await handleSave(t.name, args ?? {}, goalMemoryRoot);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (e) {
        return { content: [{ type: "text", text: (e as Error).message }], isError: true };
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
