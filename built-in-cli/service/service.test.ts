// =============================================================================
// 测试：service（App 级进程管理）——mock 化单测（不真实拉起进程）
// 覆盖（plan 验收标准 + 对抗式审查 F1-F5 处置）：
//   1 pid 文件读写（writePidFile/readPidFile 到临时目录）
//   2 端口预检 portListenPids（mock execSync 返回 PID）
//   3 进程树判断 pidDescendsFrom（mock execSync 返回父 PID 链）
//   4 孤儿枚举 killOrphans（mock execFile 返回 PID 列表 + mock execSync taskkill）
//   5 serviceStart 防重（已有 pid 文件且全部存活 → ERR_SERVICE_RUNNING）+ 增量补拉
//     （F1：部分存活 → 只补拉缺失条目，不动存活服务，保留原 started_at）
//   6 serviceDefs 服务定义正确（screen-tools 8123 / openhands-mcp 8130 / brain-dashboard 8124 / e2e-mcp 8126 / agent-server 8000，无盘符字面量）
//   7 brain-dashboard-server 端点（plan 28：静态 200 + HTML 注入 + 壳不可达 502 结构化错误 + 壳可达透传）
// 补充：serviceStart 端口占用 → ERR_SERVICE_PORT_BUSY；成功路径全链路（Start-Process PID → readyCheck → 写 pid 文件）
// 对抗式审查处置：F2 taskkill 失败分支（Get-Process 确认——活保条目重试 / 死移除条目）；
//   F4 env 数值非法回退默认；F5 ORPHAN_PATTERNS 精确化 idle-watchdog\.ts
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { ServiceIo } from "./types.ts";
import { startBrainDashboardServer } from "./brain-dashboard-server.ts";
import { CASCADE_WITH_AGENT_SERVER, createWatchdog, parsePositiveNumber, watchdogTick } from "./idle-watchdog.ts";
import { createServiceManager, killOrphans, pidDescendsFrom, portListenPids, PORTS, ROOT, serviceDefs } from "./service-manager.ts";

/** mock io：未覆盖的副作用一律抛错（防静默绕过），测试显式注入需要的部分 */
function makeIo(over: Partial<ServiceIo>): ServiceIo {
  return {
    execSync: (cmd) => {
      throw new Error(`unexpected execSync: ${cmd}`);
    },
    execFileP: async () => "",
    fetch: async () => new Response("", { status: 200 }),
    ...over,
  };
}

/** 轮询等待条件成立（超时抛错）——createWatchdog 异步 tick 测试用 */
async function waitFor(cond: () => boolean, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`waitFor 超时（${ms}ms）: ${what}`);
}

/** mock WebSocket（记录端 C 服务端直连测试；对齐 transport-openhands.test.ts 的 MockWebSocket 范式） */
class MockWebSocket {
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor(url: string) {
    this.url = url;
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.onclose?.();
  }
  /** 测试辅助：模拟壳推送一条原始事件（文本 JSON） */
  emit(raw: unknown): void {
    this.onmessage?.({ data: typeof raw === "string" ? raw : JSON.stringify(raw) });
  }
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 service（App 级进程管理）");

