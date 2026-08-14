// =============================================================================
// 测试：workflow 编排层（plan 43 Step 2-5；plan 44 Step 5 委派通道改造——judge 判据从
// spawn agent-gateway 改为注入 delegate；plan 48 Step 2-3——step type 解析/校验 + self 纯门禁分流）
// 覆盖：
//   1 声明解析/装配（frontmatter + 步骤块 + shape 校验：缺字段/坏 next 引用/非法 retry/重复 id/无步骤）
//     + type 解析（plan 48：self/delegate/缺省/非法值）+ type shape 校验（self 带 capability / self 缺 judge / delegate 缺 capability）
//   2 develop.md 真实声明加载（默认声明目录；plan 48：五步 type 标注——4 self + 1 delegate）
//   3 判据四类型（file/grep/cmd/judge，judge 用注入 delegate）
//      + 异常穿透（grep 文件不可读/正则非法、cmd 命令不存在、judge 裁决契约破坏/委派异常）
//   4 分支路由（正常线性流 / pass→next 跳转 / fail→retry→pass / retry 耗尽→abort /
//      judge 决定 pass/fail / 整体超时 / 环检测 / startStep 起始 / UNKNOWN_STEP）
//   3.5 plan 45：任务上下文注入（--instance/inputs）+ 能力前提断言（CAPABILITY_PREREQ/INPUTS_MISSING）
//   3.6 plan 48：step type 分流——self 纯门禁（零委派 + judge pass/fail/retry + judge 类型判据 + inputs 契约
//       + judge 判据能力断言：声明不存在/缺 outputContract → CAPABILITY_PREREQ，存在 → 正常求值）
//       + 缺省 delegate 向后兼容回归
//   3.55 plan 50：声明变量 {instance_file}——替换（task/file path/grep path/cmd command；grep pattern 不替换，💭-4 补测）+
//       unbound fail-loud（连锁全声明早报错——后续步骤引用也拦截，💭-5；单步门禁只查执行步 🟡-1 修复）+ 绝对路径判据
//   3.56 plan 51：judge 判据绝对路径支持——file/grep 判据绝对路径直接用（isAbsolute 判定：绝对不 join / 相对 join）；
//       --instance 跨盘（跨目录）绝对路径 + {instance_file} 假阴性修复；toJudgePath 删除（executor 不再绝对→相对转换）
//   3.7 plan 49：单步门禁（--step）——startStep + singleStep 只执行该步（后续步骤不委派）+ 之前步骤
//       skipped + completed；pass=next 单步也 completed；判据不绿单步 abort；缺省（无 singleStep）
//       连锁回归（存量用例不破）+ CLI --step 接线（路径/名字形式只跑该步）
//   5 CLI 契约（help --json CLIHelpResponse + list + run 正常/错误路径 + 落盘）
// 全部走注入（delegate / evaluate / spawnSync），零真实 kimi 调用。
// 测试串行模式（{name, fn} 注册 + 末尾逐 await——plan Step 6 纪律，不 Promise.all 交错）。
// =============================================================================

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { loadWorkflow, listWorkflows, parseWorkflow, DEFAULT_WORKFLOWS_DIR } from "./workflow-loader.ts";
import { evaluateJudge, type JudgeResult } from "./judge-engine.ts";
import { buildTaskContext, executeWorkflow, resolveInstanceFile } from "./workflow-executor.ts";
import type { DelegationResult, DelegateFn } from "./workflow-executor.ts";
import { runCli } from "./cli.ts";
import { WORKFLOW_ERROR_CODES, type WorkflowDeclaration } from "./types.ts";
import type { CapabilityDeclaration } from "../capability/types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 workflow (workflow 编排层)");

  // ---------------------------------------------------------------------------
  // 测试夹具
  // ---------------------------------------------------------------------------

  const mkFixtureDir = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "workflow-"));
    for (const [name, content] of Object.entries(files)) {
      const p = join(dir, name);
      mkdirSync(dirname(p), { recursive: true }); // 支持嵌套路径（artifacts/out.txt）
      writeFileSync(p, content, "utf-8");
    }
    return dir;
  };

  /** 线性两步骤声明（a → b → done） */
  const LINEAR_FIXTURE = `---
name: demo
description: demo linear workflow
---

# workflow: demo

## step: a

- capability: coder
- task: 步骤 a 任务
- pass → next(b) / fail → abort

## step: b

- capability: coder
- task: 步骤 b 任务
- pass → done / fail → abort
`;

  /** 线性四步骤声明（a → b → c → d，d done——plan 49 单步门禁测试用：startStep=b 单步时 c/d 必须未委派） */
  const QUAD_FIXTURE = `---
name: quad
description: four-step linear workflow
---

# workflow: quad

## step: a

- capability: coder
- task: 步骤 a 任务
- pass → next(b) / fail → abort

## step: b

- capability: coder
- task: 步骤 b 任务
- pass → next(c) / fail → abort

## step: c

- capability: coder
- task: 步骤 c 任务
- pass → next(d) / fail → abort

## step: d

- capability: coder
- task: 步骤 d 任务
- pass → done / fail → abort
`;

  /** 跳转声明（a → c，跳过 b） */
  const JUMP_FIXTURE = `---
name: jump
description: jump workflow
---

# workflow: jump

## step: a

- capability: coder
- task: a 任务
- pass → next(c) / fail → abort

## step: b

- capability: coder
- task: b 任务（应被跳过）
- pass → done / fail → abort

## step: c

- capability: coder
- task: c 任务
- pass → done / fail → abort
`;

  /** 重试声明（a fail → retry(2) → abort） */
  const RETRY_FIXTURE = `---
name: retry-demo
description: retry workflow
---

# workflow: retry-demo

## step: a

- capability: coder
- task: 易失败任务
- pass → done / fail → retry(2) → abort
`;

  /** judge 声明（a 有 file 判据） */
  const JUDGE_FIXTURE = `---
name: judged
description: judged workflow
---

# workflow: judged

## step: a

- capability: coder
- task: 产出文件任务
- judge: file: artifacts/out.txt
- pass → done / fail → abort
`;

  /** 假委派：按调用序号取行为（越界用最后一个） */
  const makeDelegate = (
    behaviors: Array<Partial<DelegationResult>>,
  ): { delegate: DelegateFn; calls: Array<{ capability: string; task: string }> } => {
    const calls: Array<{ capability: string; task: string }> = [];
    let idx = 0;
    const delegate: DelegateFn = async (capability, task) => {
      calls.push({ capability, task });
      const b = behaviors[Math.min(idx++, behaviors.length - 1)] ?? {};
      return { ok: b.ok ?? true, output: b.output ?? "结论: 完成", sessionDir: b.sessionDir ?? "", exitCode: b.exitCode ?? 0, elapsedMs: 1, ...b };
    };
    return { delegate, calls };
  };

  /** 假 delegate（judge 判据测试用）：固定 DelegationResult 形状 */
  const judgeDelegate = (result: Partial<DelegationResult>): DelegateFn => async () => ({
    ok: true,
    output: "",
    sessionDir: "D:/s",
    exitCode: 0,
    elapsedMs: 1,
    ...result,
  });

  /** mock capability 声明（宽松：任意 capability 存在 + outputContract 非空）——测试注入点，替代真实 capability 服务 load（测试独立于 runtime/capabilities/ 目录） */
  const mockDecl = (name: string): CapabilityDeclaration => ({
    name,
    description: `mock ${name}`,
    body: "mock body",
    rawFrontmatter: {},
    outputContract: "mock output contract",
  });
  /** mock loadCapability：默认全部存在且契约满足（缺省/契约缺失场景在用例内再覆盖） */
  const mockLoadCapability = (name: string): CapabilityDeclaration | undefined => mockDecl(name);

  // ---------------------------------------------------------------------------
  // 1. 声明解析/装配
  // ---------------------------------------------------------------------------

  test("parseWorkflow：frontmatter meta + 步骤块（capability/task/judge/pass/fail 合写行）", () => {
    const d = parseWorkflow(LINEAR_FIXTURE, "demo");
    assert.equal(d.meta.name, "demo");
    assert.equal(d.meta.description, "demo linear workflow");
    assert.deepEqual(d.steps.map((s) => s.id), ["a", "b"]);
    const a = d.steps[0]!;
    assert.equal(a.capability, "coder");
    assert.equal(a.task, "步骤 a 任务");
    assert.equal(a.judge, undefined);
    assert.equal(a.pass, "next");
    assert.equal(a.next, "b");
    assert.deepEqual(a.fail, { action: "abort" });
    const b = d.steps[1]!;
    assert.equal(b.pass, "done");
  });

  test("parseWorkflow：judge 表达式四类型（file/grep/cmd/judge 前缀）", () => {
    const d = parseWorkflow(
      `---
name: judges
description: all judge kinds
---

## step: s1
- capability: coder
- task: t
- judge: file: docs/out.md
- pass → done / fail → abort

## step: s2
- capability: coder
- task: t
- judge: grep: "重要" docs/out.md
- pass → done / fail → abort

## step: s3
- capability: coder
- task: t
- judge: cmd: npm run check
- pass → done / fail → abort

## step: s4
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      "judges",
    );
    assert.deepEqual(d.steps[0]!.judge, { kind: "file", path: "docs/out.md" });
    assert.deepEqual(d.steps[1]!.judge, { kind: "grep", pattern: "重要", path: "docs/out.md" });
    assert.deepEqual(d.steps[2]!.judge, { kind: "cmd", command: "npm run check" });
    assert.deepEqual(d.steps[3]!.judge, { kind: "judge", capability: "verifier" });
  });

  test("parseWorkflow：judge-timeout-ms 解析（合法值 / 非法值报错 / 未声明字段不存在）", () => {
    const d = parseWorkflow(
      `---
name: timeout-demo
description: judge timeout
---

## step: a
- capability: coder
- task: t
- judge: cmd: npm test
- judge-timeout-ms: 300000
- pass → done / fail → abort
`,
      "timeout-demo",
    );
    assert.equal(d.steps[0]!.judgeTimeoutMs, 300000, "judge-timeout-ms 解析为正整数毫秒");
    // 未声明 → 字段不存在（缺省 60s 由 judge-engine 兜底，向后兼容）
    assert.equal(parseWorkflow(LINEAR_FIXTURE, "demo").steps[0]!.judgeTimeoutMs, undefined, "未声明 judgeTimeoutMs 字段不存在");
    // 非法值（非正整数/负值/小数）→ 报错
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- judge: cmd: npm test\n- judge-timeout-ms: abc\n- pass → done\n", "x"),
      /judge-timeout-ms 非法/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- judge: cmd: npm test\n- judge-timeout-ms: -1\n- pass → done\n", "x"),
      /judge-timeout-ms 非法/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- judge: cmd: npm test\n- judge-timeout-ms: 0\n- pass → done\n", "x"),
      /judge-timeout-ms 非法/,
    );
  });

  test("parseWorkflow：inputs 列表解析（合法列表/空列表/未声明/空项非法/非方括号非法）", () => {
    const d = parseWorkflow(
      `---
name: inputs-demo
description: inputs forms
---

## step: a
- capability: coder
- task: t
- inputs: [docs/spec.md, docs/design.md]
- pass → done / fail → abort
`,
      "inputs-demo",
    );
    assert.deepEqual(d.steps[0]!.inputs, ["docs/spec.md", "docs/design.md"]);
    // 空列表 [] 合法（等价未声明，元素全非空）
    const d2 = parseWorkflow(
      `---
name: empty
description: empty inputs
---

## step: a
- capability: coder
- task: t
- inputs: []
- pass → done / fail → abort
`,
      "empty",
    );
    assert.equal(d2.steps[0]!.inputs?.length ?? 0, 0, "空列表合法");
    // 未声明 → 字段不存在
    assert.equal(parseWorkflow(LINEAR_FIXTURE, "demo").steps[0]!.inputs, undefined, "未声明 inputs 字段不存在");
    // 空项非法（[a.md, ]）
    assert.throws(
      () => parseWorkflow("---\nname: bad\ndescription: bad\n---\n## step: a\n- capability: coder\n- task: t\n- inputs: [a.md, ]\n- pass → done\n", "bad"),
      /inputs 列表元素必须是非空字符串/,
    );
    // 非方括号格式非法
    assert.throws(
      () => parseWorkflow("---\nname: bad2\ndescription: bad2\n---\n## step: a\n- capability: coder\n- task: t\n- inputs: a.md\n- pass → done\n", "bad2"),
      /inputs 格式非法/,
    );
  });

  test("parseWorkflow：inputs 带引号元素剥首尾引号（双引号/单引号包裹，路径含空格可显式写引号）", () => {
    const d = parseWorkflow(
      `---
name: quoted-inputs
description: quoted inputs
---

## step: a
- capability: coder
- task: t
- inputs: ["docs/a.md", 'b c.md', "d e f.md"]
- pass → done / fail → abort
`,
      "quoted-inputs",
    );
    assert.deepEqual(d.steps[0]!.inputs, ["docs/a.md", "b c.md", "d e f.md"], "元素剥首尾引号后路径可带空格");
  });

  test("parseWorkflow：fail 分离行 + retry(N) + retries 缺省", () => {
    const d = parseWorkflow(
      `---
name: retry
description: retry forms
---

## step: a
- capability: coder
- task: t
- pass → done
- fail → retry(5)
`,
      "retry",
    );
    assert.deepEqual(d.steps[0]!.fail, { action: "retry", retries: 5 });
    const d2 = parseWorkflow(
      `---
name: retry2
description: retry default
---

## step: a
- capability: coder
- task: t
- pass → done
- fail → retry
`,
      "retry2",
    );
    assert.deepEqual(d2.steps[0]!.fail, { action: "retry" }, "retries 缺省（执行器默认 1）");
  });

  test("parseWorkflow：shape 校验——缺 frontmatter/name/description/capability/task/pass", () => {
    assert.throws(() => parseWorkflow("no fm", "x"), /缺少 frontmatter/);
    assert.throws(() => parseWorkflow("---\ndescription: d\n---\n", "x"), /缺少 name/);
    assert.throws(() => parseWorkflow("---\nname: n\n---\n", "x"), /缺少 description/);
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- task: t\n- pass → done\n", "x"),
      /缺少 capability/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- pass → done\n", "x"),
      /缺少 task/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n", "x"),
      /缺少 pass 分支/,
    );
  });

  test("parseWorkflow：type 解析（self/delegate/缺省/非法值）", () => {
    // 显式 self / delegate
    const d = parseWorkflow(
      `---
name: typed
description: typed steps
---

## step: self-step
- type: self
- task: t
- judge: file: out.txt
- pass → done / fail → abort

## step: delegate-step
- type: delegate
- capability: coder
- task: t
- pass → done / fail → abort
`,
      "typed",
    );
    assert.equal(d.steps[0]!.type, "self");
    assert.equal(d.steps[0]!.capability, undefined, "self 步骤无 capability 字段");
    assert.equal(d.steps[1]!.type, "delegate");
    // 缺省 type → 字段不存在（执行器按 delegate 处理——向后兼容）
    const legacy = parseWorkflow(LINEAR_FIXTURE, "demo");
    assert.equal(legacy.steps[0]!.type, undefined, "无 type 字段的存量声明 type 字段不存在");
    // 非法 type 值 → 报错
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- type: hybrid\n- capability: coder\n- task: t\n- pass → done\n", "x"),
      /type 非法.*self\/delegate/,
    );
  });

  test("parseWorkflow：type shape 校验——self 带 capability 报错 / self 缺 judge 报错 / delegate 缺 capability 报错", () => {
    // self + capability → 报错（同一个活两个人干，语义重复）
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- type: self\n- capability: coder\n- task: t\n- judge: file: out.txt\n- pass → done\n", "x"),
      /self.*不应声明 capability/,
    );
    // self 缺 judge → 报错（纯门禁依赖判据）
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- type: self\n- task: t\n- pass → done\n", "x"),
      /self.*必须有 judge/,
    );
    // delegate 缺 capability → 报错（委派步骤必填）
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- type: delegate\n- task: t\n- pass → done\n", "x"),
      /缺少 capability/,
    );
  });

  test("parseWorkflow：shape 校验——坏 next 引用 / pass=done 带 next / 非法 retry / 重复 id / 无步骤", () => {
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- pass → next(ghost) / fail → abort\n", "x"),
      /next 引用不存在.*ghost/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- pass → next(b)\n- pass → done\n## step: b\n- capability: coder\n- task: t2\n- pass → done\n", "x"),
      /pass=done 不应再指定 next/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- pass → done\n- fail → retry(0)\n", "x"),
      /retries 必须是正整数/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- pass → done\n- fail → nope\n", "x"),
      /fail 分支格式非法/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- judge: weird: x\n- pass → done\n", "x"),
      /judge 表达式前缀非法/,
    );
    assert.throws(
      () => parseWorkflow("---\nname: n\ndescription: d\n---\n## step: a\n- capability: coder\n- task: t\n- pass → done\n## step: a\n- capability: coder\n- task: t2\n- pass → done\n", "x"),
      /步骤 id 重复/,
    );
    assert.throws(() => parseWorkflow("---\nname: n\ndescription: d\n---\n", "x"), /无任何步骤/);
  });

  test("loadWorkflow：存在返回 / 不存在 undefined / 非法名防路径穿越", () => {
    const dir = mkFixtureDir({ "demo.md": LINEAR_FIXTURE });
    assert.equal(loadWorkflow("demo", dir)?.meta.name, "demo");
    assert.equal(loadWorkflow("nope", dir), undefined);
    assert.throws(() => loadWorkflow("../../evil", dir), /workflow 名非法/);
  });

  test("listWorkflows：目录扫描按文件名排序 + 解析失败 fail-loud + 空目录", () => {
    const dir = mkFixtureDir({ "demo.md": LINEAR_FIXTURE, "jump.md": JUMP_FIXTURE });
    assert.deepEqual(listWorkflows(dir).map((w) => w.meta.name), ["demo", "jump"]);
    const broken = mkFixtureDir({ "bad.md": "---\ndescription: no name\n---\n" });
    assert.throws(() => listWorkflows(broken), /缺少 name/);
    assert.deepEqual(listWorkflows(mkFixtureDir({})), []);
  });

  test("develop.md 真实声明加载（默认声明目录，五步）", () => {
    const d = loadWorkflow("develop", DEFAULT_WORKFLOWS_DIR);
    assert.ok(d !== undefined, "develop.md 存在");
    assert.equal(d!.meta.name, "develop");
    assert.deepEqual(d!.steps.map((s) => s.id), ["orient", "design", "implement", "test", "verify"]);
    for (const s of d!.steps) {
      assert.ok(s.task.length > 0, `步骤 ${s.id} 有 task`);
      assert.ok(s.pass === "next" || s.pass === "done", `步骤 ${s.id} 有 pass 分支`);
      if (s.pass === "next") assert.ok(d!.steps.some((x) => x.id === s.next), `步骤 ${s.id} next 引用存在`);
    }
    assert.equal(d!.steps[4]!.pass, "done", "verify 为末步（pass → done）");
    // plan 48：五步类型标注——orient/design/test/verify = self（纯门禁，无 capability）+ implement = delegate（coder）
    assert.deepEqual(
      d!.steps.map((s) => [s.id, s.type ?? "delegate"]),
      [["orient", "self"], ["design", "self"], ["implement", "delegate"], ["test", "self"], ["verify", "self"]],
      "五步 type 标注（缺省 = delegate）",
    );
    for (const s of d!.steps) {
      if (s.type === "self") {
        assert.equal(s.capability, undefined, `self 步骤 ${s.id} 无 capability`);
        assert.ok(s.judge !== undefined, `self 步骤 ${s.id} 有 judge（纯门禁依赖判据）`);
      } else {
        assert.ok((s.capability ?? "").length > 0, `delegate 步骤 ${s.id} 有 capability`);
      }
    }
    // cmd 判据长命令超时（bug 修复）：test（npm test）/verify（npm run verify）步声明 300s 判据超时
    assert.equal(d!.steps[3]!.judgeTimeoutMs, 300_000, "test 步 judge-timeout-ms=300000（npm test >60s）");
    assert.equal(d!.steps[4]!.judgeTimeoutMs, 300_000, "verify 步 judge-timeout-ms=300000（npm run verify 更久）");
    assert.equal(d!.steps[0]!.judgeTimeoutMs, undefined, "orient 步不声明（check 较快，缺省 60s）");
    // plan 50：orient 判据 slug 化——file: {instance_file}（替代硬编码 workflow-orchestration.md，{instance_file} 由 run --instance 替换）
    assert.deepEqual(d!.steps[0]!.judge, { kind: "file", path: "{instance_file}" }, "orient 判据 = file: {instance_file}（plan 50）");
  });

  // ---------------------------------------------------------------------------
  // 2. 判据四类型 + 异常穿透
  // ---------------------------------------------------------------------------

  test("judge file：文件存在 = pass / 不存在 = 不 pass（非异常）", async () => {
    const dir = mkFixtureDir({ "out.txt": "hello" });
    assert.deepEqual(await evaluateJudge({ kind: "file", path: "out.txt" }, dir), { passed: true, detail: "文件存在: out.txt" });
    const r = await evaluateJudge({ kind: "file", path: "missing.txt" }, dir);
    assert.equal(r.passed, false);
    assert.ok(r.detail.includes("不存在"));
  });

  test("judge file：目录不是文件（statSync isFile 判定）→ 不 pass 且 detail 区分目录", async () => {
    const dir = mkFixtureDir({});
    mkdirSync(join(dir, "subdir"), { recursive: true });
    const r = await evaluateJudge({ kind: "file", path: "subdir" }, dir);
    assert.equal(r.passed, false, "目录恒真修复——file 判据要求文件");
    assert.ok(r.detail.includes("目录"), `detail 区分目录: ${r.detail}`);
  });

  test("judge file：绝对路径判据（plan 51 isAbsolute 判定——绝对直接用不 join）", async () => {
    const dir = mkFixtureDir({ "out.txt": "hello" });
    const absPath = join(dir, "out.txt"); // mkdtemp 绝对路径——win32 join(cwd, abs) 拼成垃圾路径假阴性，修复前会 fail
    assert.deepEqual(await evaluateJudge({ kind: "file", path: absPath }, dir), { passed: true, detail: `文件存在: ${absPath}` });
    // 绝对路径指向不存在文件 → 不 pass（非异常，行为与相对路径一致）
    const missingAbs = join(dir, "ghost.txt");
    assert.equal((await evaluateJudge({ kind: "file", path: missingAbs }, dir)).passed, false);
  });

  test("judge grep：命中 = pass / 未命中 = 不 pass / 文件不可读 = 异常穿透 / 正则非法 = 异常穿透", async () => {
    const dir = mkFixtureDir({ "doc.md": "核心结论\n第二行\n" });
    assert.equal((await evaluateJudge({ kind: "grep", pattern: "核心", path: "doc.md" }, dir)).passed, true);
    assert.equal((await evaluateJudge({ kind: "grep", pattern: "不存在的词", path: "doc.md" }, dir)).passed, false);
    await assert.rejects(() => evaluateJudge({ kind: "grep", pattern: "x", path: "no-such-file.md" }, dir), /grep 读文件失败/);
    await assert.rejects(() => evaluateJudge({ kind: "grep", pattern: "(", path: "doc.md" }, dir), /正则非法/);
  });

  test("judge grep：绝对路径判据（plan 51 isAbsolute 判定——绝对直接用不 join）", async () => {
    const dir = mkFixtureDir({ "doc.md": "核心结论" });
    const absPath = join(dir, "doc.md"); // mkdtemp 绝对路径——join(cwd, abs) 拼垃圾假阴性（win32）
    assert.equal((await evaluateJudge({ kind: "grep", pattern: "核心", path: absPath }, dir)).passed, true, "grep 判据绝对路径直接用命中");
    assert.equal((await evaluateJudge({ kind: "grep", pattern: "无此词", path: absPath }, dir)).passed, false, "绝对路径 grep 未命中 = 不 pass");
  });

  test("judge cmd：退出码 0 = pass / 非 0 = 不 pass / 命令不存在 = 异常穿透", async () => {
    const dir = mkFixtureDir({});
    assert.equal((await evaluateJudge({ kind: "cmd", command: 'node -e "process.exit(0)"' }, dir)).passed, true);
    const r = await evaluateJudge({ kind: "cmd", command: 'node -e "process.exit(1)"' }, dir);
    assert.equal(r.passed, false);
    assert.ok(r.detail.includes("退出码 1"));
    await assert.rejects(() => evaluateJudge({ kind: "cmd", command: "workflow-ghost-cmd-xyz" }, dir), /cmd 不可执行/);
  });

  test("judge cmd：Windows 直连 ENOENT + PATH 内 .cmd shim 存在 → cmd /c 兜底（npm 只有 npm.cmd 无 npm.exe）", async () => {
    const dir = mkFixtureDir({});
    const shimDir = mkdtempSync(join(tmpdir(), "workflow-shim-"));
    writeFileSync(join(shimDir, "npm.cmd"), "@echo off\r\n", "utf-8");
    const origPath = process.env.PATH;
    process.env.PATH = shimDir; // PATH 仅含 shim 目录（含 npm.cmd，无 npm.exe）
    const origPlatform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const calls: Array<[string, string[]]> = [];
      const mockSpawn = ((c: string, args: string[]) => {
        calls.push([c, args]);
        if (c === "npm") {
          // 复现 bug：只有 npm.cmd 无 npm.exe，直连 spawnSync('npm') 报 ENOENT（不是 EINVAL）
          return { error: Object.assign(new Error("spawn npm ENOENT"), { code: "ENOENT" }) };
        }
        return { status: 0, stdout: "", stderr: "" };
      }) as unknown as typeof spawnSync;
      const r = await evaluateJudge({ kind: "cmd", command: "npm run check -- --strict" }, dir, { spawn: mockSpawn });
      assert.equal(r.passed, true, "shim 存在 → cmd /c 兜底执行成功");
      assert.equal(calls.length, 2, "先直连失败后走 cmd /c 兜底");
      assert.equal(calls[1]![0], "cmd", `兜底以 cmd 为命令: ${calls[1]![0]}`);
      assert.deepEqual(calls[1]![1], ["/c", "npm", "run", "check", "--", "--strict"], "兜底参数 = /c + 原命令分词");
    } finally {
      process.env.PATH = origPath;
      if (origPlatform !== undefined) Object.defineProperty(process, "platform", origPlatform);
    }
  });

  test("judge cmd：Windows 直连 ENOENT + PATH 内无 .cmd → 异常穿透（真命令不存在，保持原行为）", async () => {
    const dir = mkFixtureDir({});
    const origPlatform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const calls: Array<[string, string[]]> = [];
      const mockSpawn = ((c: string, args: string[]) => {
        calls.push([c, args]);
        return { error: Object.assign(new Error(`spawn ${c} ENOENT`), { code: "ENOENT" }) };
      }) as unknown as typeof spawnSync;
      await assert.rejects(() => evaluateJudge({ kind: "cmd", command: "workflow-ghost-cmd-xyz" }, dir, { spawn: mockSpawn }), /cmd 不可执行/);
      assert.equal(calls.length, 1, "PATH 无 shim → 不兜底，单次直连后异常穿透");
    } finally {
      if (origPlatform !== undefined) Object.defineProperty(process, "platform", origPlatform);
    }
  });

  test("judge cmd：判据级 timeoutMs 生效（mock spawnSync 断言 timeout 传入非缺省值）", async () => {
    const dir = mkFixtureDir({});
    let capturedTimeout: number | undefined;
    const mockSpawn = ((_c: string, _args: string[], opts: { timeout?: number }) => {
      capturedTimeout = opts.timeout;
      return { status: 0, stdout: "", stderr: "" };
    }) as unknown as typeof spawnSync;
    const r = await evaluateJudge({ kind: "cmd", command: "npm test", timeoutMs: 300_000 }, dir, { spawn: mockSpawn });
    assert.equal(r.passed, true);
    assert.equal(capturedTimeout, 300_000, "judge.timeoutMs 传入 spawnSync timeout（长命令不被 60s 截断）");
  });

  test("judge cmd：缺省超时 60s（无 timeoutMs 字段 → 现有行为不破）", async () => {
    const dir = mkFixtureDir({});
    let capturedTimeout: number | undefined;
    const mockSpawn = ((_c: string, _args: string[], opts: { timeout?: number }) => {
      capturedTimeout = opts.timeout;
      return { status: 0, stdout: "", stderr: "" };
    }) as unknown as typeof spawnSync;
    await evaluateJudge({ kind: "cmd", command: "npm test" }, dir, { spawn: mockSpawn });
    assert.equal(capturedTimeout, 60_000, "无 timeoutMs 缺省 60s");
  });

  test("judge cmd：opts.judgeTimeoutMs（步骤级声明）优先于 judge.timeoutMs（判据级）", async () => {
    const dir = mkFixtureDir({});
    let capturedTimeout: number | undefined;
    const mockSpawn = ((_c: string, _args: string[], opts: { timeout?: number }) => {
      capturedTimeout = opts.timeout;
      return { status: 0, stdout: "", stderr: "" };
    }) as unknown as typeof spawnSync;
    await evaluateJudge({ kind: "cmd", command: "npm test", timeoutMs: 60_000 }, dir, { spawn: mockSpawn, judgeTimeoutMs: 300_000 });
    assert.equal(capturedTimeout, 300_000, "步骤级声明覆盖判据级");
  });

  test("judge judge：裁决 JSON 二次解析（ok=true → pass / ok=false → fail）+ 委派 error → fail + 契约破坏穿透", async () => {
    const dir = mkFixtureDir({});
    // 裁决达标（子 agent 输出 {"ok":true}）→ pass
    const passDelegate = judgeDelegate({ output: '{"ok":true,"reason":"达标"}' });
    assert.equal((await evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: passDelegate })).passed, true);
    // 裁决达标 + 夹带文本（```json 围栏）→ 提取第一个 {…} 块 → pass（LLM 输出容忍）
    const fencedDelegate = judgeDelegate({ output: '```json\n{"ok":true,"reason":"达标"}\n```' });
    assert.equal((await evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: fencedDelegate })).passed, true);
    // 关键场景（断链修复）：委派通道 ok（ok=true = kimi 退出码 0）但子 agent
    // 裁决不达标（ok=false）→ 必须判 fail（此前 output 不解析被误判 pass）
    const failDelegate = judgeDelegate({ output: '{"ok":false,"reason":"产物缺失"}' });
    const r = await evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: failDelegate });
    assert.equal(r.passed, false);
    assert.ok(r.detail.includes("产物缺失"), `detail 带裁决 reason: ${r.detail}`);
    // 委派 error（委派验证失败 = 不 pass，非异常）
    const errDelegate = judgeDelegate({ ok: false, error: { code: "ERR_X", message: "产物不达标" } });
    assert.equal((await evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: errDelegate })).passed, false);
    // 委派 ok=false（kimi 非 0 退出）→ fail（非异常）
    const falseDelegate = judgeDelegate({ ok: false, output: "不达标" });
    assert.equal((await evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: falseDelegate })).passed, false);
    // 裁决契约破坏：委派 ok 但 output 非 JSON → 异常穿透
    const badVerdictDelegate = judgeDelegate({ output: "不是 JSON" });
    await assert.rejects(() => evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: badVerdictDelegate }), /裁决输出非 JSON/);
    // 裁决契约破坏：output 为空 → 异常穿透
    const emptyVerdictDelegate = judgeDelegate({ output: "" });
    await assert.rejects(() => evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: emptyVerdictDelegate }), /裁决输出为空/);
    // 委派链路异常（delegate throw）→ 异常穿透
    const throwingDelegate: DelegateFn = async () => {
      throw new Error("委派链路异常");
    };
    await assert.rejects(() => evaluateJudge({ kind: "judge", capability: "verifier" }, dir, { delegate: throwingDelegate }), /委派链路异常/);
  });

  // ---------------------------------------------------------------------------
  // 3. 执行器分支路由
  // ---------------------------------------------------------------------------

  test("executeWorkflow 正常线性流：顺序委派 a→b → completed", async () => {
    const decl = parseWorkflow(LINEAR_FIXTURE, "demo");
    const { delegate, calls } = makeDelegate([{ ok: true }, { ok: true }]);
    const r = await executeWorkflow(decl, { delegate });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.error, undefined);
    assert.deepEqual(r.steps.map((s) => s.stepId), ["a", "b"]);
    assert.ok(r.steps.every((s) => s.status === "pass"));
    assert.deepEqual(calls.map((c) => c.capability), ["coder", "coder"]);
    assert.deepEqual(calls.map((c) => c.task), ["步骤 a 任务", "步骤 b 任务"]);
  });

  test("executeWorkflow pass→next 跳转：跳过 b，委派 a→c → completed", async () => {
    const decl = parseWorkflow(JUMP_FIXTURE, "jump");
    const { delegate, calls } = makeDelegate([{ ok: true }, { ok: true }]);
    const r = await executeWorkflow(decl, { delegate });
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => s.stepId), ["a", "c"], "b 被 next 引用跳过（不在执行序列）");
    assert.deepEqual(calls.map((c) => c.task), ["a 任务", "c 任务"], "委派只发生 a 与 c");
  });

  test("executeWorkflow fail→retry→pass：第一次失败重试后通过（retryCount=1）", async () => {
    const decl = parseWorkflow(RETRY_FIXTURE, "retry-demo");
    const { delegate, calls } = makeDelegate([{ ok: false }, { ok: true }]);
    const r = await executeWorkflow(decl, { delegate });
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.retryCount, 1, "失败 1 次后重试通过");
    assert.equal(calls.length, 2, "委派发生 2 次（1 失败 + 1 重试）");
  });

  test("executeWorkflow retry 耗尽→abort：retry(2) 三次失败 → aborted + ERR_WORKFLOW_ABORTED", async () => {
    const decl = parseWorkflow(RETRY_FIXTURE, "retry-demo");
    const { delegate, calls } = makeDelegate([{ ok: false }]);
    const r = await executeWorkflow(decl, { delegate });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, "aborted");
    assert.equal(r.error?.code, WORKFLOW_ERROR_CODES.ABORTED);
    assert.equal(r.steps[0]!.status, "fail");
    assert.equal(r.steps[0]!.retryCount, 2, "重试 2 次后耗尽（共 3 次尝试）");
    assert.equal(calls.length, 3, "retry(2) = 1 原始 + 2 重试 = 3 次委派");
  });

  test("executeWorkflow fail 无 retry（fail → abort）→ aborted（首次失败即停）", async () => {
    const decl = parseWorkflow(LINEAR_FIXTURE, "demo");
    const { delegate, calls } = makeDelegate([{ ok: false }]);
    const r = await executeWorkflow(decl, { delegate });
    assert.equal(r.stopReason, "aborted");
    assert.equal(r.steps[0]!.status, "fail");
    assert.equal(r.steps[0]!.retryCount, 0);
    assert.equal(calls.length, 1);
  });

  test("executeWorkflow judge 决定 pass/fail：委派 ok + file 判据不通过 → fail 分支（retry/abort）", async () => {
    const decl = parseWorkflow(JUDGE_FIXTURE, "judged");
    const dir = mkFixtureDir({}); // 无 artifacts/out.txt → 判据不通过
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir });
    assert.equal(r.stopReason, "aborted", "judge 不通过 → fail 分支（fail → abort）");
    assert.equal(r.steps[0]!.status, "fail");
    assert.ok(r.steps[0]!.judge !== undefined);
    assert.equal(r.steps[0]!.judge!.passed, false);
    assert.equal(calls.length, 1, "judge 不通过不重试（fail → abort）");
  });

  test("executeWorkflow judge 决定 pass/fail：委派 ok + file 判据通过 → pass 推进", async () => {
    const decl = parseWorkflow(JUDGE_FIXTURE, "judged");
    const dir = mkFixtureDir({ "artifacts/out.txt": "done" });
    const { delegate } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir });
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.passed, true);
  });

  test("executeWorkflow judge 判据（judge 类型）经注入 evaluate：pass 推进 / 不 pass → retry→pass", async () => {
    const decl = parseWorkflow(
      `---
name: judged2
description: judged by llm
---

## step: a
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → retry(1) → abort
`,
      "judged2",
    );
    // evaluate 注入：第一次不 pass，第二次 pass → 重试后通过
    let evalCount = 0;
    const evaluate = async (): Promise<JudgeResult> => {
      evalCount++;
      return evalCount === 1
        ? { passed: false, detail: "第一次未达标" }
        : { passed: true, detail: "第二次达标" };
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, {
      delegate,
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability, // judge=verifier 断言需 mock 声明（真实目录无 verifier）
    });
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.retryCount, 1, "judge 不 pass 触发重试");
    assert.equal(calls.length, 2, "重试同一步再次委派");
    assert.equal(r.steps[0]!.judge!.kind, "judge");
  });

  test("executeWorkflow judge 判据异常 → fatal 穿透（JUDGE_FAILED 包码）", async () => {
    const decl = parseWorkflow(
      `---
name: judgeboom
description: judge throws
---

## step: a
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      "judgeboom",
    );
    const { delegate } = makeDelegate([{ ok: true }]);
    // judge-engine 抛裸 Error（如 grep 文件不可读/judge 裁决契约破坏）→ executor 包 JUDGE_FAILED 再抛
    // （此前无码 → CLI catch 落兜底 ERR_WORKFLOW，错误码空置）
    const evaluate = async (): Promise<JudgeResult> => {
      throw new Error("判据执行异常（grep 读文件失败 no-such-file）: ENOENT");
    };
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, evaluate: evaluate as unknown as typeof evaluateJudge, loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.JUDGE_FAILED);
        assert.ok((e as Error).message.includes("步骤 a"), "消息带步骤上下文");
        return true;
      },
    );
  });

  test("executeWorkflow 整体超时：委派耗时跨过 deadline → stopReason timeout + ERR_WORKFLOW_TIMEOUT", async () => {
    const decl = parseWorkflow(RETRY_FIXTURE, "retry-demo");
    const { delegate } = makeDelegate([{ ok: true }]);
    // 委派耗时 30ms > timeoutMs=1 → 委派完成后复查超时触发
    const slowDelegate: DelegateFn = async (capability, task, o) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return delegate(capability, task, o);
    };
    const r = await executeWorkflow(decl, { delegate: slowDelegate, timeoutMs: 1 });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, "timeout");
    assert.equal(r.error?.code, WORKFLOW_ERROR_CODES.TIMEOUT);
  });

  test("executeWorkflow 环检测：next 引用形成环 → stopReason failed + INVALID_DECLARATION", async () => {
    const decl = parseWorkflow(
      `---
name: loop
description: loop
---

## step: a
- capability: coder
- task: t
- pass → next(a) / fail → abort
`,
      "loop",
    );
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, "failed");
    assert.equal(r.error?.code, WORKFLOW_ERROR_CODES.INVALID_DECLARATION);
    assert.ok((r.error?.message ?? "").includes("环"));
    assert.equal(calls.length, 1, "第二次进入同一步时立即报环（不再委派）");
  });

  test("executeWorkflow startStep：起始步骤之前标 skipped，只执行其后", async () => {
    const decl = parseWorkflow(LINEAR_FIXTURE, "demo");
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, startStep: "b" });
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.status]), [["a", "skipped"], ["b", "pass"]]);
    assert.deepEqual(calls.map((c) => c.task), ["步骤 b 任务"]);
  });

  // plan 49：单步门禁（--step）——startStep + singleStep 只执行该步，跑完即停不连锁

  test("executeWorkflow 单步门禁：startStep=b + singleStep → 只委派 b（c/d 未调），a skipped，completed", async () => {
    const decl = parseWorkflow(QUAD_FIXTURE, "quad");
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, startStep: "b", singleStep: true, loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.status]), [["a", "skipped"], ["b", "pass"]], "b 之前 skipped，只执行 b");
    assert.equal(calls.length, 1, "仅一次委派");
    assert.deepEqual(calls.map((c) => c.task), ["步骤 b 任务"], "只委派 b——c/d 未调（单步门禁不沿 next 链连锁）");
  });

  test("executeWorkflow 单步门禁：无 startStep 从第一步单步（pass=next 也返回 completed，不连锁）", async () => {
    const decl = parseWorkflow(QUAD_FIXTURE, "quad");
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, singleStep: true, loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed", "单步模式 step.pass=next 也返回 completed（跑完即停）");
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.status]), [["a", "pass"]]);
    assert.equal(calls.length, 1, "只委派 a——b/c/d 未调");
    assert.deepEqual(calls.map((c) => c.task), ["步骤 a 任务"]);
  });

  test("executeWorkflow 单步门禁：判据不绿 → fail/abort（单步同样不前进）", async () => {
    const decl = parseWorkflow(JUDGE_FIXTURE, "judged"); // a 有 file 判据
    const dir = mkFixtureDir({}); // 无 artifacts/out.txt → 判据不通过
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, singleStep: true });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, "aborted");
    assert.equal(r.error?.code, WORKFLOW_ERROR_CODES.ABORTED);
    assert.equal(r.steps[0]!.status, "fail");
    assert.equal(r.steps[0]!.judge!.passed, false);
    assert.equal(calls.length, 1, "判据不绿不重试（fail → abort），不前进");
  });

  test("executeWorkflow 单步门禁：缺省（无 singleStep）连锁跑到 done（向后兼容——存量回归）", async () => {
    const decl = parseWorkflow(QUAD_FIXTURE, "quad");
    const { delegate, calls } = makeDelegate([{ ok: true }, { ok: true }, { ok: true }, { ok: true }]);
    const r = await executeWorkflow(decl, { delegate, loadCapability: mockLoadCapability });
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.status]), [["a", "pass"], ["b", "pass"], ["c", "pass"], ["d", "pass"]]);
    assert.equal(calls.length, 4, "无 singleStep 沿 next 链连锁委派全部步骤");
  });

  test("executeWorkflow startStep 不存在 → throw UNKNOWN_STEP", async () => {
    const decl = parseWorkflow(LINEAR_FIXTURE, "demo");
    const { delegate } = makeDelegate([{ ok: true }]);
    await assert.rejects(() => executeWorkflow(decl, { delegate, startStep: "ghost" }), /起始步骤不存在/);
  });

  // ---------------------------------------------------------------------------
  // 3.5 plan 45：任务上下文注入（--instance/inputs）+ 能力前提断言（CAPABILITY_PREREQ）
  // ---------------------------------------------------------------------------

  /** 单步骤无 judge 声明（plan 45 注入测试用） */
  const SINGLE_FIXTURE = `---
name: single
description: single step
---

# workflow: single

## step: a

- capability: coder
- task: 单步任务
- pass → done / fail → abort
`;

  test("buildTaskContext：无 instance/inputs → 原样返回（回归）", () => {
    assert.equal(buildTaskContext("任务", { cwd: "." }), "任务");
  });

  test("buildTaskContext：instance + inputs 文件内容注入为上下文块（路径 + 内容，task 前缀保留）", () => {
    const dir = mkFixtureDir({ "instance.md": "## 实例\n- plan: 45", "docs/a.md": "A 内容" });
    const ctx = buildTaskContext("任务", { instance: "instance.md", inputs: ["docs/a.md"], cwd: dir });
    assert.ok(ctx.startsWith("任务\n\n---\n\n"), "task 前缀保留");
    assert.ok(ctx.includes("【任务实例上下文（--instance）】"), "实例块标记");
    assert.ok(ctx.includes("实例文件路径: instance.md"), "实例路径可见");
    assert.ok(ctx.includes("## 实例"), "实例内容注入");
    assert.ok(ctx.includes("【步骤业务文件（inputs）】"), "inputs 块标记");
    assert.ok(ctx.includes("路径: docs/a.md"), "inputs 路径可见");
    assert.ok(ctx.includes("A 内容"), "inputs 内容注入");
  });

  test("buildTaskContext：instance/inputs 文件缺失 → throw ERR_WORKFLOW_INPUTS_MISSING", () => {
    const dir = mkFixtureDir({});
    assert.throws(() => buildTaskContext("任务", { instance: "missing.md", cwd: dir }), (e: unknown) => {
      assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INPUTS_MISSING);
      return true;
    });
    assert.throws(() => buildTaskContext("任务", { inputs: ["nope/a.md"], cwd: dir }), (e: unknown) => {
      assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INPUTS_MISSING);
      return true;
    });
  });

  test("executeWorkflow --instance：delegate 收到的 task 含实例文件上下文块（所有步骤共享）", async () => {
    const decl = parseWorkflow(SINGLE_FIXTURE, "single");
    const dir = mkFixtureDir({ "instance.md": "关键决策: 三决策拍板" });
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, instance: "instance.md", loadCapability: mockLoadCapability });
    assert.equal(r.stopReason, "completed");
    const task = calls[0]!.task;
    assert.ok(task.startsWith("单步任务"), "task 前缀保留");
    assert.ok(task.includes("【任务实例上下文（--instance）】"), "task 含实例块标记");
    assert.ok(task.includes("关键决策: 三决策拍板"), "task 含实例内容");
  });

  test("executeWorkflow inputs：delegate 收到的 task 含业务文件内容/路径上下文块", async () => {
    const decl = parseWorkflow(
      `---
name: inputs-run
description: inputs run
---

## step: a
- capability: coder
- task: 读业务文件任务
- inputs: [docs/spec.md, docs/design.md]
- pass → done / fail → abort
`,
      "inputs-run",
    );
    const dir = mkFixtureDir({ "docs/spec.md": "spec 结论", "docs/design.md": "design 终态" });
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, loadCapability: mockLoadCapability });
    assert.equal(r.stopReason, "completed");
    const task = calls[0]!.task;
    assert.ok(task.includes("【步骤业务文件（inputs）】路径: docs/spec.md"), "spec 块路径");
    assert.ok(task.includes("spec 结论"), "spec 内容注入");
    assert.ok(task.includes("路径: docs/design.md"), "design 块路径");
    assert.ok(task.includes("design 终态"), "design 内容注入");
  });

  test("executeWorkflow inputs 缺失 → throw ERR_WORKFLOW_INPUTS_MISSING（不进委派）", async () => {
    const decl = parseWorkflow(
      `---
name: inputs-missing
description: inputs missing
---

## step: a
- capability: coder
- task: t
- inputs: [docs/ghost.md]
- pass → done / fail → abort
`,
      "inputs-missing",
    );
    const dir = mkFixtureDir({});
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, cwd: dir, loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INPUTS_MISSING);
        return true;
      },
    );
    assert.equal(calls.length, 0, "inputs 缺失 fail-loud，不进委派");
  });

  test("executeWorkflow --instance 缺失 → throw ERR_WORKFLOW_INPUTS_MISSING（不进委派）", async () => {
    const decl = parseWorkflow(SINGLE_FIXTURE, "single");
    const dir = mkFixtureDir({});
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, cwd: dir, instance: "ghost-instance.md", loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INPUTS_MISSING);
        return true;
      },
    );
    assert.equal(calls.length, 0, "实例文件缺失 fail-loud，不进委派");
  });

  test("executeWorkflow capability 声明不存在 → throw ERR_WORKFLOW_CAPABILITY_PREREQ（不进委派）", async () => {
    const decl = parseWorkflow(SINGLE_FIXTURE, "single");
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, loadCapability: () => undefined }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ);
        assert.ok((e as Error).message.includes("coder"), "消息含 capability 名");
        return true;
      },
    );
    assert.equal(calls.length, 0, "断言失败不进委派");
  });

  test("executeWorkflow judge 判据 capability 缺 outputContract → throw ERR_WORKFLOW_CAPABILITY_PREREQ（不进委派）", async () => {
    const decl = parseWorkflow(
      `---
name: judge-contract
description: judge contract missing
---

## step: a
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      "judge-contract",
    );
    // coder 存在；verifier 存在但缺 outputContract → 断言失败（裁决 JSON 契约缺失）
    const loadCapability = (name: string): CapabilityDeclaration | undefined =>
      name === "coder" ? mockDecl("coder") : { ...mockDecl(name), outputContract: undefined };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, loadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ);
        assert.ok((e as Error).message.includes("outputContract"), "消息指明契约缺失");
        return true;
      },
    );
    assert.equal(calls.length, 0, "断言失败不进委派");
  });

  test("executeWorkflow 非 judge 判据（file/grep/cmd）不要求 outputContract → 正常委派（不抛 CAPABILITY_PREREQ）", async () => {
    // mockLoadCapability 恒给 outputContract，未覆盖的正向路径：主委派 capability 存在但无 outputContract，
    // 判据为 file/grep/cmd（非 judge）→ 断言只要求 capability 声明存在，不要求裁决契约 → 正常委派
    const loadCapability = (name: string): CapabilityDeclaration | undefined => ({ ...mockDecl(name), outputContract: undefined });
    const cases: Array<{ judgeLine: string; files: Record<string, string> }> = [
      { judgeLine: "file: artifacts/out.txt", files: { "artifacts/out.txt": "done" } },
      { judgeLine: 'grep: "核心" doc.md', files: { "doc.md": "核心结论" } },
      { judgeLine: 'cmd: node -e "process.exit(0)"', files: {} },
    ];
    for (const c of cases) {
      const decl = parseWorkflow(
        `---
name: no-contract
description: no outputContract
---

## step: a
- capability: coder
- task: t
- judge: ${c.judgeLine}
- pass → done / fail → abort
`,
        "no-contract",
      );
      const dir = mkFixtureDir(c.files);
      const { delegate, calls } = makeDelegate([{ ok: true }]);
      const r = await executeWorkflow(decl, { delegate, cwd: dir, loadCapability });
      assert.equal(r.stopReason, "completed", `判据 ${c.judgeLine} 正常委派（不抛 CAPABILITY_PREREQ）`);
      assert.equal(r.steps[0]!.status, "pass");
      assert.equal(calls.length, 1, "正常委派一次");
    }
  });

  test("executeWorkflow judge 判据 capability 声明不存在 → throw ERR_WORKFLOW_CAPABILITY_PREREQ", async () => {
    const decl = parseWorkflow(
      `---
name: judge-ghost
description: judge capability ghost
---

## step: a
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      "judge-ghost",
    );
    const loadCapability = (name: string): CapabilityDeclaration | undefined =>
      name === "coder" ? mockDecl("coder") : undefined; // verifier 不存在
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, loadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ);
        return true;
      },
    );
    assert.equal(calls.length, 0, "断言失败不进委派");
  });

  test("executeWorkflow 不传 instance/inputs → task 原样（回归）", async () => {
    const decl = parseWorkflow(SINGLE_FIXTURE, "single");
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, loadCapability: mockLoadCapability });
    assert.equal(r.stopReason, "completed");
    assert.equal(calls[0]!.task, "单步任务", "无 instance/inputs 时 task 不追加上下文块（行为与旧版一致）");
  });

  // ---------------------------------------------------------------------------
  // 3.55 plan 50：声明变量 {instance_file}（替换 + 未绑定 fail-loud + task/判据替换全链路）
  // ---------------------------------------------------------------------------

  /** {instance_file} 判据声明（a 有 file 判据引用实例文件路径） */
  const INSTANCE_JUDGE_FIXTURE = `---
name: instance-judged
description: instance file judge
---

# workflow: instance-judged

## step: a

- capability: coder
- task: 任务实例文件判据
- judge: file: {instance_file}
- pass → done / fail → abort
`;

  test("resolveInstanceFile：{instance_file} → instance 路径替换 / 无变量原样返回（零回归）", () => {
    assert.equal(resolveInstanceFile("file: {instance_file}", "instance_workflow/develop/x.md"), "file: instance_workflow/develop/x.md", "单次替换");
    assert.equal(resolveInstanceFile("file: {instance_file} 与 {instance_file}", "a/b.md"), "file: a/b.md 与 a/b.md", "多处替换");
    assert.equal(resolveInstanceFile("普通文本", undefined), "普通文本", "无变量不检查绑定（原样返回）");
    assert.equal(resolveInstanceFile("普通文本", "i.md"), "普通文本", "无变量不替换");
  });

  test("resolveInstanceFile：instance 未定义 + 引用变量 → throw ERR_WORKFLOW_INVALID_DECLARATION（消息含 {instance_file} + --instance）", () => {
    assert.throws(() => resolveInstanceFile("file: {instance_file}", undefined), (e: unknown) => {
      assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INVALID_DECLARATION);
      assert.ok((e as Error).message.includes("{instance_file}"), "消息含未绑定变量名");
      assert.ok((e as Error).message.includes("--instance"), "消息指明 run 需 --instance");
      return true;
    });
  });

  test("executeWorkflow file 判据 {instance_file}：--instance 路径 → 验证该文件存在（真实 evaluateJudge 求值）", async () => {
    const decl = parseWorkflow(INSTANCE_JUDGE_FIXTURE, "instance-judged");
    const dir = mkFixtureDir({ "instance_workflow/develop/x.md": "实例内容" });
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, instance: "instance_workflow/develop/x.md", loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.passed, true, "{instance_file} 替换为实例路径后 file 判据验证该文件存在");
    assert.ok((r.steps[0]!.judge!.detail ?? "").includes("instance_workflow/develop/x.md"), `判据 detail 展示替换后路径: ${r.steps[0]!.judge!.detail}`);
    assert.equal(calls.length, 1, "正常委派一次");
  });

  test("executeWorkflow grep 判据 {instance_file}：path 替换 + pattern 不替换（最小面——resolveJudgeVariables 只改 grep path）", async () => {
    // 💭-4 补测：resolveJudgeVariables 覆盖 file/grep/cmd 三判据，此前只有 file 判据有替换用例——
    // grep path 含 {instance_file} → 替换；grep pattern 含 {instance_file} → 不替换（plan 50 最小面）
    const decl = parseWorkflow(
      `---
name: grep-var
description: grep var
---

## step: a
- capability: coder
- task: t
- judge: grep: "{instance_file}" {instance_file}
- pass → done / fail → abort
`,
      "grep-var",
    );
    let captured: { kind: string; path?: string; pattern?: string } | undefined;
    const evaluate = async (judge: unknown): Promise<JudgeResult> => {
      captured = judge as typeof captured;
      return { passed: true, detail: "达标" };
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const dir = mkFixtureDir({ "instance_workflow/develop/x.md": "内容" }); // --instance 文件必须存在（buildTaskContext 读）
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: dir,
      instance: "instance_workflow/develop/x.md",
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.stopReason, "completed");
    assert.equal(captured?.kind, "grep");
    assert.equal(captured?.path, "instance_workflow/develop/x.md", "grep path 替换 {instance_file}（判据求值前）");
    assert.equal(captured?.pattern, "{instance_file}", "grep pattern 不替换（最小面——pattern 是匹配文本非路径）");
    assert.equal(calls.length, 1, "正常委派一次");
  });

  test("executeWorkflow cmd 判据 {instance_file}：command 替换（--instance → 实例路径进命令）", async () => {
    const decl = parseWorkflow(
      `---
name: cmd-var
description: cmd var
---

## step: a
- capability: coder
- task: t
- judge: cmd: node -e "console.log('{instance_file}')"
- pass → done / fail → abort
`,
      "cmd-var",
    );
    let captured: { kind: string; command?: string } | undefined;
    const evaluate = async (judge: unknown): Promise<JudgeResult> => {
      captured = judge as typeof captured;
      return { passed: true, detail: "达标" };
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const dir = mkFixtureDir({ "instance.md": "内容" });
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: dir,
      instance: "instance.md",
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.stopReason, "completed");
    assert.equal(captured?.kind, "cmd");
    assert.equal(captured?.command, `node -e "console.log('instance.md')"`, "cmd command 替换 {instance_file}（判据求值前）");
    assert.equal(calls.length, 1, "正常委派一次");
  });

  test("executeWorkflow 无 --instance 但声明引用 {instance_file} → throw ERR_WORKFLOW_INVALID_DECLARATION（fail-loud，不进委派）", async () => {
    const decl = parseWorkflow(INSTANCE_JUDGE_FIXTURE, "instance-judged");
    const dir = mkFixtureDir({});
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, cwd: dir, loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INVALID_DECLARATION);
        assert.ok((e as Error).message.includes("未绑定"), "消息指明变量未绑定");
        return true;
      },
    );
    assert.equal(calls.length, 0, "未绑定 fail-loud，不进委派（执行前全声明检查）");
  });

  test("executeWorkflow 连锁模式：无 --instance 但变量只在后面步骤引用 → 执行前全声明检查拦截（早报错不跑一半才报）", async () => {
    // 💭-5 补测：存量用例（INSTANCE_JUDGE_FIXTURE 单步）只证明"首个步骤引用即拦截"；核心主张 =
    // 全声明早报错——前面步骤不引用变量也会在委派前拦截，错误消息指向实际引用步骤（后续步骤 b）
    const decl = parseWorkflow(
      `---
name: late-var
description: var in later step
---

## step: a
- capability: coder
- task: 第一步无变量
- pass → next(b) / fail → abort

## step: b
- capability: coder
- task: 第二步引用 {instance_file}
- pass → done / fail → abort
`,
      "late-var",
    );
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INVALID_DECLARATION);
        assert.ok((e as Error).message.includes("步骤 b"), "错误消息指向后续步骤 b（全声明早报错的核心主张）");
        return true;
      },
    );
    assert.equal(calls.length, 0, "a 未执行——全声明检查在第一步委派前拦截（不跑一半才报）");
  });

  test("executeWorkflow task 含 {instance_file}：--instance 时 task 中变量替换为实例路径（delegate 收到的 task）", async () => {
    const decl = parseWorkflow(
      `---
name: task-var
description: task var
---

# workflow: task-var

## step: a

- capability: coder
- task: 读实例文件 {instance_file}
- pass → done / fail → abort
`,
      "task-var",
    );
    const dir = mkFixtureDir({ "instance.md": "实例内容" });
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, instance: "instance.md", loadCapability: mockLoadCapability });
    assert.equal(r.stopReason, "completed");
    const task = calls[0]!.task;
    assert.ok(task.startsWith("读实例文件 instance.md"), `task 中 {instance_file} 替换为实例路径: ${task}`);
  });

  test("executeWorkflow file 判据 {instance_file}：--instance 传绝对路径 → judge-engine 直接用（isAbsolute 判定，executor 不再转相对）", async () => {
    const decl = parseWorkflow(INSTANCE_JUDGE_FIXTURE, "instance-judged");
    const dir = mkFixtureDir({ "instance.md": "实例内容" });
    const absInstance = join(dir, "instance.md"); // 绝对路径——plan 51：judge-engine isAbsolute 判定直接用（不 join 不转换）
    let capturedPath: string | undefined;
    const evaluate = async (judge: unknown): Promise<JudgeResult> => {
      // 断言 executor 原样传绝对路径（toJudgePath 已删除——不再做绝对→相对转换），再真实求值
      capturedPath = (judge as { path?: string }).path;
      return evaluateJudge(judge as { kind: "file"; path: string }, dir);
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: dir,
      instance: absInstance,
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.passed, true, "绝对路径 --instance 替换后 file 判据正确求值（judge-engine 直接用）");
    assert.equal(capturedPath, absInstance, "executor 原样传绝对路径（不做绝对→相对转换——toJudgePath 删除验证）");
    assert.equal(calls.length, 1, "正常委派一次");
  });

  test("executeWorkflow file 判据 {instance_file}：--instance 传跨目录（同盘）绝对路径 → 正常判定（plan 51 isAbsolute 直接用；真跨盘由 win32 门控单元用例覆盖）", async () => {
    // plan 51 跨盘假阴性修复的集成回归：--instance 传独立临时目录的绝对路径（win32 跨盘/跨目录时 path.relative
    // 无法相对化——旧 toJudgePath 变通失效假阴性）；judge-engine isAbsolute 判定：绝对路径直接用（不 join）→ statSync 直接命中。
    // 🟡-2 名实相符：instanceDir/workDir 均来自 mkFixtureDir（tmpdir 同盘）——同盘场景旧 toJudgePath 相对化正常
    //（旧代码也能过本用例），不复现原始跨盘失败；真跨盘（不同盘符字面量）由下方「judge file：win32 跨盘」门控单元用例覆盖
    const decl = parseWorkflow(INSTANCE_JUDGE_FIXTURE, "instance-judged");
    const instanceDir = mkFixtureDir({ "instance.md": "实例内容" }); // 实例文件在独立临时目录（绝对路径，同盘）
    const workDir = mkFixtureDir({}); // 执行 cwd 为另一临时目录（同盘）
    const absInstance = join(instanceDir, "instance.md");
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: workDir, instance: absInstance, loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.passed, true, "跨盘绝对路径 --instance + {instance_file} file 判据正常判定（假阴性消失）");
    assert.equal(calls.length, 1, "正常委派一次");
  });

  test("judge file：win32 跨盘绝对路径判据（C:\\ 判据 + D:\\ cwd 字面量）→ isAbsolute 分支直接用不 join（🟡-2 跨盘假阴性回归防护）", async () => {
    // 🟡-2（plan 51 对抗式审查）：上方「跨目录（同盘）」集成用例的 instanceDir/workDir 均来自 mkFixtureDir
    // （tmpdir 同盘）——同盘场景旧 toJudgePath 相对化正常（旧代码也能过），不复现原始"跨盘假阴性"，对决策 2
    // （删除 toJudgePath）不设防。本用例直接喂不同盘符字面量，固化为 win32 门控单元测试（非 win32 无盘符
    // 概念，跳过——isAbsolute/join 的跨盘语义仅 win32 存在）。
    if (process.platform !== "win32") return; // win32 门控：非 win32 跳过
    // ① 跨盘绝对路径指向不存在文件 → not-pass（非异常）——isAbsolute 分支直接用不 join：
    //    若 isAbsolute 判定退化（总是 join），win32 join("D:\\cwd", "C:\\nope\\ghost.md") 拼成含盘符冒号的
    //    垃圾路径（win32 路径段禁冒号，必不存在），not-pass 语义不可保
    const r = await evaluateJudge({ kind: "file", path: "C:\\nope\\ghost.md" }, "D:\\cwd");
    assert.equal(r.passed, false, "跨盘绝对路径（不存在文件）→ not-pass（非异常，isAbsolute 分支直接用）");
    assert.ok(r.detail.includes("文件不存在"), `detail 指原判据路径（未被 join 垃圾路径掩盖）: ${r.detail}`);
    // ② 真实存在的绝对路径 + 不同盘 cwd → 直接命中——绝对路径判定与 cwd 盘符无关（isAbsolute 分支语义）；
    //    若 isAbsolute 退化（总是 join），win32 join 垃圾路径必不存在 → 假阴性，本断言失败（真区分度）
    const dir = mkFixtureDir({ "out.txt": "hello" }); // 真实存在的绝对路径（mkdtemp）
    const absPath = join(dir, "out.txt");
    assert.deepEqual(
      await evaluateJudge({ kind: "file", path: absPath }, "D:\\cwd"),
      { passed: true, detail: `文件存在: ${absPath}` },
      "绝对路径判据直接用，不同盘 cwd 不干扰判定（isAbsolute 分支）",
    );
  });

  test("executeWorkflow grep 判据 {instance_file}：--instance 传绝对路径 → grep path 直接用命中（真实求值）", async () => {
    const decl = parseWorkflow(
      `---
name: grep-abs-instance
description: grep abs instance
---

## step: a
- capability: coder
- task: t
- judge: grep: "实例内容" {instance_file}
- pass → done / fail → abort
`,
      "grep-abs-instance",
    );
    const instanceDir = mkFixtureDir({ "instance.md": "实例内容" });
    const workDir = mkFixtureDir({});
    const absInstance = join(instanceDir, "instance.md"); // 跨目录绝对路径
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: workDir, instance: absInstance, loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.passed, true, "grep path 绝对路径直接用命中（pattern 替换 + path 绝对判定）");
    assert.equal(calls.length, 1, "正常委派一次");
  });

  test("executeWorkflow 单步门禁 + 变量只在前面步骤（未执行）引用 + 无 --instance → 不报错（只查目标步）", async () => {
    // 🟡-1 修复验证：单步模式只检查将执行的那一步（从 startIdx 起）——前面步骤引用 {instance_file}
    // 不影响本次运行（develop.md 仅 orient 引用 {instance_file}，--step design 不带 --instance 不应报 orient 错误）
    const decl = parseWorkflow(
      `---
name: step-var-ahead
description: var in earlier step
---

## step: a
- capability: coder
- task: 前面步骤引用 {instance_file}
- pass → next(b) / fail → abort

## step: b
- capability: coder
- task: 目标步骤无变量
- pass → done / fail → abort
`,
      "step-var-ahead",
    );
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, startStep: "b", singleStep: true, loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.status]), [["a", "skipped"], ["b", "pass"]], "a skipped，b 正常执行（前面步骤变量不拦截单步）");
    assert.equal(calls.length, 1, "仅委派目标步 b");
    assert.deepEqual(calls.map((c) => c.task), ["目标步骤无变量"]);
  });

  test("executeWorkflow 单步门禁 + 目标步自身引用 {instance_file} + 无 --instance → throw INVALID_DECLARATION（消息指向目标步）", async () => {
    const decl = parseWorkflow(
      `---
name: step-var-self
description: var in target step
---

## step: a
- capability: coder
- task: 前面步骤无变量
- pass → next(b) / fail → abort

## step: b
- capability: coder
- task: 目标步引用 {instance_file}
- pass → done / fail → abort
`,
      "step-var-self",
    );
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, startStep: "b", singleStep: true, loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INVALID_DECLARATION);
        assert.ok((e as Error).message.includes("步骤 b"), "错误消息指向目标步 b（单步只查执行步）");
        return true;
      },
    );
    assert.equal(calls.length, 0, "目标步未绑定 fail-loud，不进委派");
  });

  // ---------------------------------------------------------------------------
  // 3.6 plan 48：step type 分流（self 纯门禁 / delegate 委派 / 缺省 delegate 回归）
  // ---------------------------------------------------------------------------

  test("executeWorkflow self 纯门禁：judge pass → completed，零委派（calls.length===0 + 无 delegation 字段）", async () => {
    const decl = parseWorkflow(
      `---
name: self-gate
description: self gate
---

## step: gate
- type: self
- task: 主 agent 干完跑验证
- judge: file: artifacts/gate-passed.txt
- pass → done / fail → abort
`,
      "self-gate",
    );
    const dir = mkFixtureDir({ "artifacts/gate-passed.txt": "done" });
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, loadCapability: mockLoadCapability });
    assert.equal(r.ok, true);
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.delegation, undefined, "self 步骤无委派字段");
    assert.equal(r.steps[0]!.judge!.passed, true, "judge 判据通过");
    assert.equal(calls.length, 0, "self 步骤不委派");
  });

  test("executeWorkflow self 纯门禁：judge fail → abort（判据不绿不前进）+ 零委派", async () => {
    const decl = parseWorkflow(
      `---
name: self-gate-fail
description: self gate fail
---

## step: gate
- type: self
- task: t
- judge: file: artifacts/gate-passed.txt
- pass → done / fail → abort
`,
      "self-gate-fail",
    );
    const dir = mkFixtureDir({}); // 判据文件缺失 → 不通过
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, { delegate, cwd: dir, loadCapability: mockLoadCapability });
    assert.equal(r.ok, false);
    assert.equal(r.stopReason, "aborted");
    assert.equal(r.error?.code, WORKFLOW_ERROR_CODES.ABORTED);
    assert.equal(r.steps[0]!.status, "fail");
    assert.equal(r.steps[0]!.judge!.passed, false);
    assert.equal(r.steps[0]!.delegation, undefined, "self 步骤无委派字段");
    assert.equal(calls.length, 0, "self 步骤不委派");
  });

  test("executeWorkflow self 纯门禁：judge fail → retry → pass（判据重试，仍零委派）", async () => {
    const decl = parseWorkflow(
      `---
name: self-retry
description: self retry
---

## step: gate
- type: self
- task: t
- judge: file: out.txt
- pass → done / fail → retry(2) → abort
`,
      "self-retry",
    );
    const dir = mkFixtureDir({});
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    // evaluate 注入：第一次不 pass，第二次 pass → 重试后通过
    let evalCount = 0;
    const evaluate = async (): Promise<JudgeResult> => {
      evalCount++;
      return evalCount === 1 ? { passed: false, detail: "文件未出现" } : { passed: true, detail: "文件已出现" };
    };
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: dir,
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.retryCount, 1, "判据重试 1 次");
    assert.equal(calls.length, 0, "self 重试也不委派");
  });

  test("executeWorkflow self 纯门禁：judge judge 类型（LLM 判据）经注入 evaluate 同样支持（无主委派）", async () => {
    const decl = parseWorkflow(
      `---
name: self-llm
description: self llm judge
---

## step: gate
- type: self
- task: 主 agent 阶段产物
- judge: judge: verifier
- pass → done / fail → abort
`,
      "self-llm",
    );
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const evaluate = async (): Promise<JudgeResult> => ({ passed: true, detail: "达标" });
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: mkFixtureDir({}),
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.kind, "judge");
    assert.equal(calls.length, 0, "self 步骤零主委派（judge 判据经注入 evaluate 求值）");
  });

  test("executeWorkflow self 纯门禁：judge 判据 capability 声明不存在（judge: judge: ghost）→ throw CAPABILITY_PREREQ（不进判据求值）", async () => {
    // plan 48 🟡-1 修复：self 分支跑 judge 前同样断言 judge 判据能力前提——mock loadCapability 返回 undefined
    // → CAPABILITY_PREREQ fail-loud（此前跳过断言 → 不存在的验证 capability 被当业务失败反复 retry）
    const decl = parseWorkflow(
      `---
name: self-judge-ghost
description: self judge capability ghost
---

## step: gate
- type: self
- task: t
- judge: judge: ghost
- pass → done / fail → abort
`,
      "self-judge-ghost",
    );
    let evalCount = 0;
    const evaluate = async (): Promise<JudgeResult> => {
      evalCount++;
      return { passed: true, detail: "不应被调用" };
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () =>
        executeWorkflow(decl, {
          delegate,
          cwd: mkFixtureDir({}),
          evaluate: evaluate as unknown as typeof evaluateJudge,
          loadCapability: () => undefined, // ghost 声明不存在
        }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.CAPABILITY_PREREQ);
        assert.ok((e as Error).message.includes("ghost"), "消息含 judge 判据 capability 名");
        return true;
      },
    );
    assert.equal(evalCount, 0, "断言失败不进 judge 求值");
    assert.equal(calls.length, 0, "self 步骤零主委派");
  });

  test("executeWorkflow self 纯门禁：judge 判据 capability 存在 + outputContract → 正常求值（不抛 CAPABILITY_PREREQ）", async () => {
    // plan 48 🟡-1 修复：判据 capability 存在 + outputContract 非空 → 断言通过，进 judge 求值正常推进
    const decl = parseWorkflow(
      `---
name: self-judge-ok
description: self judge capability ok
---

## step: gate
- type: self
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      "self-judge-ok",
    );
    let evalCount = 0;
    const evaluate = async (): Promise<JudgeResult> => {
      evalCount++;
      return { passed: true, detail: "达标" };
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: mkFixtureDir({}),
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability, // verifier 存在 + outputContract 非空
    });
    assert.equal(r.stopReason, "completed");
    assert.equal(r.steps[0]!.status, "pass");
    assert.equal(r.steps[0]!.judge!.kind, "judge");
    assert.equal(evalCount, 1, "判据正常求值一次（断言通过不进 CAPABILITY_PREREQ）");
    assert.equal(calls.length, 0, "self 步骤零主委派");
  });

  test("executeWorkflow self 步骤 inputs 缺失 → throw ERR_WORKFLOW_INPUTS_MISSING（声明即契约，不进判据）", async () => {
    const decl = parseWorkflow(
      `---
name: self-inputs
description: self inputs
---

## step: gate
- type: self
- task: t
- inputs: [docs/ghost.md]
- judge: file: out.txt
- pass → done / fail → abort
`,
      "self-inputs",
    );
    const dir = mkFixtureDir({});
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    await assert.rejects(
      () => executeWorkflow(decl, { delegate, cwd: dir, loadCapability: mockLoadCapability }),
      (e: unknown) => {
        assert.equal((e as { code?: string }).code, WORKFLOW_ERROR_CODES.INPUTS_MISSING);
        return true;
      },
    );
    assert.equal(calls.length, 0, "inputs 缺失 fail-loud，不跑判据");
  });

  test("executeWorkflow 缺省 type（无 type 字段）→ 按 delegate 委派（向后兼容回归）", async () => {
    const decl = parseWorkflow(LINEAR_FIXTURE, "demo"); // 存量声明无 type 字段
    const { delegate, calls } = makeDelegate([{ ok: true }, { ok: true }]);
    const r = await executeWorkflow(decl, { delegate, loadCapability: mockLoadCapability });
    assert.equal(r.stopReason, "completed");
    assert.equal(calls.length, 2, "无 type 字段 = delegate，委派发生");
    assert.deepEqual(calls.map((c) => c.capability), ["coder", "coder"]);
  });

  test("executeWorkflow：step 级 judgeTimeoutMs 透传到 evaluate（self 与 delegate 两分支都生效）", async () => {
    const decl = parseWorkflow(
      `---
name: timeout-run
description: judge timeout run
---

## step: gate
- type: self
- task: t
- judge: cmd: npm test
- judge-timeout-ms: 300000
- pass → next(work) / fail → abort

## step: work
- capability: coder
- task: t2
- judge: cmd: npm run typecheck
- judge-timeout-ms: 120000
- pass → done / fail → abort
`,
      "timeout-run",
    );
    const captured: Array<number | undefined> = [];
    const evaluate = async (_j: unknown, _cwd: string, opts: { judgeTimeoutMs?: number }): Promise<JudgeResult> => {
      captured.push(opts.judgeTimeoutMs);
      return { passed: true, detail: "达标" };
    };
    const { delegate, calls } = makeDelegate([{ ok: true }]);
    const r = await executeWorkflow(decl, {
      delegate,
      cwd: mkFixtureDir({}),
      evaluate: evaluate as unknown as typeof evaluateJudge,
      loadCapability: mockLoadCapability,
    });
    assert.equal(r.stopReason, "completed");
    assert.deepEqual(captured, [300000, 120000], "self 与 delegate 分支都透传各自的 step.judgeTimeoutMs 到 evaluate");
    assert.equal(calls.length, 1, "delegate 步骤委派一次（self 不委派）");
  });

  // ---------------------------------------------------------------------------
  // 4. CLI 契约
  // ---------------------------------------------------------------------------

  const makeCliOptions = (over: Record<string, unknown> = {}) => ({
    workflowDir: mkFixtureDir({ "demo.md": LINEAR_FIXTURE, "jump.md": JUMP_FIXTURE }),
    projectRoot: "D:/proj",
    log: () => {},
    loadCapability: mockLoadCapability, // plan 45：断言用 mock 声明（测试独立于真实 capability 目录）
    ...over,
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
    assert.equal(d.cli, "workflow");
    assert.ok(d.description.length > 0);
    assert.equal(d.base_dir, "D:/proj");
    assert.deepEqual(d.commands.map((c) => c.name), ["help", "run", "list"]);
    const runCmd = d.commands.find((c) => c.name === "run")!;
    const props = Object.keys(runCmd.params.properties);
    assert.ok(
      props.includes("file") && props.includes("step") && props.includes("timeout-ms") && props.includes("instance"),
      `params 含 file/step/timeout-ms/instance: ${props}`,
    );
    assert.ok(!props.some((p) => p.startsWith("--")), "params 键无 -- 前缀");
    assert.deepEqual(runCmd.params.required, ["file"]);
  });

  test("list → {status:ok,data:[{name,description,steps}]}", async () => {
    const r = await runCli(["list"], makeCliOptions());
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { status: string; data: Array<{ name: string; description: string; steps: number }> };
    assert.equal(d.status, "ok");
    assert.deepEqual(d.data.map((w) => w.name), ["demo", "jump"]);
    assert.equal(d.data[0]!.description, "demo linear workflow");
    assert.equal(d.data[0]!.steps, 2);
  });

  test("run 正常路径：加载声明 → 执行（注入 delegate）→ 结论 JSON + 落盘 {stateDir}/{run-ts}/", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "workflow-state-"));
    // 注入假 delegate（plan 44：不再 spawn agent-gateway CLI，同进程 capability 服务 delegate）
    const delegate: DelegateFn = async () => ({ ok: true, output: "fake ok", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const r = await runCli(["run", "--file", "demo"], makeCliOptions({ delegate, stateDir }));
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as {
      status: string;
      data: { ok: boolean; meta: { name: string }; steps: Array<{ stepId: string; status: string }>; stopReason: string; runDir: string };
    };
    assert.equal(d.status, "ok");
    assert.equal(d.data.ok, true);
    assert.equal(d.data.meta.name, "demo");
    assert.equal(d.data.stopReason, "completed");
    assert.deepEqual(d.data.steps.map((s) => [s.stepId, s.status]), [["a", "pass"], ["b", "pass"]]);
    // 落盘：{stateDir}/{run-ts}/result.json + declaration.md
    assert.ok(d.data.runDir.startsWith(stateDir), "runDir 在 stateDir 下");
    assert.ok(existsSync(join(d.data.runDir, "result.json")), "result.json 落盘");
    assert.ok(existsSync(join(d.data.runDir, "declaration.md")), "声明副本落盘");
    const saved = JSON.parse(readFileSync(join(d.data.runDir, "result.json"), "utf-8")) as { stopReason: string; ok: boolean };
    assert.equal(saved.ok, true);
    assert.equal(saved.stopReason, "completed");
  });

  test("run --instance：实例文件内容注入每步 delegate 收到的 task（CLI 层冒烟）", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "workflow-state-"));
    const instanceDir = mkFixtureDir({ "instance.md": "实例关键信息: plan 45" });
    const calls: Array<{ capability: string; task: string }> = [];
    const delegate: DelegateFn = async (capability, task) => {
      calls.push({ capability, task });
      return { ok: true, output: "fake ok", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 };
    };
    const r = await runCli(["run", "--file", "demo", "--instance", join(instanceDir, "instance.md")], makeCliOptions({ delegate, stateDir }));
    assert.equal(r.exitCode, 0);
    assert.equal(calls.length, 2, "a/b 两步各委派一次");
    for (const c of calls) {
      assert.ok(c.task.includes("【任务实例上下文（--instance）】"), `步骤 task 含实例上下文块: ${c.capability}`);
      assert.ok(c.task.includes("实例关键信息: plan 45"), "实例内容注入");
    }
  });

  test("run judge 判据：子 agent 裁决不达标但退出 0 → judge 判 fail → abort", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "workflow-state-"));
    // 关键场景（断链修复端到端）：委派通道 ok（ok=true = kimi 退出码 0）但子 agent 裁决 {"ok":false}
    // → judge 必须判 fail → fail 分支（abort）；此前 output 不解析 → 误报 pass
    const delegate: DelegateFn = async () => ({ ok: true, output: '{"ok":false,"reason":"产物缺失"}', sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const opts = makeCliOptions({
      delegate,
      stateDir,
      workflowDir: mkFixtureDir({
        "judged.md": `---
name: judged
description: judged workflow
---

## step: a
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      }),
    });
    const r = await runCli(["run", "--file", "judged"], opts);
    assert.equal(r.exitCode, 0, "abort 是正常结束的 workflow 结果（status ok 包裹，业务 ok:false）");
    const d = JSON.parse(r.out) as {
      status: string;
      data?: { ok: boolean; stopReason: string; steps: Array<{ stepId: string; status: string }> };
    };
    assert.equal(d.status, "ok");
    assert.equal(d.data?.ok, false);
    assert.equal(d.data?.stopReason, "aborted");
    assert.equal(d.data?.steps[0]?.status, "fail");
  });

  test("run judge 判据：裁决输出非 JSON（契约破坏）→ ERR_WORKFLOW_JUDGE_FAILED（fatal 透传）", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "workflow-state-"));
    // 委派 ok 但子 agent 裁决输出非 JSON → 判据契约破坏 = 基础设施异常 → JUDGE_FAILED（非兜底 ERR_WORKFLOW）
    const delegate: DelegateFn = async () => ({ ok: true, output: "不是裁决 JSON", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 });
    const opts = makeCliOptions({
      delegate,
      stateDir,
      workflowDir: mkFixtureDir({
        "judged.md": `---
name: judged
description: judged workflow
---

## step: a
- capability: coder
- task: t
- judge: judge: verifier
- pass → done / fail → abort
`,
      }),
    });
    const r = await runCli(["run", "--file", "judged"], opts);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, WORKFLOW_ERROR_CODES.JUDGE_FAILED);
    assert.ok(d.message.includes("裁决输出非 JSON"), `消息透传判据异常: ${d.message}`);
  });

  test("run 缺 --file → ERR_WORKFLOW_INVALID_PARAMS", async () => {
    const r = await runCli(["run"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, WORKFLOW_ERROR_CODES.INVALID_PARAMS);
  });

  test("run --timeout-ms 非法 → ERR_WORKFLOW_INVALID_PARAMS", async () => {
    const r = await runCli(["run", "--file", "demo", "--timeout-ms", "abc"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, WORKFLOW_ERROR_CODES.INVALID_PARAMS);
  });

  test("run workflow 不存在 → ERR_WORKFLOW_UNKNOWN_WORKFLOW（名 + 路径两种）", async () => {
    const r = await runCli(["run", "--file", "nope"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, WORKFLOW_ERROR_CODES.UNKNOWN_WORKFLOW);
    const r2 = await runCli(["run", "--file", "D:/no/such/file.md"], makeCliOptions());
    assert.equal((JSON.parse(r2.out) as { code: string }).code, WORKFLOW_ERROR_CODES.UNKNOWN_WORKFLOW);
  });

  test("run 声明解析失败（坏 next 引用）→ ERR_WORKFLOW_INVALID_DECLARATION", async () => {
    const opts = makeCliOptions({
      workflowDir: mkFixtureDir({
        "bad.md": "---\nname: bad\ndescription: bad\n---\n## step: a\n- capability: coder\n- task: t\n- pass → next(ghost) / fail → abort\n",
      }),
    });
    const r = await runCli(["run", "--file", "bad"], opts);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { code: string; message: string };
    assert.equal(d.code, WORKFLOW_ERROR_CODES.INVALID_DECLARATION);
    assert.ok(d.message.includes("next 引用不存在"), "解析错误消息透传");
  });

  test("run --step 不存在 → ERR_WORKFLOW_UNKNOWN_STEP", async () => {
    const r = await runCli(["run", "--file", "demo", "--step", "ghost"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, WORKFLOW_ERROR_CODES.UNKNOWN_STEP);
  });

  test("run --step 单步门禁（路径形式）：只执行该步（后续不委派），之前步骤 skipped", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "workflow-state-"));
    const calls: Array<{ capability: string; task: string }> = [];
    const delegate: DelegateFn = async (capability, task) => {
      calls.push({ capability, task });
      return { ok: true, output: "fake ok", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 };
    };
    const wfDir = mkFixtureDir({ "quad.md": QUAD_FIXTURE });
    const r = await runCli(["run", "--file", join(wfDir, "quad.md"), "--step", "c"], makeCliOptions({ delegate, stateDir, workflowDir: wfDir }));
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as {
      status: string;
      data: { ok: boolean; stopReason: string; steps: Array<{ stepId: string; status: string }>; runDir: string };
    };
    assert.equal(d.status, "ok");
    assert.equal(d.data.ok, true);
    assert.equal(d.data.stopReason, "completed");
    assert.deepEqual(d.data.steps.map((s) => [s.stepId, s.status]), [["a", "skipped"], ["b", "skipped"], ["c", "pass"]], "c 之前 skipped，只执行 c");
    assert.equal(calls.length, 1, "只委派 c——d 未调（单步门禁不连锁）");
    assert.deepEqual(calls.map((c) => c.task), ["步骤 c 任务"]);
    assert.ok(d.data.runDir.startsWith(stateDir), "落盘 runDir 在 stateDir 下");
  });

  test("run --step 单步门禁（名字形式）：同样只执行该步（绕开 develop.stage——singleStep 直连 executor）", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "workflow-state-"));
    const calls: Array<{ capability: string; task: string }> = [];
    const delegate: DelegateFn = async (capability, task) => {
      calls.push({ capability, task });
      return { ok: true, output: "fake ok", sessionDir: "D:/s", exitCode: 0, elapsedMs: 1 };
    };
    const wfDir = mkFixtureDir({ "quad.md": QUAD_FIXTURE });
    const r = await runCli(["run", "--file", "quad", "--step", "c"], makeCliOptions({ delegate, stateDir, workflowDir: wfDir }));
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as {
      status: string;
      data: { ok: boolean; stopReason: string; steps: Array<{ stepId: string; status: string }> };
    };
    assert.equal(d.status, "ok");
    assert.equal(d.data.ok, true);
    assert.equal(d.data.stopReason, "completed");
    assert.deepEqual(d.data.steps.map((s) => [s.stepId, s.status]), [["a", "skipped"], ["b", "skipped"], ["c", "pass"]], "名字形式单步同样只执行 c");
    assert.equal(calls.length, 1, "只委派 c——d 未调");
  });

  test("run 委派通道异常（delegate throw）→ ERR_WORKFLOW（fatal 透传）", async () => {
    const delegate: DelegateFn = async () => {
      throw new Error("委派通道异常");
    };
    const r = await runCli(["run", "--file", "demo"], makeCliOptions({ delegate }));
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_WORKFLOW");
  });

  test("未知命令 → ERR_WORKFLOW_UNKNOWN_CMD", async () => {
    const r = await runCli(["bogus"], makeCliOptions());
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, WORKFLOW_ERROR_CODES.UNKNOWN_CMD);
  });

  // ---------------------------------------------------------------------------
  // 串行执行（plan Step 6 纪律：末尾逐 await，不 Promise.all 交错）
  // ---------------------------------------------------------------------------

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  workflow: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`workflow 测试失败 ${failed} 项`);
}
