// =============================================================================
// 测试：agent-gateway 本地委派网关
// 覆盖（plan 42 Step 2-5 闭环验证目标）：
//   1 capability 声明解析/装配（tools 两种写法 / 未知字段保留 / 缺字段报错 / timeoutMs）
//   2 coder.md 真实 profile 加载
//   3 kimi provider 三路径（mock spawn + 假命令，不真实调 kimi）：正常 / 超时 / 不可执行
//      + 非 0 退出 / cwd 透传 / --agent-file 在 -p 之前
//   4 CLI 契约（help --json CLIHelpResponse schema + list + run 错误路径）
// 全部走注入（spawnFn / provider / capabilityDir 临时目录），零真实 kimi 调用（ENOENT 测试除外——假命令名）。
// =============================================================================

import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseDeclaration, serializeDeclaration, loadCapability, listCapabilities, DEFAULT_CAPABILITIES_DIR } from "./capability-loader.ts";
import { KimiProvider, type ChildLike, type SpawnFn } from "./kimi-provider.ts";
import { runCli } from "./cli.ts";
import { GATEWAY_ERROR_CODES, type CapabilityDeclaration, type DelegationProvider, type RunOptions, type RunResult } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve()
        .then(fn)
        .then(
          () => {
            passed++;
          },
          (e) => {
            console.error(`  ❌ ${name}: ${(e as Error).message}`);
            failed++;
          },
        ),
    );
  };

  console.log("\n📦 agent-gateway (本地委派网关)");

  // ---------------------------------------------------------------------------
  // 测试夹具
  // ---------------------------------------------------------------------------

  const CODER_FIXTURE = `---
name: coder
description: fixture coder profile
whenToUse: dev tasks
tools:
  - Read
  - Edit
  - Bash
unknownField: preserved-value
timeoutMs: 90000
outputContract: 最后一条消息必须是完整自包含的交付结论
---

fixture body 正文
`;

  const RESEARCH_FIXTURE = `---
name: research
description: fixture research profile
tools: WebSearch, FetchURL # inline comment
---

research body
`;

  const mkFixtureDir = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "agent-gateway-"));
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content, "utf-8");
    }
    return dir;
  };

  const decl = (over: Partial<CapabilityDeclaration> = {}): CapabilityDeclaration => ({
    name: "coder",
    description: "fixture coder",
    tools: ["Read", "Edit"],
    rawFrontmatter: { name: "coder", description: "fixture coder", tools: ["Read", "Edit"] },
    body: "body",
    ...over,
  });

  /** 假子进程（满足 ChildLike：stdout/stderr EventEmitter + error/close + kill 记录） */
  class FakeChild extends EventEmitter {
    stdout: EventEmitter;
    stderr: EventEmitter;
    killed: string[] = [];
    constructor() {
      super();
      this.stdout = new EventEmitter();
      this.stderr = new EventEmitter();
    }
    kill(signal?: string): boolean {
      this.killed.push(signal ?? "SIGTERM");
      return true;
    }
  }

  /** 假 spawn：记录调用 + 按行为喂事件（setImmediate 异步发，先等监听器挂上） */
  const makeSpawnFn = (
    calls: Array<{ cmd: string; args: string[]; cwd: string }>,
    behavior: {
      stdout?: string;
      stderr?: string;
      exitCode?: number | null;
      neverClose?: boolean;
    },
  ): SpawnFn => {
    const spawnFn: SpawnFn = (cmd, args, options) => {
      calls.push({ cmd, args, cwd: options.cwd });
      const child = new FakeChild();
      setImmediate(() => {
        if (behavior.stdout !== undefined) child.stdout.emit("data", behavior.stdout);
        if (behavior.stderr !== undefined) child.stderr.emit("data", behavior.stderr);
        if (behavior.neverClose !== true) child.emit("close", behavior.exitCode ?? 0, null);
      });
      return child;
    };
    return spawnFn;
  };

  // ---------------------------------------------------------------------------
  // 1. capability 声明解析/装配
  // ---------------------------------------------------------------------------

  test("parseDeclaration：YAML 列表 tools + 未知字段保留 + timeoutMs/outputContract + 正文", () => {
    const d = parseDeclaration(CODER_FIXTURE, "coder");
    assert.equal(d.name, "coder");
    assert.equal(d.description, "fixture coder profile");
    assert.equal(d.whenToUse, "dev tasks");
    assert.deepEqual(d.tools, ["Read", "Edit", "Bash"]);
    assert.equal(d.timeoutMs, 90000);
    assert.equal(d.outputContract, "最后一条消息必须是完整自包含的交付结论");
    assert.equal(d.rawFrontmatter["unknownField"], "preserved-value", "未知字段保留进 rawFrontmatter");
    assert.equal(d.body, "fixture body 正文");
  });

  test("parseDeclaration：逗号分隔 tools 字符串 + 行内注释剥离", () => {
    const d = parseDeclaration(RESEARCH_FIXTURE, "research");
    assert.deepEqual(d.tools, ["WebSearch", "FetchURL"], "tools 逗号分隔字符串 → string[]");
    assert.equal(d.whenToUse, undefined);
    assert.equal(d.body, "research body");
  });

  test("parseDeclaration：缺字段报错（frontmatter/name/description）", () => {
    assert.throws(() => parseDeclaration("no frontmatter here", "x"), /缺少 frontmatter/);
    assert.throws(() => parseDeclaration("---\na: 1\n", "x"), /frontmatter 未闭合/);
    assert.throws(() => parseDeclaration("---\ndescription: d\n---\n", "x"), /缺少 name/);
    assert.throws(() => parseDeclaration("---\nname: n\n---\n", "x"), /缺少 description/);
    assert.throws(() => parseDeclaration("---\nname: n\ndescription: d\ntimeoutMs: abc\n---\n", "x"), /timeoutMs 必须是正数/);
  });

  test("loadCapability：存在返回声明 / 不存在 undefined / 非法名抛错", () => {
    const dir = mkFixtureDir({ "coder.md": CODER_FIXTURE });
    assert.equal(loadCapability("coder", dir)?.name, "coder");
    assert.equal(loadCapability("nope", dir), undefined);
    assert.throws(() => loadCapability("../../evil", dir), /capability 名非法/, "文件名防路径穿越");
  });

  test("listCapabilities：目录扫描按文件名排序；任一文件解析失败 → 抛错（fail-loud）", () => {
    const dir = mkFixtureDir({ "coder.md": CODER_FIXTURE, "research.md": RESEARCH_FIXTURE });
    const caps = listCapabilities(dir);
    assert.deepEqual(caps.map((c) => c.name), ["coder", "research"]);
    const broken = mkFixtureDir({ "bad.md": "---\ndescription: no name\n---\n" });
    assert.throws(() => listCapabilities(broken), /缺少 name/);
    assert.deepEqual(listCapabilities(mkFixtureDir({})), [], "空目录 → 空列表");
  });

  test("serializeDeclaration：round-trip 保真（已知字段 + 未知字段 + 正文）", () => {
    const d = parseDeclaration(CODER_FIXTURE, "coder");
    const text = serializeDeclaration(d);
    assert.ok(text.startsWith("---\n"), "frontmatter 重建");
    assert.ok(text.includes("  - Read"), "tools YAML 列表序列化");
    assert.ok(text.includes("unknownField: preserved-value"), "未知字段原样回写");
    const re = parseDeclaration(text, "coder");
    assert.equal(re.name, d.name);
    assert.equal(re.description, d.description);
    assert.deepEqual(re.tools, d.tools);
    assert.equal(re.timeoutMs, d.timeoutMs);
    assert.equal(re.body, d.body);
    assert.equal(re.rawFrontmatter["unknownField"], "preserved-value");
  });

  test("coder.md 真实 profile 加载（默认声明目录）", () => {
    const d = loadCapability("coder", DEFAULT_CAPABILITIES_DIR);
    assert.ok(d !== undefined, "coder.md 存在");
    assert.equal(d!.name, "coder");
    assert.ok(d!.tools!.includes("Read") && d!.tools!.includes("Edit") && d!.tools!.includes("Write") && d!.tools!.includes("Bash"));
    assert.equal(typeof d!.timeoutMs, "number");
    assert.ok(d!.outputContract !== undefined && d!.outputContract.length > 0);
    assert.ok(d!.body.includes("模块开发 coder agent"), "正文含角色定义");
  });

  // ---------------------------------------------------------------------------
  // 2. kimi provider 三路径（mock spawn + 假命令）
  // ---------------------------------------------------------------------------

  test("provider 正常路径：--agent-file 在 -p 之前 + spawn cwd + stdout/exitCode/sessionDir", async () => {
    const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
    const agentTexts: string[] = [];
    const stateDir = mkdtempSync(join(tmpdir(), "ag-state-"));
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir,
      spawnFn: (cmd, args, options) => {
        calls.push({ cmd, args, cwd: options.cwd });
        // 临时 agent 文件内容在 spawn 时读取（文件此刻存在——run() 返回后会被清理）
        agentTexts.push(readFileSync(args[1]!, "utf-8"));
        const child = new FakeChild();
        setImmediate(() => {
          child.stdout.emit("data", "结论: 完成\n");
          child.emit("close", 0, null);
        });
        return child;
      },
    });
    const result = await provider.run(decl(), "做任务", { cwd: "D:/work" });
    assert.equal(result.ok, true);
    assert.equal(result.output, "结论: 完成");
    assert.equal(result.exitCode, 0);
    assert.ok(result.elapsedMs >= 0);
    // 命令形态：--agent-file <临时文件> -p <task>（顺序不可颠倒——devlog 坑）
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.cmd, "kimi");
    assert.equal(calls[0]!.args[0], "--agent-file");
    assert.ok(calls[0]!.args[1]!.endsWith(".md"));
    assert.equal(calls[0]!.args[2], "-p");
    assert.equal(calls[0]!.args[3], "做任务");
    assert.equal(calls[0]!.cwd, "D:/work", "工作目录走 spawn cwd 选项（kimi 无 --cwd 参数）");
    assert.ok(!calls[0]!.args.some((a) => a === "--cwd"), "不传 --cwd 参数");
    // 临时 agent 文件内容 = frontmatter 重建 + 正文（读于 spawn 注入点）
    const agentText = agentTexts[0]!;
    assert.ok(agentText.startsWith("---\n"));
    assert.ok(agentText.includes("name: coder"));
    assert.ok(agentText.includes("  - Read"));
    assert.ok(agentText.trimEnd().endsWith("body"));
    // run() 返回后临时 agent 文件已清理（kimi 进程已结束——💭1 防 tmp 累积）
    assert.ok(!existsSync(calls[0]!.args[1]!), "临时 agent 文件随进程结束清理");
    // 委派产物落盘
    assert.ok(result.sessionDir.length > 0);
    assert.ok(readdirSync(result.sessionDir).includes("result.json"));
    const saved = JSON.parse(readFileSync(join(result.sessionDir, "result.json"), "utf-8")) as RunResult;
    assert.equal(saved.ok, true);
    assert.equal(saved.output, "结论: 完成");
  });

  test("provider 超时：kill 子进程 + ERR_GATEWAY_TIMEOUT", async () => {
    const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), "ag-state-"));
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir,
      spawnFn: makeSpawnFn(calls, { neverClose: true }),
    });
    const result = await provider.run(decl(), "t", { timeoutMs: 60 });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, GATEWAY_ERROR_CODES.TIMEOUT);
    assert.ok(result.elapsedMs < 2000, "超时按时返回");
    assert.equal(calls.length, 1);
    // 超时路径临时 agent 文件仍清理（💭1：finish 删 + close 补删兜底）
    assert.deepEqual(readdirSync(join(stateDir, "tmp")), [], "超时后临时 agent 文件已清理（tmp 目录空）");
  });

  test("provider 超时 kill 了子进程（FakeChild.kill 被调）", async () => {
    const child = new FakeChild();
    const spyProvider = new KimiProvider({
      kimiBin: "kimi",
      stateDir: mkdtempSync(join(tmpdir(), "ag-state-")),
      spawnFn: () => child,
    });
    const result = await spyProvider.run(decl(), "t", { timeoutMs: 40 });
    assert.equal(result.error?.code, GATEWAY_ERROR_CODES.TIMEOUT);
    assert.ok(child.killed.length >= 1, "超时后 kill 子进程（child.kill 兜底）");
  });

  test("provider decl.timeoutMs 生效（RunOptions 未给时用声明超时）", async () => {
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir: mkdtempSync(join(tmpdir(), "ag-state-")),
      spawnFn: (_c, _a, _o) => new FakeChild(),
    });
    const r = await provider.run(decl({ timeoutMs: 40 }), "t");
    assert.equal(r.error?.code, GATEWAY_ERROR_CODES.TIMEOUT);
  });

  test("provider 非 0 退出：ERR_GATEWAY_DELEGATION_FAILED（含 stderr 尾部）", async () => {
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir: mkdtempSync(join(tmpdir(), "ag-state-")),
      spawnFn: makeSpawnFn([], { stderr: "line1\nboom\n", exitCode: 2 }),
    });
    const result = await provider.run(decl(), "t");
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, GATEWAY_ERROR_CODES.DELEGATION_FAILED);
    assert.ok(result.error?.message.includes("boom"), "stderr 尾部进错误消息");
    assert.equal(result.exitCode, 2);
  });

  test("provider kimi 不可执行：真实 spawn ENOENT（假命令名）→ ERR_GATEWAY_KIMI_UNAVAILABLE", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "ag-state-"));
    const provider = new KimiProvider({
      kimiBin: "kimi-gateway-ghost-bin",
      stateDir,
    });
    const result = await provider.run(decl(), "t", { timeoutMs: 5000 });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, GATEWAY_ERROR_CODES.KIMI_UNAVAILABLE);
    assert.ok(result.error?.message.includes("kimi"), "错误消息含 kimi");
    // ENOENT 路径临时 agent 文件仍清理（💭1）
    assert.deepEqual(readdirSync(join(stateDir, "tmp")), [], "ENOENT 路径临时 agent 文件已清理");
  });

  // ---------------------------------------------------------------------------
  // 3. CLI 契约
  // ---------------------------------------------------------------------------

  const makeCliOptions = (over: Record<string, unknown> = {}) => ({
    capabilityDir: mkFixtureDir({ "coder.md": CODER_FIXTURE, "research.md": RESEARCH_FIXTURE }),
    projectRoot: "D:/proj",
    log: () => {},
    ...over,
  });

  /** 假 provider（记录 run 调用） */
  const makeFakeProvider = (calls: Array<{ declName: string; task: string; opts: RunOptions }>, result?: RunResult): DelegationProvider => ({
    kind: "kimi",
    run: async (d, task, opts) => {
      calls.push({ declName: d.name, task, opts });
      return result ?? { ok: true, output: "结论: 完成", sessionDir: "D:/session", exitCode: 0, elapsedMs: 42 };
    },
    listCapabilities: () => [],
  });

  test("help --json → 顶层 CLIHelpResponse（version/cli/base_dir/commands，params 键无 --）", async () => {
    const r = await runCli(["help"], makeCliOptions());
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as {
      version: string;
      cli: string;
      description: string;
      base_dir: string;
      commands: Array<{ name: string; description: string; params: { type: string; properties: Record<string, unknown>; required?: string[] } }>;
    };
    assert.equal("status" in d, false, "help 顶层 CLIHelpResponse，无 status 包裹（scanner 契约）");
    assert.equal(d.version, "1.0");
    assert.equal(d.cli, "agent-gateway");
    assert.ok(d.description.length > 0);
    assert.equal(d.base_dir, "D:/proj");
    const names = d.commands.map((c) => c.name);
    assert.deepEqual(names, ["help", "run", "list"]);
    const runCmd = d.commands.find((c) => c.name === "run")!;
    const props = Object.keys(runCmd.params.properties);
    assert.ok(props.includes("capability") && props.includes("task") && props.includes("cwd") && props.includes("timeout-ms"));
    assert.ok(!props.some((p) => p.startsWith("--")), "params 键无 -- 前缀");
    assert.deepEqual(runCmd.params.required, ["capability", "task"]);
  });

  test("list → {status:ok,data:[{name,description}]}", async () => {
    const r = await runCli(["list"], makeCliOptions());
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { status: string; data: Array<{ name: string; description: string }> };
    assert.equal(d.status, "ok");
    assert.deepEqual(d.data.map((c) => c.name), ["coder", "research"]);
    assert.equal(d.data[0]!.description, "fixture coder profile");
  });

  test("run 正常路径：加载声明 → provider.run → 结构化结论 JSON", async () => {
    const calls: Array<{ declName: string; task: string; opts: RunOptions }> = [];
    const r = await runCli(
      ["run", "--capability", "coder", "--task", "写代码", "--cwd", "D:/w", "--timeout-ms", "12345"],
      makeCliOptions({ provider: makeFakeProvider(calls) }),
    );
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { status: string; data: { ok: boolean; output: string; sessionDir: string; exitCode: number; elapsedMs: number } };
    assert.equal(d.status, "ok");
    assert.equal(d.data.ok, true);
    assert.equal(d.data.output, "结论: 完成");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.declName, "coder", "capability 声明装配后传给 provider");
    assert.equal(calls[0]!.task, "写代码");
    assert.equal(calls[0]!.opts.cwd, "D:/w");
    assert.equal(calls[0]!.opts.timeoutMs, 12345);
  });

  test("run --json 键等价于 --flag；capability 位置参数兜底", async () => {
    const calls1: Array<{ declName: string; task: string; opts: RunOptions }> = [];
    const r1 = await runCli(["run", "--json", '{"capability":"coder","task":"json-task"}'], makeCliOptions({ provider: makeFakeProvider(calls1) }));
    assert.equal(r1.exitCode, 0);
    assert.equal(calls1[0]!.task, "json-task", "--json 键等价 --flag");

    const calls2: Array<{ declName: string; task: string; opts: RunOptions }> = [];
    const r2 = await runCli(["run", "research", "--task", "pos-task"], makeCliOptions({ provider: makeFakeProvider(calls2) }));
    assert.equal(r2.exitCode, 0);
    assert.equal(calls2[0]!.declName, "research", "positionals[0] 兜底 capability");
  });

  test("run capability 不存在 → ERR_GATEWAY_UNKNOWN_CAPABILITY", async () => {
    const r = await runCli(["run", "--capability", "nope", "--task", "t"], makeCliOptions({ provider: makeFakeProvider([]) }));
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, GATEWAY_ERROR_CODES.UNKNOWN_CAPABILITY);
    assert.ok(d.message.includes("nope"));
  });

  test("run 缺参数 → ERR_GATEWAY_INVALID_PARAMS（capability / task / timeout-ms）", async () => {
    const opts = makeCliOptions({ provider: makeFakeProvider([]) });
    assert.equal((JSON.parse((await runCli(["run", "--task", "t"], opts)).out) as { code: string }).code, GATEWAY_ERROR_CODES.INVALID_PARAMS);
    assert.equal((JSON.parse((await runCli(["run", "--capability", "coder"], opts)).out) as { code: string }).code, GATEWAY_ERROR_CODES.INVALID_PARAMS);
    const bad = await runCli(["run", "--capability", "coder", "--task", "t", "--timeout-ms", "abc"], opts);
    assert.equal(bad.exitCode, 1);
    assert.equal((JSON.parse(bad.out) as { code: string }).code, GATEWAY_ERROR_CODES.INVALID_PARAMS);
  });

  test("run provider 失败 → 错误码透传 + error 响应带 sessionDir/output（定位失败会话）", async () => {
    const failing = makeFakeProvider([], { ok: false, output: "部分输出", sessionDir: "D:/s", exitCode: -1, elapsedMs: 5, error: { code: GATEWAY_ERROR_CODES.TIMEOUT, message: "超时" } });
    const r = await runCli(["run", "--capability", "coder", "--task", "t"], makeCliOptions({ provider: failing }));
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string; sessionDir?: string; output?: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, GATEWAY_ERROR_CODES.TIMEOUT);
    assert.equal(d.message, "超时");
    assert.equal(d.sessionDir, "D:/s", "失败响应带 sessionDir（调用方定位失败会话产物）");
    assert.equal(d.output, "部分输出", "失败响应带部分输出");
  });

  test("run 委派超时（真实 provider）→ error 响应带 sessionDir（失败会话可定位）", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "ag-state-"));
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir,
      spawnFn: (_c, _a, _o) => new FakeChild(), // neverClose → 强制超时
    });
    const r = await runCli(
      ["run", "--capability", "coder", "--task", "t", "--timeout-ms", "40"],
      makeCliOptions({ provider, capabilityDir: mkFixtureDir({ "coder.md": CODER_FIXTURE }) }),
    );
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string; sessionDir?: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, GATEWAY_ERROR_CODES.TIMEOUT);
    assert.ok(d.sessionDir !== undefined && d.sessionDir.startsWith(stateDir), "超时错误响应带 sessionDir");
    assert.ok(existsSync(join(d.sessionDir!, "result.json")), "失败会话产物已落盘（result.json）");
    const saved = JSON.parse(readFileSync(join(d.sessionDir!, "result.json"), "utf-8")) as RunResult;
    assert.equal(saved.error?.code, GATEWAY_ERROR_CODES.TIMEOUT);
    assert.equal(saved.ok, false);
    // 临时 agent 文件已清理（💭1）
    assert.deepEqual(readdirSync(join(stateDir, "tmp")), [], "超时后 tmp 目录空");
  });

  test("未知命令 → ERR_GATEWAY_UNKNOWN_CMD", async () => {
    const r = await runCli(["bogus"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_GATEWAY_UNKNOWN_CMD");
  });

  test("--json 非法 JSON → ERR_GATEWAY_INVALID_PARAMS", async () => {
    const r = await runCli(["run", "--json", "{bad"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, GATEWAY_ERROR_CODES.INVALID_PARAMS);
  });

  test("capability 目录解析错误 → ERR_GATEWAY（fail-loud 透传）", async () => {
    const brokenDir = mkFixtureDir({ "bad.md": "---\ndescription: no name\n---\n" });
    const r = await runCli(["list"], makeCliOptions({ capabilityDir: brokenDir }));
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.ok(d.message.includes("缺少 name"), "解析错误消息透传");
  });

  await Promise.all(tests);
  console.log(`  agent-gateway: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`agent-gateway 测试失败 ${failed} 项`);
}
