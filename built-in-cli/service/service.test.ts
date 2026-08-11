// =============================================================================
// 测试：service（App 级进程管理）——mock 化单测（不真实拉起进程）
// 覆盖（plan 验收标准）：
//   1 pid 文件读写（writePidFile/readPidFile 到临时目录）
//   2 端口预检 portListenPids（mock execSync 返回 PID）
//   3 进程树判断 pidDescendsFrom（mock execSync 返回父 PID 链）
//   4 孤儿枚举 killOrphans（mock execFile 返回 PID 列表 + mock execSync taskkill）
//   5 serviceStart 防重（已有 pid 文件 → ERR_SERVICE_RUNNING）
//   6 serviceDefs 服务定义正确（screen-tools 8123 / openhands-mcp 8130 / brain-dashboard 8124 / agent-server 8000，无盘符字面量）
//   7 brain-dashboard-server 端点（plan 28：静态 200 + HTML 注入 + 壳不可达 502 结构化错误 + 壳可达透传）
// 补充：serviceStart 端口占用 → ERR_SERVICE_PORT_BUSY；成功路径全链路（Start-Process PID → readyCheck → 写 pid 文件）
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ServiceIo } from "./types.ts";
import { startBrainDashboardServer } from "./brain-dashboard-server.ts";
import { createServiceManager, killOrphans, pidDescendsFrom, portListenPids, serviceDefs } from "./service-manager.ts";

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

  // ---- 5 serviceStart 防重 ----
  test("serviceStart：已有 pid 文件且进程存活 → ERR_SERVICE_RUNNING（不静默重拉）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const mgr = createServiceManager(
        { projectRoot: tmp },
        makeIo({ execSync: (cmd) => (cmd.includes("Get-Process") ? "1\r\n" : "9999\r\n") }),
      );
      mgr.writePidFile({ started_at: "2026-01-01T00:00:00.000Z", procs: { "screen-tools": { pid: 12345, port: 8123 } } });
      await assert.rejects(mgr.serviceStart(), /ERR_SERVICE_RUNNING/);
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
  test("serviceStart：端口被占 → ERR_SERVICE_PORT_BUSY（坑 57 前置检查）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "svc-test-"));
    try {
      const mgr = createServiceManager({ projectRoot: tmp }, makeIo({ execSync: () => "4321\r\n" }));
      await assert.rejects(mgr.serviceStart(), /ERR_SERVICE_PORT_BUSY/);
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
            // 前 3 次 = 端口预检（8123 + 8130 + 8124，每服务 1 次）→ 空闲；后续 = PID 校验（每服务 1 次）→ 本次启动 PID 监听
            return netConnCalls <= 3 ? "" : "12345\r\n";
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
      assert.deepEqual(r.procs, ["screen-tools", "openhands-mcp", "brain-dashboard"], "agent-server 未配置 → 拉起 screen-tools + openhands-mcp + brain-dashboard");
      assert.equal(r.ports.screenTools, 8123);
      assert.equal(r.ports.openhandsMcp, 8130);
      assert.equal(r.ports.brainDashboard, 8124);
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
      assert.equal(defs.length, 3, "agentServerPy 未设 → 排除 agent-server（B1 决策）");
      assert.equal(defs[0]?.key, "screen-tools");
      assert.equal(defs[0]?.port, 8123);
      assert.equal(defs[0]?.command, process.execPath, "node 解释器");
      assert.ok(defs[0]?.args.some((a) => a.includes("http-entry-screen.ts")), "入口脚本参数");
      assert.ok(defs[0]?.args.some((a) => a.includes("--port")), "--port 参数");
      assert.equal(defs[0]?.args[defs[0]!.args.indexOf("--port") + 1], "8123", "端口参数 8123");

      const mcp = defs.find((d) => d.key === "openhands-mcp");
      assert.ok(mcp !== undefined, "含 openhands-mcp（控制面 service，plan 27——内部托管 steer mcp）");
      assert.equal(mcp.port, 8130);
      assert.equal(mcp.command, process.execPath, "node 解释器");
      assert.ok(mcp.args.some((a) => a.includes("openhands-mcp") && a.includes("main.ts")), "openhands-mcp 入口脚本参数");
      assert.ok(mcp.args.some((a) => a === "--http"), "--http 参数（service 形态）");
      assert.equal(mcp.args[mcp.args.indexOf("--port") + 1], "8130", "端口参数 8130");

      const defs2 = serviceDefs({ projectRoot: tmp, agentServerPy: "python", agentServerCwd: tmp });
      assert.equal(defs2.length, 4);
      const agent = defs2.find((d) => d.key === "agent-server");
      assert.equal(agent?.command, "python");
      assert.equal(agent?.cwd, tmp);
      assert.equal(agent?.port, 8000);
      assert.deepEqual(agent?.args, ["-m", "openhands.agent_server", "--port", "8000"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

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

  // ---- 7 brain-dashboard-server 端点（plan 28：静态托管 + 薄转发壳 REST，真实启动 port 0）----
  test("brain-dashboard-server：静态 200 + HTML 注入 + 壳不可达 502 结构化错误 + 壳可达透传", async () => {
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
