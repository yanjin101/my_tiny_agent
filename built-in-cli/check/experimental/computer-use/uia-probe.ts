/**
 * uia-probe.ts — computer-use 无多模态检测实验探针。
 *
 * 调 Windows-MCP Snapshot（use_vision=false，纯 UIA 文本通道），
 * 输出：窗口清单 + 活动窗口 UIA 树 + 交互元素。用于验证
 * "不依赖多模态模型时 UIA 能读到什么"。
 *
 * 用法：
 *   npx tsx --import ./bin/register-raw-text-loader.mjs \
 *     built-in-cli/check/experimental/computer-use/uia-probe.ts [--window <名称片段>]
 *
 * 依赖：npm run mcp:setup（项目 venv 内 Windows-MCP）
 */

import { mcpCallTool } from "../../../../src/tools/builtins/mcp/mcp-call.ts";

async function main() {
  const windowFilter = process.argv.includes("--window")
    ? process.argv[process.argv.indexOf("--window") + 1]
    : "";

  console.log("=== computer-use 无多模态实验探针 ===\n");
  console.log("[1] 调 Windows-MCP Snapshot（use_vision=false，纯 UIA）\n");

  const result = await mcpCallTool.execute(
    { server: "windows", tool: "Snapshot", args: { use_vision: false } },
    {},
  );

  if (result.isError) {
    console.error("❌ Snapshot 失败:", result.errorMessage, result.data);
    process.exit(1);
  }

  const text = result.data as string;

  // Snapshot 返回的 data 是转义文本（\\n 是字面量）——还原为真实换行
  const unescaped = text.replace(/\\n/g, "\n").replace(/\\"/g, '"');

  // 输出元数据（光标/窗口清单）
  console.log("--- 元数据段（前 30 行）---");
  console.log(unescaped.split("\n").slice(0, 30).join("\n"));

  // 输出 UI 树（还原后）
  console.log("\n--- UIA 树（UI Tree: 之后）---");
  const treeStart = unescaped.indexOf("UI Tree:");
  if (treeStart >= 0) {
    const tree = unescaped.slice(treeStart);
    // 完整输出到临时文件，stdout 只给摘要
    const { writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const outFile = join(process.cwd(), ".mypi", "temp", "uia-tree.txt");
    writeFileSync(outFile, tree, "utf-8");
    const lines = tree.split("\n");
    console.log(`树 ${lines.length} 行 → 已存 ${outFile}`);
    console.log(lines.slice(0, 15).join("\n"));
  } else {
    console.log("（Snapshot 未返回 UI Tree——use_ui_tree 可能未生效）");
    console.log(unescaped.slice(0, 1500));
  }

  // 指定窗口过滤（在还原后的树里找）
  if (windowFilter) {
    console.log(`\n--- 过滤窗口 "${windowFilter}" 的树段 ---`);
    const lines = unescaped.split("\n");
    const idx = lines.findIndex((l) =>
      l.startsWith("│") && l.includes(windowFilter)
    );
    if (idx >= 0) {
      console.log(lines.slice(idx, idx + 40).join("\n"));
    } else {
      console.log(`（树中未找到包含 "${windowFilter}" 的行——该窗口内容可能对 UIA 不可见）`);
    }
  }

  console.log("\n=== 探针结束 ===");
}

main().catch((e) => {
  console.error("探针异常:", e);
  process.exit(1);
});
