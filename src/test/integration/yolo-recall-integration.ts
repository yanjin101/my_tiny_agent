// =============================================================================
// 集成测试：YOLO 图标检测（plan 59）+ 记忆召回（plan 60）真实链路验证
// 依据实例 workflow：project_develop_docs/instance_workflow/integration-test/yolo-recall-integration.md
// 两段：① 真实 http POST 8123 tools/call screen_icons（服务链路）
//       ② import handleRecall/TOOLS/OBSERVE_TOOL_NAMES 真实读 .mypi/goal_memory/
// 跑法（重定向日志读，不接管道——test-guard）：
//   npx tsx --import ./src/bin/register-raw-text-loader.mjs src/test/integration/yolo-recall-integration.ts
// =============================================================================

import { strict as assert } from "node:assert";
import { resolve } from "node:path";

import { handleRecall, TOOLS } from "../../openhands-tools/brain-save-mcp.ts";
import { OBSERVE_TOOL_NAMES } from "../../screen-tools/index.ts";

const SCREEN_TOOLS_URL = "http://127.0.0.1:8123/mcp";
const GOAL_MEMORY_ROOT = resolve(process.cwd(), ".mypi", "goal_memory");

let passed = 0;
let failed = 0;

function report(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** 每次调用独立 initialize + tools/call（http-mcp 无状态模式，每 POST 新建 transport） */
async function mcpCall(name: string, args: Record<string, unknown>): Promise<{ result: unknown; error?: unknown }> {
  const post = (body: Record<string, unknown>) =>
    fetch(SCREEN_TOOLS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify(body),
    }).then(async (r) => {
      const text = await r.text();
      const data = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("");
      return JSON.parse(data) as { result?: unknown; error?: unknown };
    });

  await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "yolo-recall-int", version: "0" } } });
  return post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
}

/** 从 tools/call 响应提取文本内容并 JSON.parse（http-mcp 返回 content[0].text） */
function extractText(resp: { result?: unknown }): unknown {
  const result = resp.result as { content?: Array<{ type: string; text?: string }> } | undefined;
  const text = result?.content?.[0]?.text ?? "";
  try { return JSON.parse(text); } catch { return text; }
}

// ---------------------------------------------------------------------------
// 段 ①：screen_icons 真实服务链路（判据 1-4）
// ---------------------------------------------------------------------------

console.log("\n📦 yolo-recall-integration — 段① screen_icons（8123 真实服务）");

const initResp = await mcpCall("screen_icons", {});
const initParsed = extractText(initResp) as { ok?: boolean; error?: string; icons?: unknown[]; count?: number };

report("判据1: 服务可用（tools/call 有结构化返回）", initParsed && typeof initParsed === "object", JSON.stringify(initParsed).slice(0, 120));
report("判据2: screen_icons 真实推理 ok（无 YOLO 引擎加载失败）", initParsed.ok === true && !String(initParsed.error ?? "").includes("YOLO 引擎加载失败"), JSON.stringify(initParsed).slice(0, 200));
if (Array.isArray(initParsed.icons) && initParsed.icons.length > 0) {
  const first = initParsed.icons[0] as Record<string, unknown>;
  report("判据3: icons 元素含 x1/y1/x2/y2/conf（count>0 时）", ["x1", "y1", "x2", "y2", "conf"].every((k) => k in first), JSON.stringify(first));
} else {
  report("判据3: icons 结构（count=0 合法空检测，跳过元素断言）", Array.isArray(initParsed.icons), `count=${initParsed.count}`);
}

// 判据4: 区域参数（用屏幕左上 400x300 小区域——避免越界校验误报）
const regionResp = await mcpCall("screen_icons", { x: 0, y: 0, width: 400, height: 300 });
const regionParsed = extractText(regionResp) as { ok?: boolean; error?: string };
report("判据4: screen_icons 区域参数支持（400x300 子区域推理不报错）", regionParsed.ok === true, JSON.stringify(regionParsed).slice(0, 200));

// ---------------------------------------------------------------------------
// 段 ②：cu_recall 真实记忆召回（判据 5-8）+ 白名单（判据 9）
// ---------------------------------------------------------------------------

console.log("\n📦 yolo-recall-integration — 段② cu_recall（真实 .mypi/goal_memory/）");

report("判据5: brain-save 白名单 4 工具含 cu_recall", TOOLS.length === 4 && TOOLS.some((t) => t.name === "cu_recall"), JSON.stringify(TOOLS.map((t) => t.name)));

const recall1 = await handleRecall({ goalKey: "e2e-mst740nu" }, GOAL_MEMORY_ROOT);
report("判据6: cu_recall 指定 goalKey 召回真实 pitfalls（count≥1）", recall1.ok === true && recall1.count >= 1, `count=${recall1.count} hits=${recall1.hits.length}`);
if (recall1.count > 0) {
  report("判据6b: 命中的是 pitfalls（source 正确）", recall1.hits[0].source === "pitfalls" && recall1.hits[0].goalKey === "e2e-mst740nu", JSON.stringify(recall1.hits[0]).slice(0, 120));
}

const recall2 = await handleRecall({ keywords: ["输入法"] }, GOAL_MEMORY_ROOT);
report("判据7: keywords 子串筛选（全部命中含「输入法」）", recall2.count > 0 && recall2.hits.every((h) => h.content.includes("输入法")), `count=${recall2.count}（已知 e2e-mssfbdih/mssfwtq1/mstfbrze 含）`);

const recall3 = await handleRecall({}, GOAL_MEMORY_ROOT);
report("判据8: 跨 goal 读取（不指定 goalKey → 遍历全部 pitfalls）", recall3.ok === true && recall3.count >= 1, `count=${recall3.count}`);

report("判据9: 观察白名单含 screen_icons", OBSERVE_TOOL_NAMES.includes("screen_icons"), JSON.stringify(OBSERVE_TOOL_NAMES));

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------

console.log(`\n  yolo-recall-integration: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
