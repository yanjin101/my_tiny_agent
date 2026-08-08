// =============================================================================
// test-guard：kimi-code 外部阻断级 hook（PreToolUse / Bash）
// 创建日期: 2026-08-09
// 场景: 强制拦截「测试命令 + 管道缓冲」模式（npm test | tail / grep / head）——
//      管道缓冲吞掉实时输出，测试挂起时无法判断进度，是阻塞式跑测试的元凶。
// 事件: PreToolUse，matcher 匹配 Bash 类工具
// 退出码: 0=放行，2=阻断（stderr 作为阻断原因反馈给 agent）
// 注意: fail-open——脚本出错/超时默认放行，不阻断正常工作
// 教训(2026-08-09): v1 曾内置"测试前自动杀残留 node 进程"，在真实环境误杀
//      38 个 node 进程（含 MCP server）。清理类逻辑绝不能在 hook 内自动全杀，
//      已拆为独立 dry-run 脚本 kill-test-procs.mjs（默认只报告，--kill 才执行）。
// =============================================================================

let input = {};
try {
  input = JSON.parse(await readStdin());
} catch {
  process.exit(0); // 解析失败 fail-open
}

// ---- 项目白名单：只约束 my_tiny_agent（kimi hook 仅用户级注册，全局生效；
// 不加白名单会污染其他项目——其他项目的 `npm test | tail` 也会被拦 + 依赖本脚本路径）。
// 事件 JSON 带 cwd 字段（官方事件格式），按 cwd 过滤：非本项目的会话直接放行。
if (!/D:[/\\]learn[/\\]my_tiny_agent/i.test(input.cwd ?? "")) process.exit(0);

const toolName = input.toolName ?? input.tool_name ?? "";
const toolInput = input.toolInput ?? input.tool_input ?? {};
const command = typeof toolInput.command === "string" ? toolInput.command : "";

// 只关心 Bash 类工具
if (!/bash/i.test(toolName)) process.exit(0);

// 测试类命令：npm test / npm run test / npm run verify / npm run check / npx tsx run-all
const isTestCmd = /(npm\s+(run\s+)?(test|verify|check)\b|npx\s+tsx[^\n]*run-all\.ts)/i.test(command);
// 管道缓冲：| tail / grep / head / less / more / wc / sed / awk
const hasPipeFilter = /\|\s*(tail|grep|head|less|more|wc|sed|awk)\b/i.test(command);

// ---- 拦截：测试命令 + 管道缓冲 ----
if (isTestCmd && hasPipeFilter) {
  console.error(
    "⛔ test-guard: 检测到「测试命令 + 管道缓冲」模式（实时输出会被 tail/grep 吞掉，" +
    "测试挂起时无法判断进度）。请改为：直接 npm test（输出实时可见）；" +
    "或如需留存日志用重定向到文件：npm test > 日志文件 2>&1。",
  );
  process.exit(2);
}

process.exit(0);

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
  });
}
