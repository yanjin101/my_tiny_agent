// =============================================================================
// built-in-cli/service/verify-agent-server.ts — agent-server service 常态化集成验证
// 实例：project_develop_docs/instance_workflow/integration-test/agent-server-service.md
// 判据表 A-F（预期行为 → 可验证判据，integration-test-workflow 模板）：
//   A 配置生效：SERVICE_AGENT_SERVER_PY 设 → serviceDefs 含 agent-server；未设 → 跳过（B1 回归）
//   B start 拉起壳：serviceStart → procs 含 agent-server + 端口 8000 就绪（/api/conversations/search 200）
//   C stop 杀净：serviceStop → agent_server 进程消失 + 端口 8000 释放
//   D status 活性：status 显示 agent-server running（start 后）/ stopped（stop 后）
//   E 唯一启动路径：全仓 grep 手动拉起 agent_server 残留（除 service-manager 定义 + 本脚本）零命中
//   F 孤儿兜底：手动起 agent_server 进程 → serviceStop → 孤儿被 commandline 匹配杀（坑 51 回归）
// 前置：SERVICE_AGENT_SERVER_PY 指向 openhands python 环境（未设 → A/E 静态 + B-F SKIP）
// 用法：SERVICE_AGENT_SERVER_PY=<python> SERVICE_AGENT_SERVER_CWD=<dir> npx tsx built-in-cli/service/verify-agent-server.ts
// 输出：逐判据 PASS / FAIL / SKIP；任一 FAIL → exit 1
// =============================================================================

import { execSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { serviceDefs, createServiceManager, PORTS, portListenPids, ROOT } from "./service-manager.ts";

const agentServerPy = process.env.SERVICE_AGENT_SERVER_PY;
const agentServerCwd = process.env.SERVICE_AGENT_SERVER_CWD;

let passed = 0;
let failed = 0;
let skipped = 0;

function report(code: string, label: string, ok: boolean, detail: string, isSkip = false): void {
  if (isSkip) { skipped++; console.log(`  [SKIP] ${code} ${label}: ${detail}`); return; }
  if (ok) { passed++; console.log(`  [PASS] ${code} ${label}: ${detail}`); }
  else { failed++; console.log(`  [FAIL] ${code} ${label}: ${detail}`); }
}

const env = { projectRoot: ROOT, agentServerPy: agentServerPy ?? undefined, agentServerCwd: agentServerCwd ?? undefined };

// ---- 判据 A：配置生效 ----
const defs = serviceDefs(env);
const hasAgentServer = defs.some((d) => d.key === "agent-server");
if (agentServerPy !== undefined && agentServerPy.length > 0) {
  report("A", "配置生效（设 SERVICE_AGENT_SERVER_PY → serviceDefs 含 agent-server）", hasAgentServer,
    hasAgentServer ? `serviceDefs 含 agent-server（port ${PORTS.agentServer}）` : "serviceDefs 不含 agent-server（异常）");
} else {
  report("A", "配置生效（未设 → 跳过，B1 回归）", !hasAgentServer,
    !hasAgentServer ? "未设 SERVICE_AGENT_SERVER_PY → serviceDefs 正确跳过 agent-server" : "未设却含 agent-server（异常）");
}

// ---- 判据 E：唯一启动路径（静态 grep，不依赖环境）----
function scanManualLaunch(): string[] {
  // 全仓 .ts/.sh/.md 找"手动拉起 agent_server"形态（python -m openhands.agent_server / spawn agent_server）
  // 排除：service-manager.ts（serviceDefs 定义）/ verify-agent-server.ts（本脚本）/ node_modules/.git
  const hits: string[] = [];
  const skip = new Set(["node_modules", ".git", ".mypi"]);
  const ignoreFiles = new Set(["service-manager.ts", "verify-agent-server.ts"]);
  const walk = (dir: string) => {
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const e of entries) {
      const full = join(dir, e);
      let st: ReturnType<typeof statSync>;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        if (!skip.has(e)) walk(full);
        continue;
      }
      if (!/\.(ts|sh|bat|ps1)$/.test(e)) continue; // 只扫可执行脚本——.md 文档里的命令说明是描述，不是拉起行为
      if (ignoreFiles.has(e)) continue;
      try {
        const content = readFileSync(full, "utf-8");
        // 手动拉起形态：spawn/exec 调 agent_server（serviceDefs 定义在 service-manager.ts 已排除）
        if (/spawn(Sync)?\([^)]*agent_server|exec(Sync)?\([^)]*agent_server/.test(content)) {
          hits.push(full.replace(ROOT + "\\", "").replace(/\\/g, "/"));
        }
      } catch { /* ignore */ }
    }
  };
  walk(ROOT);
  return hits;
}
const manualHits = scanManualLaunch();
report("E", "唯一启动路径（无手动拉起残留）", manualHits.length === 0,
  manualHits.length === 0 ? "全仓无手动拉起 agent_server 脚本（仅 service-manager serviceDefs）" : `发现手动拉起引用: ${manualHits.join(", ")}`);

