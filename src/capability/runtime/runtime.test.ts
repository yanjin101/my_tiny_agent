// =============================================================================
// 测试：capability runtime（原 agent-gateway 迁入，plan 44 Step 2 裁剪——去掉 CLI 契约部分）
// 覆盖（迁移后原 agent-gateway 测试的核心）：
//   1 capability 声明解析/装配（tools 两种写法 / 未知字段保留 / 缺字段报错 / timeoutMs）
//   2 coder.md 真实 profile 加载
//   3 kimi provider 三路径（mock spawn + 假命令，不真实调 kimi）：正常 / 超时 / 不可执行
//      + 非 0 退出 / cwd 透传 / --agent-file 在 -p 之前
// 全部走注入（spawnFn / capabilityDir 临时目录），零真实 kimi 调用（ENOENT 测试除外——假命令名）。
// 测试串行模式（{name, fn} 注册 + 末尾逐 await——不 Promise.all 交错竞态）。
// =============================================================================

import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseDeclaration, serializeDeclaration, loadCapability, listCapabilities, DEFAULT_CAPABILITIES_DIR } from "./capability-loader.ts";
import { KimiProvider, type ChildLike, type SpawnFn } from "./kimi-provider.ts";
import { CAPABILITY_ERROR_CODES, type CapabilityDeclaration, type DelegationResult } from "../types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 capability runtime (声明加载 + kimi provider)");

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
    const dir = mkdtempSync(join(tmpdir(), "capability-"));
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

  test("verifier.md 真实 profile 加载（默认声明目录）——只读验证 profile：tools 白名单只读 + outputContract 裁决契约", () => {
    const d = loadCapability("verifier", DEFAULT_CAPABILITIES_DIR);
    assert.ok(d !== undefined, "verifier.md 存在");
    assert.equal(d!.name, "verifier");
    assert.ok(d!.whenToUse !== undefined && d!.whenToUse.length > 0, "whenToUse 非空（judge 判据 LLM 裁决）");
    assert.ok(d!.tools!.includes("Read") && d!.tools!.includes("Grep") && d!.tools!.includes("Glob"), "tools 白名单含只读工具");
    assert.ok(
      !d!.tools!.some((t) => ["Edit", "Write", "Bash", "BashTool"].includes(t)),
      `verifier 无写工具（验证职责不写产物——与 coder 开发职责分离）: ${JSON.stringify(d!.tools)}`,
    );
    assert.ok(d!.outputContract !== undefined && d!.outputContract.length > 0, "outputContract 非空（judge 判据能力断言依赖）");
    assert.ok(d!.outputContract.includes("ok") && d!.outputContract.includes("reason"), "outputContract 声明裁决 JSON {ok, reason} 契约");
    assert.ok(d!.body.includes("裁决") && d!.body.includes("JSON"), "正文含裁决纪律（只输出一行 JSON {ok, reason}）");
  });

  // ---------------------------------------------------------------------------
  // 2. kimi provider 三路径（mock spawn + 假命令）
  // ---------------------------------------------------------------------------

  test("provider 正常路径：--agent-file 在 -p 之前 + spawn cwd + stdout/exitCode/sessionDir", async () => {
    const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
    const agentTexts: string[] = [];
    const stateDir = mkdtempSync(join(tmpdir(), "cap-state-"));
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
    const saved = JSON.parse(readFileSync(join(result.sessionDir, "result.json"), "utf-8")) as DelegationResult;
    assert.equal(saved.ok, true);
    assert.equal(saved.output, "结论: 完成");
  });

  test("provider 超时：kill 子进程 + ERR_CAPABILITY_TIMEOUT", async () => {
    const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), "cap-state-"));
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir,
      spawnFn: makeSpawnFn(calls, { neverClose: true }),
    });
    const result = await provider.run(decl(), "t", { timeoutMs: 60 });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, CAPABILITY_ERROR_CODES.TIMEOUT);
    assert.ok(result.elapsedMs < 2000, "超时按时返回");
    assert.equal(calls.length, 1);
    // 超时路径临时 agent 文件仍清理（💭1：finish 删 + close 补删兜底）
    assert.deepEqual(readdirSync(join(stateDir, "tmp")), [], "超时后临时 agent 文件已清理（tmp 目录空）");
  });

  test("provider 超时 kill 了子进程（FakeChild.kill 被调）", async () => {
    const child = new FakeChild();
    const spyProvider = new KimiProvider({
      kimiBin: "kimi",
      stateDir: mkdtempSync(join(tmpdir(), "cap-state-")),
      spawnFn: () => child,
    });
    const result = await spyProvider.run(decl(), "t", { timeoutMs: 40 });
    assert.equal(result.error?.code, CAPABILITY_ERROR_CODES.TIMEOUT);
    assert.ok(child.killed.length >= 1, "超时后 kill 子进程（child.kill 兜底）");
  });

  test("provider decl.timeoutMs 生效（RunOptions 未给时用声明超时）", async () => {
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir: mkdtempSync(join(tmpdir(), "cap-state-")),
      spawnFn: (_c, _a, _o) => new FakeChild(),
    });
    const r = await provider.run(decl({ timeoutMs: 40 }), "t");
    assert.equal(r.error?.code, CAPABILITY_ERROR_CODES.TIMEOUT);
  });

  test("provider 非 0 退出：ERR_CAPABILITY_DELEGATION_FAILED（含 stderr 尾部）", async () => {
    const provider = new KimiProvider({
      kimiBin: "kimi",
      stateDir: mkdtempSync(join(tmpdir(), "cap-state-")),
      spawnFn: makeSpawnFn([], { stderr: "line1\nboom\n", exitCode: 2 }),
    });
    const result = await provider.run(decl(), "t");
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, CAPABILITY_ERROR_CODES.DELEGATION_FAILED);
    assert.ok(result.error?.message.includes("boom"), "stderr 尾部进错误消息");
    assert.equal(result.exitCode, 2);
  });

  test("provider kimi 不可执行：真实 spawn ENOENT（假命令名）→ ERR_CAPABILITY_KIMI_UNAVAILABLE", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "cap-state-"));
    const provider = new KimiProvider({
      kimiBin: "kimi-capability-ghost-bin",
      stateDir,
    });
    const result = await provider.run(decl(), "t", { timeoutMs: 5000 });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, CAPABILITY_ERROR_CODES.KIMI_UNAVAILABLE);
    assert.ok(result.error?.message.includes("kimi"), "错误消息含 kimi");
    // ENOENT 路径临时 agent 文件仍清理（💭1）
    assert.deepEqual(readdirSync(join(stateDir, "tmp")), [], "ENOENT 路径临时 agent 文件已清理");
  });

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  capability runtime: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`capability runtime 测试失败 ${failed} 项`);
}
