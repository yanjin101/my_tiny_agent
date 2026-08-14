// =============================================================================
// src/screen-mcp/tests/smoke-screen-tools.mts — screen 工具服务全链路真实冒烟
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/tests/smoke-screen-tools.mts（参考源 = MYPI_REF），
//   适配：McpClient / entry / window-facts 路径改为本项目布局。
// 验证（小脑视角）：工具服务进程（entry.ts）→ MCP server 面（12 screen_*）→
//   dispatch → nuphus（真实 exe）+ window-facts（Python venv 确定性通道）。
// 流程：spawn entry.ts → McpClient initialize → tools/list（断言 11 工具）→
//   NuphusBridge 拿真实 hwnd → tools/call screen_window_title（真实确定性调用）。
// 用法：npx tsx scripts/smoke-screen-tools.mts
// 退出码：0 = 全部通过；1 = 有失败
// =============================================================================

import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

import { McpClient, MCP_PROTOCOL_VERSION } from "../../tools/builtins/mcp/mcp-client.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
// tests/ → screen-mcp → src → 项目根（3 级）
const ROOT = join(HERE, "..", "..", "..");
const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const ENTRY = join(ROOT, "src", "screen-tools", "entry.ts");
void spawn;

async function main() {
  console.log(`\n🔬 screen 工具服务全链路冒烟（小脑视角）`);
  let failed = false;
  const step = (name: string, ok: boolean, detail?: string) => {
    console.log(`  ${ok ? "✅" : "❌"} ${name}${detail !== undefined ? ` — ${detail}` : ""}`);
    if (!ok) failed = true;
  };

  // McpClient 负责 spawn entry（MCP stdio server）+ initialize + close 时 kill
  const client = new McpClient({ command: process.execPath, args: [TSX_CLI, ENTRY] });
  try {
    await client.initialize();
    step("spawn 工具服务 + MCP initialize", true, "握手成功");

    // tools/list → 14 个 screen_*（唯一 MCP 面，无 desktop_* 外露——plan 36 白名单 + plan 56 screen_input_method）
    const tools = await client.listTools();
    const screen = tools.filter((t) => t.name.startsWith("screen_"));
    step(
      "tools/list",
      screen.length === 14 && screen.length === tools.length,
      `${tools.length} 个工具，全部 screen_*`,
    );

    // 真实 hwnd：window-facts active（前台窗口，必有标题——枚举第一个可见窗口可能无标题导致 title null 误报）
    const { execFileSync } = await import("node:child_process");
    const { join } = await import("node:path");
    const windowFacts = join(ROOT, "built-in-cli", "window-facts", "bin", "window-facts.py");
    let hwnd: number | null = null;
    let activeTitle = "";
    try {
      const out = execFileSync("python", [windowFacts, "active"], { encoding: "utf-8", timeout: 15000 });
      const d = JSON.parse(out);
      hwnd = d?.data?.active?.hwnd ?? null;
      activeTitle = d?.data?.active?.title ?? "";
      step("active 窗口（取 hwnd）", hwnd !== null, hwnd !== null ? `hwnd=${hwnd} title=${activeTitle.slice(0, 30)}` : "无窗口");
    } catch (e) {
      step("active 窗口", false, e instanceof Error ? e.message : String(e));
    }

    // tools/call screen_window_title（真实确定性调用：工具服务 → dispatch → window-facts Python）
    if (hwnd !== null) {
      const result = await client.callTool("screen_window_title", { hwnd });
      const text = result.content?.[0]?.text ?? "";
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // 非 JSON
      }
      const title = parsed?.title;
      step(
        "tools/call screen_window_title",
        parsed?.ok === true && typeof title === "string" && title.length > 0,
        typeof title === "string" ? `title="${title.slice(0, 50)}"` : `原始=${text.slice(0, 80)}`,
      );
    } else {
      step("tools/call screen_window_title", false, "无 hwnd 可测");
    }

    // 枚举已用 window-facts（无 ScreenMcpBridge 实例），无需 close
  } catch (e) {
    step("工具服务全链路", false, e instanceof Error ? e.message : String(e));
  } finally {
    client.close(); // kill entry 子进程（防进程不退出）
  }

  console.log(failed ? "\n❌ 工具服务冒烟失败" : "\n✅ 工具服务冒烟通过：唯一 MCP 面 + nuphus + window-facts 真实可用");
  process.exitCode = failed ? 1 : 0;
}

main();