// ---- 前置：B-F 需要真实 openhands 环境 ----
if (agentServerPy === undefined || agentServerPy.length === 0) {
  report("B", "start 拉起壳", false, "SERVICE_AGENT_SERVER_PY 未设（openhands python 环境未配置）——SKIP", true);
  report("C", "stop 杀净", false, "同上——SKIP", true);
  report("D", "status 活性", false, "同上——SKIP", true);
  report("F", "孤儿兜底", false, "同上——SKIP", true);
  console.log(`\nverify:agent-server 结果: ${passed} PASS, ${failed} FAIL, ${skipped} SKIP`);
  console.log("提示: 配置 SERVICE_AGENT_SERVER_PY=<python>（openhands 环境）后重跑可验证 B-F");
  process.exit(failed > 0 ? 1 : 0);
}

// ---- 判据 B：start 拉起壳 + 端口就绪 ----
const mgr = createServiceManager(env);
// 清场：B 前先 serviceStop（幂等——残留 pid 文件/进程会导致 ERR_SERVICE_RUNNING 误报）
try { await mgr.serviceStop(); } catch { /* 已 stopped 则忽略 */ }
let startResult: { status: string; procs: string[] } | null = null;
try {
  startResult = await mgr.serviceStart();
  const inProcs = startResult.procs.includes("agent-server");
  report("B", "start 拉起壳（procs 含 agent-server）", inProcs,
    inProcs ? `procs: ${startResult.procs.join(", ")}` : `procs 缺 agent-server: ${startResult.procs.join(", ")}`);
  // 端口就绪：/api/conversations/search 200
  let ready = false;
  try {
    const r = await fetch(`http://127.0.0.1:${PORTS.agentServer}/api/conversations/search?limit=1`, { signal: AbortSignal.timeout(5000) });
    ready = r.ok;
    report("B2", "端口 8000 就绪（/api/conversations/search 200）", ready, ready ? `HTTP ${r.status}` : `HTTP ${r.status}`);
  } catch (e) {
    report("B2", "端口 8000 就绪", false, `fetch 失败: ${e instanceof Error ? e.message : String(e)}`);
  }
} catch (e) {
  const err = e as { message?: string; stderr?: string; status?: number };
  report("B", "start 拉起壳", false, `serviceStart 失败: ${(err.message ?? "").slice(0, 200)} | stderr: ${JSON.stringify((err.stderr ?? "").slice(0, 300))} | status: ${err.status}`);
}

// ---- 判据 D：status 活性（start 后 running）----
if (startResult !== null) {
  try {
    const st = await mgr.serviceStatus();
    const agent = st.procs.find((p) => p.key === "agent-server");
    report("D", "status 显示 agent-server running（start 后）", agent !== undefined && agent.alive,
      agent ? `alive=${agent.alive}` : "status 无 agent-server");
  } catch (e) {
    report("D", "status 活性", false, `serviceStatus 失败: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---- 判据 F：孤儿兜底（手动起 agent_server → stop → 被杀）----
// 用不同端口（8001）起一个孤儿 agent_server，serviceStop 后应被 commandline 匹配杀
if (agentServerPy !== undefined) {
  let orphan: ReturnType<typeof spawn> | null = null;
  try {
    orphan = spawn(agentServerPy, ["-m", "openhands.agent_server", "--port", "8001"], {
      cwd: agentServerCwd, stdio: "ignore", detached: true, shell: true,
    });
    orphan.unref();
    // 等进程起来
    await new Promise((r) => setTimeout(r, 5000));
    const orphans = await mgr.serviceStop();
    const matched = orphans.killed.some((k) => k.includes("agent_server") || k.includes("agent-server")) ||
      orphans.orphans.some((k) => k.includes("agent_server") || k.includes("agent-server"));
    report("F", "孤儿兜底（手动 agent_server → stop 被 commandline 匹配杀）", matched,
      `serviceStop killed=${orphans.killed.join(",")} orphans=${orphans.orphans.join(",")}`);
  } catch (e) {
    report("F", "孤儿兜底", false, `异常: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    // 兜底清理：若孤儿没被杀，手动杀
    if (orphan !== null && orphan.exitCode === null) {
      try { orphan.kill(); } catch { /* ignore */ }
    }
  }
} else {
  report("F", "孤儿兜底", false, "SERVICE_AGENT_SERVER_PY 未设——SKIP", true);
}

// ---- 判据 C：stop 杀净（进程消失 + 端口释放）——F 已调 stop，此处再验证端口 ----
// 注意：判据 B 起的是 service 管理的壳（正常生命周期），F 的 stop 已停掉；此处验证端口 8000 释放
// 若 B 成功拉起过，F 的 serviceStop 应已停掉全部 service（含 agent-server）——验证端口释放
{
  const pids = portListenPids(PORTS.agentServer);
  report("C", "stop 杀净（端口 8000 释放）", pids.length === 0,
    pids.length === 0 ? "端口 8000 无监听（已释放）" : `端口 8000 仍被 PID ${pids.join(",")} 监听`);
}

console.log(`\nverify:agent-server 结果: ${passed} PASS, ${failed} FAIL, ${skipped} SKIP`);
process.exit(failed > 0 ? 1 : 0);
