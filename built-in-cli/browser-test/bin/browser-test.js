#!/usr/bin/env node
// =============================================================================
// browser-test CLI 入口（纯 JS 包装器，tsx 运行 src/cli.ts）
// 用法: browser-test open <url> [--wait <ms>] [--json]
//       browser-test read [--selector <css>] [--url <url>] [--json]
//       browser-test assert <selector> [--expect <text>] [--url <url>] [--json]
//       browser-test self-test
//       browser-test help --json
// 环境: BROWSER_TEST_PYTHON 指向含 browser-use/playwright 的 python（未设回退
//       SERVICE_AGENT_SERVER_PY → python / python3）
// =============================================================================

import { main } from "../src/cli.ts";

main(process.argv.slice(2)).catch((err) => {
  console.error(`[Fatal] browser-test 执行失败: ${err.message}`);
  process.exit(1);
});