  // ---- 1 pid 文件读写（临时目录）----
  test("pid 文件读写：临时目录往返（writePidFile → readPidFile）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const mgr = createServiceManager({ projectRoot: tmp });
      assert.equal(mgr.readPidFile(), null, "初始无 pid 文件 → null");
      mgr.writePidFile({ started_at: "2026-08-09T00:00:00.000Z", procs: { "screen-tools": { pid: 123, port: 8123 } } });
      const read = mgr.readPidFile();
      assert.equal(read?.started_at, "2026-08-09T00:00:00.000Z");
      assert.equal(read?.procs["screen-tools"]?.pid, 123);
      assert.equal(read?.procs["screen-tools"]?.port, 8123);
      // 默认 pid 文件路径 = <projectRoot>/.mypi/service/service.pid.json
      assert.ok(existsSync(join(tmp, ".mypi", "service", "service.pid.json")), "pid 文件落盘在 .mypi/service/");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 2 端口预检 portListenPids ----
  test("portListenPids：mock execSync 返回 PID 列表 → 数字数组", () => {
    const io = makeIo({ execSync: () => "1234\r\n5678\r\n" });
    assert.deepEqual(portListenPids(8123, io), [1234, 5678]);
  });
  test("portListenPids：空输出/命令失败 → 空数组（端口空闲）", () => {
    assert.deepEqual(portListenPids(8123, makeIo({ execSync: () => "" })), []);
    assert.deepEqual(portListenPids(8123, makeIo({ execSync: () => { throw new Error("ps fail"); } })), []);
  });

  // ---- 3 进程树判断 pidDescendsFrom ----
  test("pidDescendsFrom：mock execSync 返回父 PID 链（5001→5002→5003）", () => {
    const parents: Record<string, string> = { "5001": "5002", "5002": "5003", "5003": "5003" };
    const io = makeIo({
      execSync: (cmd) => {
        const m = cmd.match(/ProcessId=(\d+)/);
        return `${parents[m?.[1] ?? ""] ?? ""}\r\n`;
      },
    });
    assert.equal(pidDescendsFrom(5001, 5003, io), true, "子孙链命中 ancestor");
    assert.equal(pidDescendsFrom(5002, 5002, io), true, "相等即命中（Start-Process 父 pid 直接是监听者）");
    assert.equal(pidDescendsFrom(5001, 9000, io), false, "不在链上 → false");
    assert.equal(pidDescendsFrom(5003, 5001, io), false, "反向不成立");
  });

  // ---- 4 孤儿枚举 killOrphans ----
  test("killOrphans：mock execFileP 返回 PID 列表 → taskkill /T 逐个杀", async () => {
    const calls: string[] = [];
    const io = makeIo({
      execFileP: async (cmd, args) => {
        assert.equal(cmd, "powershell", "枚举用 PowerShell");
        assert.ok(args.join(" ").includes("Get-CimInstance"), "CIM 查询");
        return "1111\r\n2222\r\n";
      },
      execSync: (cmd) => { calls.push(cmd); return ""; },
    });
    const killed = await killOrphans(io);
    assert.deepEqual(killed, ["1111", "2222"]);
    assert.equal(calls.length, 2, "两个 PID 各 taskkill 一次");
    assert.ok(calls.every((c) => /^taskkill \/F \/T \/PID \d+$/.test(c)), `taskkill 格式（实测 ${calls.join(" | ")}）`);
  });
  test("killOrphans：taskkill 失败（已退出）→ 跳过不中断", async () => {
    const io = makeIo({
      execFileP: async () => "1111\r\n",
      execSync: () => { throw new Error("已退出"); },
    });
    assert.deepEqual(await killOrphans(io), [], "杀不动的跳过");
  });

  // ---- 5 serviceStart 防重 + 增量补拉（F1）----
  test("serviceStart：已有 pid 文件且全部存活 → ERR_SERVICE_RUNNING（并发 start 防重，增量模式不破坏）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const mgr = createServiceManager(
        { projectRoot: tmp },
        makeIo({ execSync: (cmd) => (cmd.includes("Get-Process") ? "1\r\n" : "9999\r\n") }),
      );
      // 全部 defs 条目存活（agent-server 未配置 → defs = screen-tools/openhands-mcp/brain-dashboard/e2e-mcp/brain-link）
      mgr.writePidFile({
        started_at: "2026-01-01T00:00:00.000Z",
        procs: {
          "screen-tools": { pid: 12345, port: 8123 },
          "openhands-mcp": { pid: 12346, port: 8130 },
          "brain-dashboard": { pid: 12347, port: 8124 },
          "e2e-mcp": { pid: 12348, port: 8126 },
          "brain-link": { pid: 12349, port: 8125 },
        },
      });
      await assert.rejects(mgr.serviceStart(), /ERR_SERVICE_RUNNING/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("serviceStart：pid 文件部分存活（agent-server 被 watchdog 回收）→ 增量补拉缺失条目，不动存活服务", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const calls: string[] = [];
      let netConnCalls = 0;
      const io = makeIo({
        execSync: (cmd) => {
          calls.push(cmd);
          if (cmd.includes("Get-Process")) {
            // 常驻 5 服务存活（12345/12346/12347/12348/12349）；idle-watchdog 死条目（7777，回收后 watchdog 已退出）
            const m = cmd.match(/Process -Id (\d+)/);
            const pid = Number(m?.[1]);
            return pid === 7777 ? "0\r\n" : "1\r\n";
          }
          if (cmd.includes("Get-NetTCPConnection")) {
            netConnCalls++;
            // 第 1 次 = 补拉项端口预检（agent-server 8000）→ 空闲；第 2 次 = PID 校验 → 本次启动 PID 监听
            return netConnCalls <= 1 ? "" : "8888\r\n";
          }
          if (cmd.includes("Start-Process")) return "8888\r\n";
          if (cmd.includes("ParentProcessId")) return "9999\r\n";
          return "";
        },
        fetch: async () => new Response("", { status: 200 }),
      });
      const mgr = createServiceManager({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp }, io);
      // 场景（watchdog 回收后）：agent-server 条目已移除（回收）+ idle-watchdog 条目在但进程已退出 + 常驻 5 服务存活（含 brain-link，plan 34 托管）
      mgr.writePidFile({
        started_at: "2026-08-11T00:00:00.000Z",
        procs: {
          "screen-tools": { pid: 12345, port: 8123 },
          "openhands-mcp": { pid: 12346, port: 8130 },
          "brain-dashboard": { pid: 12347, port: 8124 },
          "e2e-mcp": { pid: 12348, port: 8126 },
          "brain-link": { pid: 12349, port: 8125 },
          "idle-watchdog": { pid: 7777 },
        },
      });
      const r = await mgr.serviceStart();
      assert.equal(r.status, "ok");
      assert.equal(r.mode, "incremental", "部分存活 → 增量模式");
      assert.deepEqual(r.procs, ["agent-server", "idle-watchdog"], "只补拉缺失条目（agent-server 条目缺失 + idle-watchdog 进程死）");
      // 存活服务不动：Start-Process 只发生 2 次（agent-server + idle-watchdog），不含 screen-tools
      const startCmds = calls.filter((c) => c.includes("Start-Process"));
      assert.equal(startCmds.length, 2, `只 Start-Process 补拉项（实测 ${startCmds.length} 次）`);
      assert.ok(startCmds.every((c) => !c.includes("http-entry-screen.ts")), "存活服务 screen-tools 不重拉");
      // pid 文件：保留存活条目（原 PID）+ 新增补拉条目；started_at 保留原值
      const pf = mgr.readPidFile();
      assert.equal(pf?.started_at, "2026-08-11T00:00:00.000Z", "增量保留原 started_at");
      assert.equal(pf?.procs["screen-tools"]?.pid, 12345, "存活条目保留原 PID（不动进程）");
      assert.equal(pf?.procs["openhands-mcp"]?.pid, 12346, "存活条目保留原 PID");
      assert.equal(pf?.procs["brain-dashboard"]?.pid, 12347, "存活条目保留原 PID");
      assert.equal(pf?.procs["e2e-mcp"]?.pid, 12348, "存活条目保留原 PID");
      assert.equal(pf?.procs["brain-link"]?.pid, 12349, "存活条目保留原 PID（brain-link，plan 34 托管）");
      assert.equal(pf?.procs["agent-server"]?.pid, 8888, "补拉 agent-server 条目写入");
      assert.equal(pf?.procs["idle-watchdog"]?.pid, 8888, "补拉 idle-watchdog 条目写入");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("serviceStart：级联回收后（plan 39——agent-server + e2e-mcp/brain-link/openhands-mcp 条目全移除）→ 增量补拉全部 4 项", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const calls: string[] = [];
      let netConnCalls = 0;
      const io = makeIo({
        execSync: (cmd) => {
          calls.push(cmd);
          if (cmd.includes("Get-Process")) {
            // 存活：screen-tools/brain-dashboard；死：idle-watchdog（回收后 watchdog 已退出）
            const m = cmd.match(/Process -Id (\d+)/);
            const pid = Number(m?.[1]);
            return pid === 7777 ? "0\r\n" : "1\r\n";
          }
          if (cmd.includes("Get-NetTCPConnection")) {
            netConnCalls++;
            // 预检轮：4 个补拉项端口预检全部空闲；PID 校验轮：返回监听 PID（每次都是 8888 则全过）
            return netConnCalls <= 4 ? "" : "8888\r\n";
          }
          if (cmd.includes("Start-Process")) return "8888\r\n";
          if (cmd.includes("ParentProcessId")) return "9999\r\n";
          return "";
        },
        fetch: async () => new Response("", { status: 200 }),
      });
      const mgr = createServiceManager({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp }, io);
      // 场景（级联回收后）：依赖壳的 4 项（agent-server + e2e-mcp + brain-link + openhands-mcp）条目已移除，
      // 仅保留 screen-tools/brain-dashboard（不依赖壳，静态页保留）+ idle-watchdog 死条目
      mgr.writePidFile({
        started_at: "2026-08-13T00:00:00.000Z",
        procs: {
          "screen-tools": { pid: 12345, port: 8123 },
          "brain-dashboard": { pid: 12347, port: 8124 },
          "idle-watchdog": { pid: 7777 },
        },
      });
      const r = await mgr.serviceStart();
      assert.equal(r.status, "ok");
      assert.equal(r.mode, "incremental", "部分存活 → 增量模式");
      assert.deepEqual(r.procs, ["openhands-mcp", "e2e-mcp", "brain-link", "agent-server", "idle-watchdog"], "级联回收后补拉全部依赖壳服务 + 壳 + watchdog（serviceDefs 定义序）");
      const pf = mgr.readPidFile();
      assert.equal(pf?.procs["screen-tools"]?.pid, 12345, "screen-tools 条目保留（存活不动）");
      assert.equal(pf?.procs["brain-dashboard"]?.pid, 12347, "brain-dashboard 条目保留（存活不动）");
      assert.equal(pf?.procs["agent-server"]?.pid, 8888, "补拉 agent-server");
      assert.equal(pf?.procs["e2e-mcp"]?.pid, 8888, "补拉 e2e-mcp（随壳同生共死）");
      assert.equal(pf?.procs["brain-link"]?.pid, 8888, "补拉 brain-link");
      assert.equal(pf?.procs["openhands-mcp"]?.pid, 8888, "补拉 openhands-mcp");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("serviceStart：stale pid 文件（进程已死）→ 清理后重拉，不报 RUNNING", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const mgr = createServiceManager(
        { projectRoot: tmp },
        makeIo({
          execSync: (cmd) => {
            if (cmd.includes("Get-Process")) return "0\r\n"; // 进程已死 → stale
            if (cmd.includes("Get-NetTCPConnection")) return ""; // 端口空闲
            return "4242"; // Start-Process 拿 PID
          },
          fetch: async () => new Response("", { status: 200 }),
        }),
      );
      mgr.writePidFile({ started_at: "2026-01-01T00:00:00.000Z", procs: { "screen-tools": { pid: 12345, port: 8123 } } });
      const r = await mgr.serviceStart();
      assert.equal(r.status, "ok", "stale 清理后成功拉起");
      assert.ok(!existsSync(join(tmp, ".mypi", "service", "service.pid.json")) === false, "新 pid 文件写入");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 补充：端口预检 / 成功路径 ----
  test("serviceStart：端口被外部程序占用 → ERR_SERVICE_PORT_BUSY（坑 57 前置检查；命令行不匹配 ORPHAN_PATTERNS 不自动清理）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const calls: string[] = [];
      const mgr = createServiceManager(
        { projectRoot: tmp },
        makeIo({
          execSync: (cmd) => {
            calls.push(cmd);
            if (cmd.includes("Get-NetTCPConnection")) return "4321\r\n"; // 端口预检 → PID 4321 监听
            if (cmd.includes("CommandLine")) return "C:\\Program Files\\OtherApp\\svc.exe\r\n"; // 外部程序命令行（不匹配 ORPHAN_PATTERNS）
            return "";
          },
        }),
      );
      await assert.rejects(mgr.serviceStart(), /ERR_SERVICE_PORT_BUSY/);
      assert.ok(!calls.some((c) => c.includes("taskkill")), "外部占用 → 不自动 taskkill（保持报错语义，由用户处理）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("serviceStart：端口被本项目残留进程占用（命令行匹配 ORPHAN_PATTERNS）→ 自动 taskkill 清理并继续启动（坑 57 补丁：start 侧孤儿兜底）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const taskkills: string[] = [];
      let netConnCalls = 0;
      const io = makeIo({
        execSync: (cmd) => {
          if (cmd.includes("Get-NetTCPConnection")) {
            netConnCalls++;
            // 端口预检：第 1 次（screen-tools 8123）→ 残留进程 PID 1111 占用；其余 4 端口空闲；
            // PID 校验轮（netConnCalls > 5）→ 本次启动 PID 12345 监听
            return netConnCalls === 1 ? "1111\r\n" : netConnCalls <= 5 ? "" : "12345\r\n";
          }
          if (cmd.includes("CommandLine")) return "node C:/svc/node_modules/tsx/dist/cli.mjs C:/svc/src/screen-tools/http-entry-screen.ts --port 8123\r\n"; // 残留进程指纹（命中 ORPHAN_PATTERNS 的 http-entry-screen）
          if (cmd.includes("taskkill")) {
            taskkills.push(cmd);
            return "";
          }
          if (cmd.includes("Start-Process")) return "12345\r\n";
          if (cmd.includes("ParentProcessId")) return "9999\r\n";
          return "";
        },
        fetch: async () => new Response("", { status: 200 }),
      });
      const mgr = createServiceManager({ projectRoot: tmp }, io);
      const r = await mgr.serviceStart();
      assert.equal(r.status, "ok", "残留进程清理后继续启动（不再报 PORT_BUSY）");
      assert.deepEqual(taskkills, ["taskkill /F /T /PID 1111"], "残留 PID 被自动 taskkill 清理（同 killOrphans 格式）");
      assert.deepEqual(r.procs, ["screen-tools", "openhands-mcp", "brain-dashboard", "e2e-mcp", "brain-link"], "清理后拉起全部服务");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("serviceStart 成功路径：Start-Process 拿 PID → readyCheck → PID 校验 → 写 pid 文件", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const calls: string[] = [];
      let netConnCalls = 0;
      const io = makeIo({
        execSync: (cmd) => {
          calls.push(cmd);
          if (cmd.includes("Get-NetTCPConnection")) {
            netConnCalls++;
            // 前 5 次 = 端口预检（8123 + 8130 + 8124 + 8126 + 8125，每服务 1 次）→ 空闲；后续 = PID 校验（每服务 1 次）→ 本次启动 PID 监听
            return netConnCalls <= 5 ? "" : "12345\r\n";
          }
          if (cmd.includes("Start-Process")) return "12345\r\n";
          if (cmd.includes("ParentProcessId")) return "9999\r\n";
          return "";
        },
        fetch: async () => new Response("", { status: 200 }),
      });
      const mgr = createServiceManager({ projectRoot: tmp }, io);
      const r = await mgr.serviceStart();
      assert.equal(r.status, "ok");
      assert.deepEqual(r.procs, ["screen-tools", "openhands-mcp", "brain-dashboard", "e2e-mcp", "brain-link"], "agent-server 未配置 → 拉起 screen-tools + openhands-mcp + brain-dashboard + e2e-mcp + brain-link");
      assert.equal(r.ports.screenTools, 8123);
      assert.equal(r.ports.openhandsMcp, 8130);
      assert.equal(r.ports.brainDashboard, 8124);
      assert.equal(r.ports.e2eMcp, 8126);
      assert.equal(r.ports.brainLink, 8125, "brain-link 端口 8125（plan 34 托管）");
      // Start-Process 命令带 tsx cli.mjs 与 http-entry-screen 入口
      const startCmd = calls.find((c) => c.includes("Start-Process"));
      assert.ok(startCmd?.includes("http-entry-screen.ts"), "screen-tools 入口正确");
      const pid = mgr.readPidFile()?.procs["screen-tools"]?.pid;
      assert.equal(pid, 12345, "pid 文件记录本次启动 PID");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6 serviceDefs 服务定义 ----
  test("serviceDefs：agent-server 未配置 → screen-tools + openhands-mcp + brain-dashboard（8123/8130/8124）；配置 → 追加 agent-server（8000）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const defs = serviceDefs({ projectRoot: tmp });
      assert.equal(defs.length, 5, "agentServerPy 未设 → 排除 agent-server（B1 决策）；含 e2e-mcp（plan 33）+ brain-link（plan 34）");
      assert.equal(defs[0]?.key, "screen-tools");
      assert.equal(defs[0]?.port, 8123);
      assert.equal(defs[0]?.command, process.execPath, "node 解释器");
      assert.ok(defs[0]?.args.some((a) => a.includes("http-entry-screen.ts")), "入口脚本参数");
      assert.ok(defs[0]?.args.some((a) => a.includes("--port")), "--port 参数");
      assert.equal(defs[0]?.args[defs[0]!.args.indexOf("--port") + 1], "8123", "端口参数 8123");

      const mcp = defs.find((d) => d.key === "openhands-mcp");
      assert.ok(mcp !== undefined, "含 openhands-mcp（控制面 service，plan 27——内部托管 followup mcp）");
      assert.equal(mcp.port, 8130);
      assert.equal(mcp.command, process.execPath, "node 解释器");
      assert.ok(mcp.args.some((a) => a.includes("openhands-mcp") && a.includes("main.ts")), "openhands-mcp 入口脚本参数");
      assert.ok(mcp.args.some((a) => a === "--http"), "--http 参数（service 形态）");
      assert.equal(mcp.args[mcp.args.indexOf("--port") + 1], "8130", "端口参数 8130");
      // pit 78 预防（2026-08-11）：agent-server 配置 → 注入 OPENHANDS_BASE_URL（连真实壳，防 InMemory 假会话）；
      // 未配置 → 不注入（InMemory 兜底，B1 精神）
      assert.equal(mcp.env?.OPENHANDS_BASE_URL, undefined, "agent-server 未配置 → 不注入（InMemory 兜底，B1）");

      const defs2 = serviceDefs({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp });
      assert.equal(defs2.length, 7, "agent-server 配置 → 7 个定义（agent-server + idle-watchdog 附带拉起）");
      const agent = defs2.find((d) => d.key === "agent-server");
      assert.equal(agent?.command, "python");
      assert.equal(agent?.cwd, tmp);
      assert.equal(agent?.port, 8000);
      // approval-gate 注入（plan 35：约束 3 Bash 门控接线——wrapper 先 exec patch 再 runpy 起模块）
      const wrapperPath = join(tmp, ".mypi", "service", "agent-server-wrapper.py");
      const patchPath = join(tmp, ".mypi", "service", "approval-gate.patch.py");
      assert.ok(agent?.args[0]?.includes("agent-server-wrapper.py"), `wrapper 启动（实测 ${agent?.args[0]}）`);
      assert.deepEqual(agent?.args.slice(1), ["--port", "8000"], "透传 --port 8000（等价原 -m 启动）");
      assert.equal(agent?.env?.APPROVAL_GATE_PATCH_FILE, patchPath, "env 指向 patch 文件（wrapper 读它 exec）");
      // 生成文件（.mypi/service/，不入 git——幂等重写）
      assert.ok(existsSync(wrapperPath), "wrapper 文件生成（agent-server-wrapper.py）");
      assert.ok(existsSync(patchPath), "patch 文件生成（approval-gate.patch.py）");
      const wrapper = readFileSync(wrapperPath, "utf-8");
      assert.ok(wrapper.includes("runpy.run_module(\"openhands.agent_server\", run_name=\"__main__\")"), "wrapper 用 runpy 启动 openhands.agent_server（等价 python -m）");
      assert.ok(wrapper.includes("exec(compile(_f.read(), _patch_file, \"exec\"))"), "wrapper exec patch");
      assert.ok(wrapper.includes("APPROVAL_GATE_PATCH_FILE"), "wrapper 读 env patch 路径");
      const patch = readFileSync(patchPath, "utf-8");
      assert.ok(patch.includes("Bash 被拒绝（大脑文件读写用 cu_save_* 工具面，plan 40）"), "patch 含 Bash 全拒文案（plan 38 沙箱废弃，plan 40 工具面承接）");
      assert.ok(!patch.includes("_bash_sandbox_decide(cmd, _WORKSPACE_ROOT)"), "patch 不再沙箱判定（沙箱机制废弃）");
      assert.ok(patch.includes(tmp.replace(/\\/g, "\\\\")), "patch 内嵌 workspaceRoot = projectRoot（pyStr 转义）");
      assert.ok(patch.includes('"screen_"'), "patch 含白名单前缀");
      assert.ok(patch.includes("AllowedOutcome(outcome=\"selected\", option_id=option_id)"), "patch 含 approve 响应（AllowedOutcome + option_id）");
      // 门控规则 = 单一事实源（approvalGatePatchCode 生成，非 service 内嵌复制）
      assert.ok(patch.includes("由 my_tiny_agent src/openhands-client/approval-gate.ts 生成"), "patch 来自 approval-gate.ts（单一事实源）");
      // pit 78 预防：agent-server 配置 → openhands-mcp 注入 OPENHANDS_BASE_URL（连真实壳，防 InMemory 假会话）
      assert.equal(
        defs2.find((d) => d.key === "openhands-mcp")?.env?.OPENHANDS_BASE_URL,
        "http://127.0.0.1:8000",
        "agent-server 配置 → OPENHANDS_BASE_URL 注入真实壳",
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("serviceDefs：APPROVAL_GATE_ENABLED=false → agent-server 不注入（原样 python -m openhands.agent_server）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const prev = process.env.APPROVAL_GATE_ENABLED;
      process.env.APPROVAL_GATE_ENABLED = "false";
      try {
        const defs = serviceDefs({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp });
        const agent = defs.find((d) => d.key === "agent-server");
        assert.deepEqual(agent?.args, ["-m", "openhands.agent_server", "--port", "8000"], "不注入 → 原样 -m 启动（壳原生 auto-approve）");
        assert.equal(agent?.env?.APPROVAL_GATE_PATCH_FILE, undefined, "无 patch env");
        assert.ok(!existsSync(join(tmp, ".mypi", "service", "agent-server-wrapper.py")), "不生成 wrapper 文件");
        assert.ok(!existsSync(join(tmp, ".mypi", "service", "approval-gate.patch.py")), "不生成 patch 文件");
      } finally {
        if (prev === undefined) delete process.env.APPROVAL_GATE_ENABLED;
        else process.env.APPROVAL_GATE_ENABLED = prev;
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

/** 生成带 agent-server + screen-tools 条目的 pid 文件，返回路径（watchdog 单测夹具） */
function writePidWithAgentServer(tmp: string): string {
  const pidFile = join(tmp, ".mypi", "service", "service.pid.json");
  mkdirSync(dirname(pidFile), { recursive: true });
  writeFileSync(
    pidFile,
    JSON.stringify({
      started_at: "2026-08-11T00:00:00.000Z",
      procs: { "agent-server": { pid: 4242, port: 8000 }, "screen-tools": { pid: 123, port: 8123 } },
    }),
    "utf-8",
  );
  return pidFile;
}

/** 生成带 agent-server + 级联服务 + brain-dashboard + screen-tools 的 pid 文件（级联回收单测夹具，plan 39） */
function writePidWithCascade(tmp: string): string {
  const pidFile = join(tmp, ".mypi", "service", "service.pid.json");
  mkdirSync(dirname(pidFile), { recursive: true });
  writeFileSync(
    pidFile,
    JSON.stringify({
      started_at: "2026-08-13T00:00:00.000Z",
      procs: {
        "agent-server": { pid: 4242, port: 8000 },
        "e2e-mcp": { pid: 4243, port: 8126 },
        "brain-link": { pid: 4244, port: 8125 },
        "openhands-mcp": { pid: 4245, port: 8130 },
        "brain-dashboard": { pid: 4246, port: 8124 },
        "screen-tools": { pid: 123, port: 8123 },
      },
    }),
    "utf-8",
  );
  return pidFile;
}

  // ---- 6b brain-dashboard 服务定义（plan 28：观测页静态托管 8124）----
  test("serviceDefs：brain-dashboard 定义完整（8124 端口 / 命令 / 就绪探测 / 无盘符字面量）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const bd = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "brain-dashboard");
      assert.ok(bd !== undefined, "含 brain-dashboard（观测页静态托管，plan 28）");
      assert.equal(bd.port, 8124, "端口 8124");
      assert.equal(bd.command, process.execPath, "node 解释器");
      assert.ok(bd.args.some((a) => a.includes("brain-dashboard-server.ts")), "入口脚本 = built-in-cli/service/brain-dashboard-server.ts");
      assert.equal(bd.args[bd.args.indexOf("--port") + 1], "8124", "端口参数 8124");
      assert.ok(typeof bd.readyCheck === "function", "就绪探测存在（观测页静态文件 200）");
      // 壳地址 env 注入（SHELL_BASE_URL / SHELL_API_BASE，默认 8000 缺省）
      assert.equal(bd.env?.SHELL_BASE_URL, process.env.SHELL_BASE_URL ?? "http://127.0.0.1:8000");
      assert.equal(bd.env?.SHELL_API_BASE, process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000");
      // no-user-path 硬规则：args 无硬编码盘符字面量——含盘符的路径必须派生自 projectRoot
      //（测试注入临时目录 → projectRoot 带盘符，允许；硬编码本机用户路径 → 断言失败）
      for (const a of [...(bd.args ?? [])]) {
        if (/[A-Za-z]:[\\/]/.test(a)) {
          assert.ok(a.startsWith(tmp), `含盘符路径必须派生自 projectRoot（实测 ${a}）`);
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6c idle-watchdog 服务定义（plan 29：agent-server 配置时附带拉起，无端口无 readyCheck）----
  test("serviceDefs：agent-server 配置 → 含 idle-watchdog（env SERVICE_IDLE_TIMEOUT_SECONDS 默认 600，无端口无就绪探测）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const defs = serviceDefs({ projectRoot: tmp });
      assert.ok(defs.find((d) => d.key === "idle-watchdog") === undefined, "agent-server 未配置 → 无 idle-watchdog（无回收对象不拉起）");
      const defs2 = serviceDefs({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp });
      const wd = defs2.find((d) => d.key === "idle-watchdog");
      assert.ok(wd !== undefined, "agent-server 配置 → 含 idle-watchdog");
      assert.equal(wd.command, process.execPath, "node 解释器");
      assert.ok(wd.args.some((a) => a.includes("idle-watchdog.ts")), "入口脚本 = built-in-cli/service/idle-watchdog.ts");
      assert.equal(wd.port, undefined, "无端口（端口预检跳过）");
      assert.equal(wd.readyCheck, undefined, "无 readyCheck（进程存活即可，跳过就绪等待）");
      assert.equal(wd.env?.SERVICE_IDLE_TIMEOUT_SECONDS, process.env.SERVICE_IDLE_TIMEOUT_SECONDS ?? "600", "SERVICE_IDLE_TIMEOUT_SECONDS 默认 600 透传");
      assert.equal(wd.env?.SHELL_API_BASE, process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000", "SHELL_API_BASE 默认壳地址 8000");
      // no-user-path 硬规则：args 无硬编码盘符字面量（派生自 projectRoot）
      for (const a of [...(wd.args ?? [])]) {
        if (/[A-Za-z]:[\\/]/.test(a)) {
          assert.ok(a.startsWith(tmp), `含盘符路径必须派生自 projectRoot（实测 ${a}）`);
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6c-2 e2e-mcp 服务定义（plan 33：主 agent 挂载 e2e MCP——service 托管 + mcp.json 挂载）----
  test("PORTS.e2eMcp === 8126（e2e-mcp http 端口，主 agent mcp.json url 引用）", () => {
    assert.equal(PORTS.e2eMcp, 8126);
  });

  test("mcp.json 与 PORTS.e2eMcp 一致（主 agent 挂载 URL 不漂移，🟡-4 审查处置）", () => {
    // 项目根 .kimi-code/mcp.json 的 e2e url 必须含 PORTS.e2eMcp——改端口时 mcp.json 静默漂移（审查 🟡-4）
    const root = ROOT; // service-manager.ts 导出的项目根（SERVICE_PROJECT_ROOT ?? 本文件上溯 2 级）
    const mcpPath = join(root, ".kimi-code", "mcp.json");
    assert.ok(existsSync(mcpPath), `mcp.json 存在（主 agent 挂载配置，plan 33）：${mcpPath}`);
    const mcp = JSON.parse(readFileSync(mcpPath, "utf-8")) as {
      mcpServers?: Record<string, { transport?: string; url?: string }>;
    };
    const e2e = mcp.mcpServers?.["e2e"];
    assert.ok(e2e !== undefined, "mcp.json 含 e2e server");
    assert.equal(e2e.transport, "http", "transport http");
    assert.ok(e2e.url?.includes(`:${PORTS.e2eMcp}/mcp`), `e2e url 含 PORTS.e2eMcp（${PORTS.e2eMcp}）：${e2e.url}`);
  });

  test("serviceDefs：e2e-mcp 定义完整（8126 / --http / env OH_BASE_URL+OH_PROJECT_ROOT / 无 OH_BRAIN_MCP_CONFIG / 就绪探测 ping→200）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const e2e = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "e2e-mcp");
      assert.ok(e2e !== undefined, "含 e2e-mcp（主 agent 观测工具面，plan 33）");
      assert.equal(e2e.port, 8126, "端口 8126");
      assert.equal(e2e.command, process.execPath, "node 解释器");
      assert.ok(e2e.args.some((a) => a.includes("openhands-tools") && a.includes("e2e-mcp.ts")), "入口脚本 = src/openhands-tools/e2e-mcp.ts");
      assert.ok(e2e.args.some((a) => a === "--http"), "--http 参数（service 形态）");
      assert.equal(e2e.args[e2e.args.indexOf("--port") + 1], "8126", "端口参数 8126");
      // env：e2e_spawn 连壳必需（e2e-mcp.ts ENV.baseUrl / ENV.projectRoot）+ 大脑会话挂 brain-link（plan 34：OH_BRAIN_MCP_CONFIG）
      // OH_BASE_URL 默认 8000（PORTS.agentServer 派生），可 env 覆盖（agent-server 外部引用——对齐 brain-dashboard SHELL_BASE_URL 模式）
      {
        const prevBase = process.env.OH_BASE_URL;
        delete process.env.OH_BASE_URL; // 防宿主 env 污染默认断言
        try {
          const dflt = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "e2e-mcp");
          assert.equal(dflt?.env?.OH_BASE_URL, "http://127.0.0.1:8000", "OH_BASE_URL 默认连壳（PORTS.agentServer 派生）");
          process.env.OH_BASE_URL = "http://192.168.1.100:8000";
          const ovr = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "e2e-mcp");
          assert.equal(ovr?.env?.OH_BASE_URL, "http://192.168.1.100:8000", "OH_BASE_URL 可 env 覆盖（自定义/远程壳）");
        } finally {
          if (prevBase === undefined) delete process.env.OH_BASE_URL;
          else process.env.OH_BASE_URL = prevBase;
        }
      }
      assert.equal(e2e.env?.OH_BASE_URL, "http://127.0.0.1:8000", "OH_BASE_URL 默认连壳（PORTS.agentServer 派生，非硬编码）");
      assert.equal(e2e.env?.OH_PROJECT_ROOT, tmp, "OH_PROJECT_ROOT = projectRoot");
      assert.ok(typeof e2e.env?.OH_BRAIN_MCP_CONFIG === "string", "OH_BRAIN_MCP_CONFIG 注入（plan 34：大脑会话挂 brain-link cu_* 工具面，约束 1 落地）");
      const brainCfg = JSON.parse(e2e.env!.OH_BRAIN_MCP_CONFIG!);
      assert.ok(brainCfg.mcpServers?.brain_link, "OH_BRAIN_MCP_CONFIG 含 brain_link mcp server");
      assert.equal(brainCfg.mcpServers.brain_link.transport, "http", "brain_link transport http");
      assert.ok(
        String(brainCfg.mcpServers.brain_link.url).includes(`:${PORTS.brainLink}/mcp`),
        `brain_link url 指向 brain-link ${PORTS.brainLink}（实测 ${brainCfg.mcpServers.brain_link.url}）`,
      );
      // plan 40：cu_save stdio 条目（大脑写自己 workspace 文件工具面——独立 stdio MCP，随会话 spawn）
      assert.ok(brainCfg.mcpServers?.cu_save, "OH_BRAIN_MCP_CONFIG 含 cu_save mcp server（plan 40）");
      assert.ok(
        String(brainCfg.mcpServers.cu_save.args?.[0] ?? "").includes("tsx") &&
          String(brainCfg.mcpServers.cu_save.args ?? "").includes("brain-save-mcp.ts"),
        `cu_save args 指向 brain-save-mcp.ts（实测 ${JSON.stringify(brainCfg.mcpServers.cu_save.args)}）`,
      );
      assert.equal(brainCfg.mcpServers.cu_save.cwd, tmp, "cu_save cwd = projectRoot");
      assert.equal(brainCfg.mcpServers.cu_save.env?.OH_PROJECT_ROOT, tmp, "cu_save env OH_PROJECT_ROOT = projectRoot（双保险）");
      // 双 env 互斥（对抗式审查 🟡-3）：e2e-mcp 只注入 OH_BRAIN_MCP_CONFIG（大脑会话挂 brain-link），
      // 不注入 OH_CEREBELLUM_MCP_CONFIG（小脑 env 归 brain-link 进程）——防双注入混淆
      assert.equal(e2e.env?.OH_CEREBELLUM_MCP_CONFIG, undefined, "e2e-mcp 不注入 OH_CEREBELLUM_MCP_CONFIG（双 env 互斥）");
      // readyCheck：mock io.fetch——200 → true；500 → false
      assert.ok(typeof e2e.readyCheck === "function", "就绪探测存在（POST /mcp ping）");
      let status = 200;
      const io = makeIo({ fetch: async () => new Response("", { status }) });
      const e2eIo = serviceDefs({ projectRoot: tmp }, io).find((d) => d.key === "e2e-mcp");
      assert.equal(await e2eIo?.readyCheck?.(), true, "ping → 200 → true");
      status = 500;
      assert.equal(await e2eIo?.readyCheck?.(), false, "ping → 500 → false");
      status = 200;
      assert.equal(await e2eIo?.readyCheck?.(), true, "恢复 200 → true（fetch mock 响应状态可变）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6c-3 brain-link 服务定义（plan 34：约束 1 落地——大脑会话挂 brain-link cu_* 工具面驱动小脑，service 托管 8125）----
  test("PORTS.brainLink === 8125（brain-link http 端口，e2e-mcp OH_BRAIN_MCP_CONFIG url 引用）", () => {
    assert.equal(PORTS.brainLink, 8125);
  });

  test("serviceDefs：brain-link 定义完整（8125 / --http / env OH_BASE_URL+OH_PROJECT_ROOT+OH_CEREBELLUM_MCP_CONFIG 指向 screen-tools 8123 / 就绪探测 ping→200）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const bl = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "brain-link");
      assert.ok(bl !== undefined, "含 brain-link（约束 1：大脑挂 brain-link 驱动小脑，plan 34 托管）");
      assert.equal(bl.port, 8125, "端口 8125");
      assert.equal(bl.command, process.execPath, "node 解释器");
      assert.ok(bl.args.some((a) => a.includes("openhands-tools") && a.includes("brain-link.ts")), "入口脚本 = src/openhands-tools/brain-link.ts");
      assert.ok(bl.args.some((a) => a === "--http"), "--http 参数（service 形态）");
      assert.equal(bl.args[bl.args.indexOf("--port") + 1], "8125", "端口参数 8125");
      // env：cu_run 连壳必需（brain-link.ts ENV.baseUrl / ENV.projectRoot）+ 小脑会话挂 screen-tools（screen_* 白名单，无 bash——约束 1 禁作弊）
      // OH_BASE_URL 默认 8000，可 env 覆盖（agent-server 外部引用，同 e2e-mcp）
      {
        const prevBase = process.env.OH_BASE_URL;
        delete process.env.OH_BASE_URL; // 防宿主 env 污染默认断言
        try {
          const dflt = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "brain-link");
          assert.equal(dflt?.env?.OH_BASE_URL, "http://127.0.0.1:8000", "OH_BASE_URL 默认连壳（PORTS.agentServer 派生）");
          process.env.OH_BASE_URL = "http://10.0.0.5:8000";
          const ovr = serviceDefs({ projectRoot: tmp }).find((d) => d.key === "brain-link");
          assert.equal(ovr?.env?.OH_BASE_URL, "http://10.0.0.5:8000", "OH_BASE_URL 可 env 覆盖（自定义/远程壳）");
        } finally {
          if (prevBase === undefined) delete process.env.OH_BASE_URL;
          else process.env.OH_BASE_URL = prevBase;
        }
      }
      assert.equal(bl.env?.OH_BASE_URL, "http://127.0.0.1:8000", "OH_BASE_URL 默认连壳（PORTS.agentServer 派生，非硬编码）");
      assert.equal(bl.env?.OH_PROJECT_ROOT, tmp, "OH_PROJECT_ROOT = projectRoot");
      assert.ok(typeof bl.env?.OH_CEREBELLUM_MCP_CONFIG === "string", "OH_CEREBELLUM_MCP_CONFIG 注入（plan 34：小脑会话挂 screen-tools 8123）");
      const cbmCfg = JSON.parse(bl.env!.OH_CEREBELLUM_MCP_CONFIG!);
      assert.ok(cbmCfg.mcpServers?.screen_tools, "OH_CEREBELLUM_MCP_CONFIG 含 screen_tools mcp server");
      assert.equal(cbmCfg.mcpServers.screen_tools.transport, "http", "screen_tools transport http");
      assert.ok(
        String(cbmCfg.mcpServers.screen_tools.url).includes(`:${PORTS.screenTools}/mcp`),
        `screen_tools url 指向 screen-tools ${PORTS.screenTools}（实测 ${cbmCfg.mcpServers.screen_tools.url}）`,
      );
      // 双 env 互斥（对抗式审查 🟡-3）：brain-link 只注入 OH_CEREBELLUM_MCP_CONFIG（小脑会话挂
      // screen-tools），不注入 OH_BRAIN_MCP_CONFIG（大脑 env 归 e2e-mcp 进程）——防双注入混淆
      assert.equal(bl.env?.OH_BRAIN_MCP_CONFIG, undefined, "brain-link 不注入 OH_BRAIN_MCP_CONFIG（双 env 互斥）");
      // readyCheck：mock io.fetch——200 → true；500 → false
      assert.ok(typeof bl.readyCheck === "function", "就绪探测存在（POST /mcp ping）");
      let status = 200;
      const io = makeIo({ fetch: async () => new Response("", { status }) });
      const blIo = serviceDefs({ projectRoot: tmp }, io).find((d) => d.key === "brain-link");
      assert.equal(await blIo?.readyCheck?.(), true, "ping → 200 → true");
      status = 500;
      assert.equal(await blIo?.readyCheck?.(), false, "ping → 500 → false");
      // no-user-path 硬规则：args 无硬编码盘符字面量（派生自 projectRoot）
      for (const a of [...(bl.args ?? [])]) {
        if (/[A-Za-z]:[\\/]/.test(a)) {
          assert.ok(a.startsWith(tmp), `含盘符路径必须派生自 projectRoot（实测 ${a}）`);
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6d serviceStart 拉起 idle-watchdog（pid 文件条目，验收标准 2 mock 验证）----
  test("serviceStart：agent-server 配置 → pid 文件含 idle-watchdog 条目（无端口）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const io = makeIo({
        execSync: (cmd) => {
          if (cmd.includes("Get-NetTCPConnection")) return ""; // 端口空闲（预检 + PID 校验）
          if (cmd.includes("Start-Process")) return "5555\r\n";
          return "";
        },
        fetch: async () => new Response("", { status: 200 }),
      });
      const mgr = createServiceManager({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp }, io);
      const r = await mgr.serviceStart();
      assert.equal(r.status, "ok");
      assert.ok(r.procs.includes("agent-server"), "拉起 agent-server");
      assert.ok(r.procs.includes("idle-watchdog"), "附带拉起 idle-watchdog");
      const pf = mgr.readPidFile();
      assert.ok(pf?.procs["idle-watchdog"] !== undefined, "pid 文件含 idle-watchdog 条目");
      assert.equal(pf?.procs["idle-watchdog"]?.port, undefined, "idle-watchdog 条目无端口");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6e watchdogTick 轮询逻辑（mock fetch：阈值/回收/壳不可达判定）----
  test("watchdogTick：idle_time 超阈值 → taskkill /T 整树 + pid 文件移除 agent-server 条目 + recycled", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const kills: string[] = [];
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => { kills.push(cmd); return ""; },
        },
      });
      assert.equal(r.action, "recycled");
      if (r.action === "recycled") {
        assert.equal(r.pid, 4242, "回收的是 agent-server PID");
      }
      assert.deepEqual(kills, ["taskkill /F /T /PID 4242"], "taskkill /F /T 整树杀 agent-server PID");
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid: number }> };
      assert.equal(after.procs["agent-server"], undefined, "agent-server 条目已移除（下次 start 重拉）");
      assert.equal(after.procs["screen-tools"].pid, 123, "其他服务条目保留");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：taskkill 失败但进程仍存活（Get-Process 确认 '1'）→ 保留条目 + continue（下轮重试，F2）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const calls: string[] = [];
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => {
            calls.push(cmd);
            if (cmd.includes("Get-Process")) return "1\r\n"; // 进程仍存活
            throw new Error("taskkill 失败（权限/进程被锁）");
          },
        },
      });
      assert.equal(r.action, "continue", "进程仍存活 → 保条目下轮重试");
      assert.ok(calls.some((c) => c.includes("Get-Process")), "taskkill 失败后 Get-Process 确认存活");
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid: number }> };
      assert.equal(after.procs["agent-server"]?.pid, 4242, "条目保留（进程未脱离管理）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：taskkill 失败但进程已死（Get-Process 确认 '0'）→ 移除条目 + recycled（F2）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => {
            if (cmd.includes("Get-Process")) return "0\r\n"; // 进程已死
            throw new Error("taskkill 失败（进程已不存在）");
          },
        },
      });
      assert.equal(r.action, "recycled", "进程确认已死 → 回收完成");
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid?: number }> };
      assert.equal(after.procs["agent-server"], undefined, "agent-server 条目移除");
      assert.equal(after.procs["screen-tools"].pid, 123, "其他服务条目保留");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：idle_time 未超阈值 → continue，不 taskkill", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const kills: string[] = [];
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 100 }), { status: 200 }),
          execSync: (cmd) => { kills.push(cmd); return ""; },
        },
      });
      assert.equal(r.action, "continue", "未超阈值 → 继续轮询");
      assert.deepEqual(kills, [], "不触发 taskkill");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：壳不可达（fetch 抛错）+ agent-server 条目在 → continue（不误杀）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const kills: string[] = [];
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => { throw new Error("ECONNREFUSED 壳未启动"); },
          execSync: (cmd) => { kills.push(cmd); return ""; },
        },
      });
      assert.equal(r.action, "continue", "壳不可达 + 条目在 → 继续轮询");
      assert.deepEqual(kills, [], "不误杀");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：壳非 2xx + agent-server 条目在 → continue（不误杀）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: { fetch: async () => new Response("", { status: 500 }), execSync: () => "" },
      });
      assert.equal(r.action, "continue", "壳非 2xx → 按壳不可达处理");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：idle_time 缺失/非数字 → continue（不触发回收）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: { fetch: async () => new Response(JSON.stringify({}), { status: 200 }), execSync: () => "" },
      });
      assert.equal(r.action, "continue", "idle_time 无效 → 不回收（保守）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：壳不可达 + pid 文件无 agent-server 条目 → exit（使命结束）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      // 模拟 agent-server 已被回收/stop：从 pid 文件移除条目
      const data = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, unknown> };
      delete data.procs["agent-server"];
      writeFileSync(pidFile, JSON.stringify(data), "utf-8");
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: { fetch: async () => { throw new Error("ECONNREFUSED"); }, execSync: () => "" },
      });
      assert.equal(r.action, "exit", "条目不在 → watchdog 使命结束退出");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6e-2 级联回收（plan 39：agent-server 回收时级联回收依赖壳的工具面服务）----
  test("CASCADE_WITH_AGENT_SERVER：级联清单 = e2e-mcp/brain-link/openhands-mcp（依赖壳），brain-dashboard/screen-tools 不在", () => {
    const list = CASCADE_WITH_AGENT_SERVER as readonly string[];
    assert.deepEqual([...CASCADE_WITH_AGENT_SERVER], ["e2e-mcp", "brain-link", "openhands-mcp"], "依赖壳的工具面服务");
    assert.ok(!list.includes("brain-dashboard"), "brain-dashboard 保留（静态页自包含托管，壳回来自动恢复转发）");
    assert.ok(!list.includes("screen-tools"), "screen-tools 不依赖壳（本地 screen-mcp 引擎）");
  });

  test("watchdogTick：idle_time 超阈值 → 级联回收 e2e-mcp/brain-link/openhands-mcp（taskkill + 条目移除），brain-dashboard/screen-tools 条目保留", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithCascade(tmp);
      const kills: string[] = [];
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => { kills.push(cmd); return ""; },
        },
      });
      assert.equal(r.action, "recycled");
      if (r.action === "recycled") {
        assert.equal(r.pid, 4242, "回收的是 agent-server PID");
        assert.deepEqual(r.cascade, ["e2e-mcp", "brain-link", "openhands-mcp"], "级联回收成功清单");
        assert.deepEqual(r.cascadeFailed, [], "无失败");
      }
      // taskkill 调用：agent-server + 3 个级联服务（screen-tools/brain-dashboard 不杀）
      assert.deepEqual(kills, [
        "taskkill /F /T /PID 4242",
        "taskkill /F /T /PID 4243",
        "taskkill /F /T /PID 4244",
        "taskkill /F /T /PID 4245",
      ], "taskkill 整树杀 agent-server + 3 个级联服务");
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid: number }> };
      assert.equal(after.procs["agent-server"], undefined, "agent-server 条目已移除（下次 start 重拉）");
      assert.equal(after.procs["e2e-mcp"], undefined, "e2e-mcp 条目已移除（随壳补拉）");
      assert.equal(after.procs["brain-link"], undefined, "brain-link 条目已移除");
      assert.equal(after.procs["openhands-mcp"], undefined, "openhands-mcp 条目已移除");
      assert.equal(after.procs["brain-dashboard"].pid, 4246, "brain-dashboard 条目保留（静态页，壳回来自动恢复转发）");
      assert.equal(after.procs["screen-tools"].pid, 123, "screen-tools 条目保留（不依赖壳）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：级联服务 taskkill 失败但进程存活（Get-Process '1'）→ 保留条目 + cascadeFailed，agent-server 仍回收", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithCascade(tmp);
      const calls: string[] = [];
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => {
            calls.push(cmd);
            // e2e-mcp（4243）taskkill 失败 → Get-Process 确认存活 '1'
            if (cmd.includes("/PID 4243") && cmd.includes("taskkill")) throw new Error("taskkill 失败（e2e-mcp 被锁）");
            if (cmd.includes("4243") && cmd.includes("Get-Process")) return "1\r\n";
            return "";
          },
        },
      });
      assert.equal(r.action, "recycled", "agent-server 仍回收（级联失败不阻塞主回收）");
      if (r.action === "recycled") {
        assert.deepEqual(r.cascade, ["brain-link", "openhands-mcp"], "成功的级联服务");
        assert.deepEqual(r.cascadeFailed, ["e2e-mcp"], "失败且存活的级联服务");
      }
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid: number }> };
      assert.equal(after.procs["e2e-mcp"].pid, 4243, "e2e-mcp 条目保留（进程仍存活——下次 service stop/start 处理）");
      assert.equal(after.procs["brain-link"], undefined, "brain-link 条目移除（成功回收）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：级联服务 taskkill 失败但进程已死（Get-Process '0'）→ 移除条目 + 计入 cascade", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithCascade(tmp);
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => {
            // openhands-mcp（4245）taskkill 失败 → Get-Process 确认已死 '0'
            if (cmd.includes("/PID 4245") && cmd.includes("taskkill")) throw new Error("taskkill 失败（进程已不存在）");
            if (cmd.includes("4245") && cmd.includes("Get-Process")) return "0\r\n";
            return "";
          },
        },
      });
      assert.equal(r.action, "recycled");
      if (r.action === "recycled") {
        assert.deepEqual(r.cascade, ["e2e-mcp", "brain-link", "openhands-mcp"], "进程确认已死 → 仍计入成功回收");
        assert.deepEqual(r.cascadeFailed, [], "无失败");
      }
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid: number }> };
      assert.equal(after.procs["openhands-mcp"], undefined, "openhands-mcp 条目移除（进程确认已死）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：级联 taskkill 失败且 Get-Process 确认也抛错 → 保守保留条目 + cascadeFailed（默认存活判定）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithCascade(tmp);
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => {
            // brain-link（4244）taskkill 失败 + Get-Process 确认也抛错（确认失败 → 保守视为存活）
            if (cmd.includes("/PID 4244") && cmd.includes("taskkill")) throw new Error("taskkill 失败");
            if (cmd.includes("4244") && cmd.includes("Get-Process")) throw new Error("确认也失败");
            return "";
          },
        },
      });
      assert.equal(r.action, "recycled", "agent-server 仍回收（确认失败不阻塞主回收）");
      if (r.action === "recycled") {
        assert.deepEqual(r.cascadeFailed, ["brain-link"], "确认失败 → 保守进 cascadeFailed");
        assert.ok(!r.cascade?.includes("brain-link"), "brain-link 不计入成功回收");
      }
      const after = JSON.parse(readFileSync(pidFile, "utf-8")) as { procs: Record<string, { pid: number }> };
      assert.equal(after.procs["brain-link"].pid, 4244, "brain-link 条目保留（保守：进程视为存活）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("watchdogTick：pid 文件不存在（service start 就绪窗口）→ continue 不退出", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = join(tmp, ".mypi", "service", "service.pid.json"); // 不创建
      const r = await watchdogTick({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        io: { fetch: async () => { throw new Error("ECONNREFUSED"); }, execSync: () => "" },
      });
      assert.equal(r.action, "continue", "pid 文件未写入 → 继续等（防启动竞态误退）");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6f createWatchdog 轮询循环（interval 注入，onExit 回调验证——不真 process.exit）----
  test("createWatchdog：超阈值 → 回收后退出（onExit 回调，不再轮询）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const kills: string[] = [];
      const exits: Array<{ action: string }> = [];
      const wd = createWatchdog({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        intervalMs: 5,
        io: {
          fetch: async () => new Response(JSON.stringify({ idle_time: 700 }), { status: 200 }),
          execSync: (cmd) => { kills.push(cmd); return ""; },
        },
        onExit: (r) => { exits.push({ action: r.action }); wd.stop(); },
      });
      wd.start();
      await waitFor(() => exits.length > 0, 3000, "watchdog 超阈值回收");
      await new Promise((r) => setTimeout(r, 50)); // 等一小段时间确认无第二轮
      assert.equal(exits[0]?.action, "recycled");
      assert.equal(exits.length, 1, "回收后不再轮询");
      assert.ok(kills.includes("taskkill /F /T /PID 4242"), "回收触发 taskkill");
      wd.stop();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("createWatchdog：未超阈值 → 持续轮询不回收（tick 计数验证）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "wd-test-"));
    try {
      const pidFile = writePidWithAgentServer(tmp);
      const kills: string[] = [];
      let fetchCalls = 0;
      const wd = createWatchdog({
        shellApiBase: "http://127.0.0.1:8000",
        timeoutSeconds: 600,
        pidFilePath: pidFile,
        intervalMs: 5,
        io: {
          fetch: async () => { fetchCalls++; return new Response(JSON.stringify({ idle_time: 100 }), { status: 200 }); },
          execSync: (cmd) => { kills.push(cmd); return ""; },
        },
      });
      wd.start();
      await waitFor(() => fetchCalls >= 3, 3000, "未超阈值应持续轮询（≥3 轮）");
      wd.stop();
      assert.ok(fetchCalls >= 3, `轮询 ≥3 次（实测 ${fetchCalls}）`);
      assert.deepEqual(kills, [], "全程不 taskkill");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 6f-2 env 数值校验（F4：空串/非法/非正数回退默认值）----
  test("parsePositiveNumber：空串/非法/非正数回退默认值，合法值保留（对抗式审查 F4）", () => {
    assert.equal(parsePositiveNumber(undefined, 600), 600, "undefined → 默认");
    assert.equal(parsePositiveNumber("", 600), 600, "空串 → 默认（防 0 立即回收误杀）");
    assert.equal(parsePositiveNumber("abc", 600), 600, "非法 → 默认（防 NaN 永不回收）");
    assert.equal(parsePositiveNumber("0", 30000), 30000, "0 → 默认（防忙轮询打爆）");
    assert.equal(parsePositiveNumber("-5", 600), 600, "负数 → 默认");
    assert.equal(parsePositiveNumber("700", 600), 700, "合法正数保留");
    assert.equal(parsePositiveNumber("30.5", 30000), 30.5, "小数间隔保留");
  });

  // ---- 6g 孤儿兜底覆盖 watchdog（ORPHAN_PATTERNS 含 idle-watchdog\.ts，F5 精确化）----
  test("killOrphans：commandline 枚举模式含 idle-watchdog\\.ts（孤儿兜底覆盖 watchdog，精确化防误伤）", async () => {
    let psCmd = "";
    const io = makeIo({
      execFileP: async (_cmd, args) => { psCmd = args.join(" "); return "7777\r\n"; },
      execSync: () => "",
    });
    await killOrphans(io);
    assert.ok(psCmd.includes("idle-watchdog\\.ts"), `ORPHAN_PATTERNS 精确化为 idle-watchdog\\.ts（实测片段: ${psCmd.slice(0, 200)}）`);
    assert.ok(psCmd.includes("-cmatch"), "枚举 -cmatch 大小写敏感（pit 79）");
  });

  // ---- 6h 孤儿兜底覆盖 e2e-mcp（plan 33：新增服务必须同步 ORPHAN_PATTERNS，stop 按命令行匹配杀残留，防占 8126 端口）----
  test("killOrphans：commandline 枚举模式含 e2e-mcp\\.ts（孤儿兜底覆盖 e2e-mcp，精确化防误伤）", async () => {
    let psCmd = "";
    const io = makeIo({
      execFileP: async (_cmd, args) => { psCmd = args.join(" "); return "8888\r\n"; },
      execSync: () => "",
    });
    await killOrphans(io);
    assert.ok(psCmd.includes("e2e-mcp\\.ts"), `ORPHAN_PATTERNS 含 e2e-mcp\\.ts（实测片段: ${psCmd.slice(0, 300)}）`);
    assert.ok(psCmd.includes("idle-watchdog\\.ts"), "既有模式不丢（idle-watchdog）");
    assert.ok(psCmd.includes("-cmatch"), "枚举 -cmatch 大小写敏感（pit 79）");
  });

  // ---- 6h-2 孤儿兜底覆盖 brain-link（plan 34：新增服务必须同步 ORPHAN_PATTERNS，stop 按命令行匹配杀残留，防占 8125 端口）----
  test("killOrphans：commandline 枚举模式含 brain-link\\.ts（孤儿兜底覆盖 brain-link，精确化防误伤）", async () => {
    let psCmd = "";
    const io = makeIo({
      execFileP: async (_cmd, args) => { psCmd = args.join(" "); return "9999\r\n"; },
      execSync: () => "",
    });
    await killOrphans(io);
    assert.ok(psCmd.includes("brain-link\\.ts"), `ORPHAN_PATTERNS 含 brain-link\\.ts（实测片段: ${psCmd.slice(0, 300)}）`);
    assert.ok(psCmd.includes("e2e-mcp\\.ts"), "既有模式不丢（e2e-mcp）");
    assert.ok(psCmd.includes("-cmatch"), "枚举 -cmatch 大小写敏感（pit 79）");
  });

  // ---- 7 brain-dashboard-server 端点（plan 28：静态托管 + 薄转发壳 REST，真实启动 port 0）----
  test("brain-dashboard-server：静态 200 + HTML 注入 + 壳不可达 502 结构化错误 + 壳可达透传 + 原始事件落盘（记录端 C）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      // 静态目录注入临时目录（真实资产路径由 server 默认派生，测试聚焦路由/注入/转发逻辑）
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<!DOCTYPE html><html><head></head><body>观测页</body></html>", "utf-8");
      writeFileSync(join(staticDir, "app.js"), "// test", "utf-8");

      let shellUp = false;
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        // 记录端 C 轮询：大间隔防测试期间真实轮询连壳（仅首轮——shellUp=false 失败无害）+ mock WS 防真实连接
        pollIntervalMs: 60_000,
        WebSocketImpl: MockWebSocket as unknown as typeof WebSocket,
        fetchImpl: async (url) => {
          if (!shellUp) throw new Error("ECONNREFUSED 壳未启动");
          const u = String(url);
          if (u.includes("/api/conversations/search")) {
            return new Response(
              JSON.stringify({ items: [{ id: "conv-1", execution_status: "running", title: "workflow 小脑", created_at: "2026-08-11T00:00:00Z" }] }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (u.includes("/events/search")) {
            return new Response(
              JSON.stringify({ items: [{ type: "ConversationStateUpdateEvent", key: "full_state", value: { execution_status: "running" } }] }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("{}", { status: 200 });
        },
      });
      try {
        // 1) 静态 200 + HTML 注入 SHELL_BASE_URL（观测页 WS 直连目标）
        const htmlRes = await fetch(`${s.baseUrl}/brain-dashboard.html`);
        assert.equal(htmlRes.status, 200, "静态 html 200");
        assert.ok((await htmlRes.text()).includes("window.SHELL_BASE_URL"), "HTML 注入 SHELL_BASE_URL");
        const jsRes = await fetch(`${s.baseUrl}/app.js`);
        assert.equal(jsRes.status, 200, "静态 js 200");
        assert.ok(String(jsRes.headers.get("content-type")).includes("javascript"), "app.js MIME 正确");

        // 2) 壳不可达 → 502 结构化错误（可查，不崩）
        shellUp = false;
        const errRes = await fetch(`${s.baseUrl}/api/sessions`);
        assert.equal(errRes.status, 502, "壳不可达 → 5xx");
        const errBody = await errRes.json();
        assert.equal(errBody.ok, false);
        assert.ok(String(errBody.code).startsWith("ERR_BRAIN_DASHBOARD_"), `错误码 ERR_BRAIN_DASHBOARD_*（实测 ${errBody.code}）`);
        assert.ok(typeof errBody.message === "string" && errBody.message.length > 0, "message 可查");

        // 3) 壳可达 → 200 透传会话列表（投影观测页字段）
        shellUp = true;
        const okRes = await fetch(`${s.baseUrl}/api/sessions?limit=5`);
        assert.equal(okRes.status, 200);
        const okBody = await okRes.json();
        assert.equal(okBody.ok, true);
        assert.equal(okBody.sessions[0]?.id, "conv-1");
        assert.equal(okBody.sessions[0]?.execution_status, "running");

        // 4) 历史事件透传（/api/sessions/{id}/events）
        const evRes = await fetch(`${s.baseUrl}/api/sessions/conv-1/events?limit=10`);
        assert.equal(evRes.status, 200);
        const evBody = await evRes.json();
        assert.equal(evBody.items.length, 1);

        // 5) 参数非法 → 400（不静默降级）
        const badRes = await fetch(`${s.baseUrl}/api/sessions?limit=abc`);
        assert.equal(badRes.status, 400);

        // 6) 未知路径 → 404 JSON
        const nfRes = await fetch(`${s.baseUrl}/api/nope`);
        assert.equal(nfRes.status, 404);

        // 7) 记录端 C（plan 30）：POST 原始事件 → 200，原样落盘 events/<id>.jsonl（每行一个原始事件，不加工）
        const evDir = join(tmp, "events");
        const rawEventBody = JSON.stringify({ kind: "state_update", value: { execution_status: "running" } });
        const postRes = await fetch(`${s.baseUrl}/api/events/sess-1`, {
          method: "POST",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          body: rawEventBody,
        });
        assert.equal(postRes.status, 200, "POST 原始事件 → 200");
        const evFile = join(evDir, "sess-1.jsonl");
        assert.ok(existsSync(evFile), "原始事件文件落盘 events/sess-1.jsonl");
        assert.equal(readFileSync(evFile, "utf-8"), rawEventBody + "\n", "原始事件原样 append（不加工、不删除字段）");

        // 8) 同一会话二次 POST → 追加（JSONL 多行，忠实记录）
        const evBody2 = JSON.stringify({ kind: "agent_message_chunk", text: "hi" });
        const evRes2 = await fetch(`${s.baseUrl}/api/events/sess-1`, {
          method: "POST",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          body: evBody2,
        });
        assert.equal(evRes2.status, 200);
        const lines = readFileSync(evFile, "utf-8").trim().split("\n");
        assert.equal(lines.length, 2, "追加写（两行）");
        assert.equal(lines[1], evBody2, "第二行 = 第二次原始事件");

        // 9) 路径穿越防护：../ 或 / 的 sessionId → 400，不落盘
        const traversalRes = await fetch(`${s.baseUrl}/api/events/${encodeURIComponent("../evil")}`, {
          method: "POST",
          body: rawEventBody,
        });
        assert.equal(traversalRes.status, 400, "含路径分隔符的 sessionId → 400（防路径穿越）");
        assert.ok(!existsSync(join(evDir, "..", "evil.jsonl")), "穿越目标不落盘");
        const emptyRes = await fetch(`${s.baseUrl}/api/events/`, { method: "POST", body: rawEventBody });
        assert.equal(emptyRes.status, 400, "空 sessionId → 400");
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 记录端 C 服务端直连（plan 32：轮询壳 REST → WS 直连 → 原始事件落盘，不依赖浏览器观测页）----
  test("记录端 C：轮询 active 会话 → WS 直连 → onmessage 原始事件落盘（JSONL 原样 + 幂等不重连）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>观测页</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      let searchCalls = 0;
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async (url) => {
          if (String(url).includes("/api/conversations/search")) {
            searchCalls++;
            return new Response(
              JSON.stringify({
                items: [
                  { id: "goal-1", execution_status: "running" },
                  { id: "done-1", execution_status: "finished" },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response("{}", { status: 200 });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        // 轮询连接 running 会话（finished 不连——只记录 active loop）
        await waitFor(() => wsInstances.length >= 1, 3000, "轮询建立 WS 连接");
        const ws = wsInstances[0]!;
        assert.ok(ws.url.includes("/sockets/events/goal-1"), `WS 路径含 active 会话 id（实测 ${ws.url}）`);
        assert.equal(wsInstances.length, 1, "仅 active（running）会话连接");

        // 壳推送原始事件 → 原样落盘 events/goal-1.jsonl（每行一个原始事件，不加工）
        const raw1 = JSON.stringify({ kind: "ACPToolCallEvent", tool_call_id: "tc-1", status: "success" });
        ws.emit(raw1);
        const file = join(tmp, "events", "goal-1.jsonl");
        await waitFor(() => existsSync(file), 1000, "原始事件落盘 events/goal-1.jsonl");
        assert.equal(readFileSync(file, "utf-8"), raw1 + "\n", "原始事件原样 append");

        // 幂等：多轮轮询不重连同一会话（search ≥3 轮后实例数不变）
        await waitFor(() => searchCalls >= 3, 3000, "轮询持续（≥3 轮）");
        assert.equal(wsInstances.length, 1, "已连同一会话不重连（幂等）");

        // 第二条消息追加（JSONL 多行，忠实记录）
        const raw2 = JSON.stringify({ kind: "ConversationStateUpdateEvent", status: "running" });
        ws.emit(raw2);
        await waitFor(() => readFileSync(file, "utf-8").trim().split("\n").length === 2, 1000, "第二行追加");
        assert.equal(readFileSync(file, "utf-8").trim().split("\n")[1], raw2);
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("记录端 C：会话结束（不再 active）→ 断开清理；壳不可达 → 保留现有连接不误断", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>x</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      let mode: "running" | "finished" | "down" = "running";
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async (url) => {
          if (String(url).includes("/api/conversations/search")) {
            if (mode === "down") throw new Error("ECONNREFUSED 壳未启动");
            return new Response(
              JSON.stringify({ items: [{ id: "goal-1", execution_status: mode }] }),
              { status: 200 },
            );
          }
          return new Response("{}", { status: 200 });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        await waitFor(() => wsInstances.length >= 1, 3000, "连接 running 会话");
        const ws = wsInstances[0]!;

        // 会话结束（finished）→ 下轮轮询断开清理
        mode = "finished";
        await waitFor(() => ws.closed, 3000, "非 active 会话断开清理");
        assert.ok(ws.closed, "会话结束 → WS 断开");

        // 会话重新 active → 重连（断线/壳重启后自动重连）
        mode = "running";
        await waitFor(() => wsInstances.length >= 2, 3000, "重连");
        assert.equal(wsInstances.length, 2, "重连新建 WS（旧连接已清理）");

        // 壳不可达 → 保留现有连接不误断（轮询失败不清空连接）
        mode = "down";
        await new Promise((r) => setTimeout(r, 150)); // 等 ≥7 轮轮询（20ms interval）
        assert.ok(!wsInstances[1]!.closed, "壳不可达 → 保留现有连接（防重连风暴/误断）");
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("记录端 C：server close() → 关闭全部 WS + 停止轮询（生命周期）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>x</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      let searchCalls = 0;
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async (url) => {
          if (String(url).includes("/api/conversations/search")) {
            searchCalls++;
            return new Response(JSON.stringify({ items: [{ id: "goal-1", execution_status: "running" }] }), { status: 200 });
          }
          return new Response("{}", { status: 200 });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        await waitFor(() => wsInstances.length >= 1, 3000, "连接");
        await s.close();
        assert.ok(wsInstances[0]!.closed, "close 关闭全部 WS 连接（防 undici WS 挂住进程）");
        // 轮询停止：close 后 fetch 不再增长
        const after = searchCalls;
        await new Promise((r) => setTimeout(r, 150));
        assert.equal(searchCalls, after, "close 后停止轮询（不再请求壳）");
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ---- 对抗式审查回归（🔴-B1 竞态 / 🟡-B2 / 🟡-B3 / 安全校验）----
  test("记录端 C：close 期间 poll 在途 → 不重建连接（🔴-B1 回归）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>x</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      let fetchCalled = false;
      let resolveFetch!: (r: Response) => void;
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async () => {
          fetchCalled = true;
          return new Promise<Response>((r) => {
            resolveFetch = r; // 挂起：模拟 poll 正在 await fetch（在途）
          });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        await waitFor(() => fetchCalled, 3000, "poll 已发起 fetch（在途）");
        await s.close(); // stop 清 timer/connections + 置 stopped
        // poll 完成（resolve）→ stopped 单点守卫 → 不 connectSession 重建连接
        resolveFetch(new Response(JSON.stringify({ items: [{ id: "goal-1", execution_status: "running" }] }), { status: 200 }));
        await new Promise((r) => setTimeout(r, 100)); // 等 poll 续体执行
        assert.equal(wsInstances.length, 0, "close 后 poll 在途完成 → 不重建连接（防 undici handle 泄漏挂进程）");
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("记录端 C：onmessage 非文本/空消息/坏 JSON/含换行消息过滤，合法事件原样落盘（🟡-B3 回归）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>x</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async (url) => {
          if (String(url).includes("/api/conversations/search")) {
            return new Response(JSON.stringify({ items: [{ id: "goal-1", execution_status: "running" }] }), { status: 200 });
          }
          return new Response("{}", { status: 200 });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        await waitFor(() => wsInstances.length >= 1, 3000, "连接");
        const ws = wsInstances[0]!;
        const file = join(tmp, "events", "goal-1.jsonl");

        // 非文本（非 string）→ 跳过
        (ws.onmessage as unknown as (ev: { data: unknown }) => void)({ data: 42 });
        // 空消息 → 跳过
        ws.onmessage?.({ data: "" });
        // 坏 JSON → 丢弃（log，不落盘）
        ws.emit('{"broken json"}');
        // 含字面换行的 JSON（JSON 非法——合法 JSON 值不含字面换行）→ 丢弃
        ws.emit('{"a":"b\nc"}');
        await new Promise((r) => setTimeout(r, 50)); // 等过滤路径执行
        assert.ok(!existsSync(file), "非文本/空/坏 JSON/含换行 → 全部过滤不落盘");

        // 合法事件 → 原样落盘（一行一事件，不 trim）
        const raw = JSON.stringify({ kind: "ACPToolCallEvent", tool_call_id: "tc-1", status: "success" });
        ws.emit(raw);
        await waitFor(() => existsSync(file), 1000, "合法事件落盘");
        assert.equal(readFileSync(file, "utf-8"), raw + "\n", "仅合法 JSON 落盘（原样，非 trim 后）");
        assert.equal(readFileSync(file, "utf-8").trim().split("\n").length, 1, "过滤后只有 1 行");
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("记录端 C：safeSessionId 拒绝不安全 id（collector 路径防路径穿越）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>x</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async (url) => {
          if (String(url).includes("/api/conversations/search")) {
            return new Response(
              JSON.stringify({
                items: [
                  { id: "../evil", execution_status: "running" }, // 路径穿越 id → 拒绝
                  { id: "ok-1", execution_status: "running" }, // 安全 id → 连接
                ],
              }),
              { status: 200 },
            );
          }
          return new Response("{}", { status: 200 });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        await waitFor(() => wsInstances.length >= 1, 3000, "安全 id 连接");
        assert.equal(wsInstances.length, 1, "不安全 id（../evil）被拒绝，仅安全 id 连接");
        assert.ok(wsInstances[0]!.url.includes("/sockets/events/ok-1"), `连接的是安全会话（实测 ${wsInstances[0]!.url}）`);
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("记录端 C：壳响应缺 items 数组 → 视为壳错误，保留现有连接下轮重试（🟡-B2 回归）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const staticDir = join(tmp, "static");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "brain-dashboard.html"), "<html><head></head><body>x</body></html>", "utf-8");
      const wsInstances: MockWebSocket[] = [];
      class LocalMockWebSocket extends MockWebSocket {
        constructor(url: string) {
          super(url);
          wsInstances.push(this);
        }
      }
      let mode: "ok" | "no-items" = "ok";
      const s = await startBrainDashboardServer({
        port: 0,
        staticDir,
        eventsDir: join(tmp, "events"),
        shellWsBase: "ws://mock:8000",
        pollIntervalMs: 20,
        fetchImpl: async (url) => {
          if (String(url).includes("/api/conversations/search")) {
            if (mode === "no-items") return new Response(JSON.stringify({ something: 1 }), { status: 200 });
            return new Response(JSON.stringify({ items: [{ id: "goal-1", execution_status: "running" }] }), { status: 200 });
          }
          return new Response("{}", { status: 200 });
        },
        WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
      });
      try {
        await waitFor(() => wsInstances.length >= 1, 3000, "正常连接");
        const ws = wsInstances[0]!;
        // 壳异常返回（缺 items）→ 不清理现有连接（否则全部误断）
        mode = "no-items";
        await new Promise((r) => setTimeout(r, 150)); // 等 ≥7 轮轮询
        assert.ok(!ws.closed, "缺 items 视为壳错误 → 保留现有连接（防误断全部）");
      } finally {
        await s.close();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  // 顺序执行（真正串行——沿用 computer-use 修复判定）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`service 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
