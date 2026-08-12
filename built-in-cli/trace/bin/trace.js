#!/usr/bin/env node
// =============================================================================
// mytiny trace 消费 CLI 入口（纯 JS，供 tsx / node 运行）
// 用法: mytiny-trace ls [--json]
//       mytiny-trace show <traceId|前缀> [--json]
//       mytiny-trace html <traceId|前缀> [--out <path>]
//       mytiny-trace review <traceId|前缀> [--json]
//       mytiny-trace help --json
// =============================================================================

import { main } from "../src/index.ts";

const args = process.argv.slice(2);

// help --json（CLI Harness 标准）
if (args.includes("help") || args.includes("--help")) {
  const { helpJson } = await import("../src/index.ts");
  console.log(JSON.stringify(helpJson(), null, 2));
  process.exit(0);
}

main(args).catch((err) => {
  console.error(`[Fatal] mytiny-trace 执行失败: ${err.message}`);
  process.exit(1);
});
