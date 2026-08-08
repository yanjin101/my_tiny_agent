#!/usr/bin/env node
// =============================================================================
// kill-test-procs：残留测试进程清理工具（dry-run 默认）
// 创建日期: 2026-08-09
// 场景: 测试进程残留（Ctrl+C/杀 bash 层只杀父进程，node 子进程变孤儿）会拖死
//      后续测试。本脚本枚举并清理残留测试进程。
// 安全: 默认 dry-run 只列出候选不杀；--kill 显式执行杀。
//      精确匹配测试命令模式，绝不全杀（v1 hook 误杀 38 个 node 进程的教训）。
// 用法: node kill-test-procs.mjs          # 列出候选
//       node kill-test-procs.mjs --kill   # 清理
// =============================================================================

import { spawnSync } from "node:child_process";

const KILL = process.argv.includes("--kill");

// 精确匹配：只匹配测试相关命令（run-all / tmp-*.ts / npm test|verify 的 node 层）
const pattern =
  "run-all\\.ts|tmp-[a-z]+\\.ts|npm-cli\\.js.*\\b(test|verify)\\b";

const script = `
$self = $PID
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.ProcessId -ne $self -and $_.CommandLine -and $_.CommandLine -match '${pattern}'
}
$procs | ForEach-Object { Write-Output ($_.ProcessId.ToString() + "|" + $_.CommandLine) }
`;

const r = spawnSync("powershell", ["-NoProfile", "-Command", script], {
  timeout: 8000,
  encoding: "utf8",
  windowsHide: true,
});

const lines = (r.stdout || "").split("\n").filter((l) => l.trim());
if (lines.length === 0) {
  console.log("test-guard: 无残留测试进程");
  process.exit(0);
}

console.log(`test-guard: 发现 ${lines.length} 个候选残留测试进程：`);
for (const l of lines) {
  const [pid, ...cmd] = l.split("|");
  console.log(`  PID ${pid}: ${cmd.join("|").slice(0, 120)}`);
}

if (!KILL) {
  console.log("test-guard: dry-run，未执行清理。确认后用 --kill 清理。");
  process.exit(0);
}

const killScript = `
$self = $PID
$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.ProcessId -ne $self -and $_.CommandLine -and $_.CommandLine -match '${pattern}'
}
foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Output ("test-guard: 已清理 " + $procs.Count + " 个残留测试进程")
`;
const kr = spawnSync("powershell", ["-NoProfile", "-Command", killScript], {
  timeout: 8000,
  encoding: "utf8",
  windowsHide: true,
});
console.log((kr.stdout || "").trim() || `test-guard: 清理完成（exit ${kr.status}）`);
