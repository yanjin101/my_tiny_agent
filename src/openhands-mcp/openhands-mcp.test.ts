// =============================================================================
// 测试：控制面 CLI（openhands-mcp）
// 覆盖（plan 04 闭环验证目标）：
//   1 命令 → JSON 输出（{status:"ok",data} / {status:"error",code,message}）
//   2 help --json 契约：version:"1.0"/cli/description/base_dir/commands + 16 命令名 + params 键无 --
//   3 注册表分发：命令逐个路由命中正确 client 方法（无 if 链）
//   4 参数透传：run --workflow → client.run({workflowRef})；--json 与 --flag 等价
//   5 goal/navigate 双支持：位置参数 vs --json 键
//   6 错误码：未知命令 / navigate 缺 event_id / goal 缺 action / goal start 缺 objective
// 不依赖真实 client（mock clientFactory 注入）。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "./cli.ts";
import { Status, type StateSnapshot } from "../openhands-client/index.ts";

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

  console.log("\n📦 openhands-mcp (OpenHands 控制面 CLI)");

  const snap = (over: Partial<StateSnapshot> = {}): StateSnapshot => ({
    version: 1,
    execution_status: Status.IDLE,
    session_id: null,
    workflow_ref: null,
    stage: null,
    checkpoint: null,
    escalation: null,
    updated_at: "2026-08-08T00:00:00.000Z",
    ...over,
  });

  /** 假 client（记录调用，返回可控快照） */
  const makeFakeClient = (calls: string[]) => ({
    run: async (opts?: unknown) => {
      calls.push(`run:${JSON.stringify(opts ?? {})}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1", workflow_ref: "wf.md" });
    },
    resume: async (opts?: unknown) => {
      calls.push(`resume:${JSON.stringify(opts ?? {})}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
    },
    pause: async () => {
      calls.push("pause");
      return snap({ execution_status: Status.PAUSED, session_id: "conv-1" });
    },
    interrupt: async () => {
      calls.push("interrupt");
      return snap({ execution_status: Status.PAUSED, session_id: "conv-1" });
    },
    status: () => {
      calls.push("status");
      return snap();
    },
    abort: async () => {
      calls.push("abort");
      return snap();
    },
    confirm: async (opts?: unknown) => {
      calls.push(`confirm:${JSON.stringify(opts ?? {})}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
    },
    finish: async (reason?: string) => {
      calls.push(`finish:${reason ?? ""}`);
      return snap({ execution_status: Status.FINISHED, session_id: "conv-1" });
    },
    fork: async (opts?: unknown) => {
      calls.push(`fork:${JSON.stringify(opts ?? {})}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-2" });
    },
    navigate: async (eventId: string) => {
      calls.push(`navigate:${eventId}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
    },
    cleanup: async () => {
      calls.push("cleanup");
      return snap();
    },
    goalStart: async (opts?: unknown) => {
      calls.push(`goalStart:${JSON.stringify(opts ?? {})}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
    },
    goalStop: async () => {
      calls.push("goalStop");
      return snap({ execution_status: Status.PAUSED, session_id: "conv-1" });
    },
    goalResume: async () => {
      calls.push("goalResume");
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
    },
    list: async () => {
      calls.push("list");
      return [{ sessionId: "conv-1", executionStatus: Status.RUNNING, title: "t1" }];
    },
    result: async () => {
      calls.push("result");
      return { response: "done" };
    },
    close: async () => {
      calls.push("close");
    },
  });

  const makeOptions = (calls: string[], client = makeFakeClient(calls)) => ({
    stateDir: mkdtempSync(join(tmpdir(), "oh-cli-")),
    projectRoot: "D:/proj",
    clientFactory: () => client as never,
    log: () => {},
  });

  // ---------------------------------------------------------------------------
  // 1. help --json 契约
  // ---------------------------------------------------------------------------

  test("help → 顶层 CLIHelpResponse（version/base_dir/commands + 19 命令名 + params 键无 --，scanner 直接消费）", async () => {
    const calls: string[] = [];
    const r = await runCli(["help"], makeOptions(calls));
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as {
      version: string;
      cli: string;
      description: string;
      base_dir: string;
      commands: Array<{ name: string; params: { type: string; properties: Record<string, unknown>; required?: string[] } }>;
    };
    // 顶层无 ok 包裹（scanner.ts 顶层 JSON.parse as CLIHelpResponse——04 三审 🔴-1）
    assert.equal("status" in d, false, "help 输出顶层 CLIHelpResponse，无 status 包裹");
    assert.equal(d.version, "1.0");
    assert.equal(d.cli, "openhands-mcp");
    assert.ok(d.description.length > 0);
    assert.equal(d.base_dir, "D:/proj");
    const names = d.commands.map((c) => c.name);
    const expected = ["help", "run", "resume", "pause", "interrupt", "status", "abort", "confirm", "finish", "fork", "navigate", "goal", "list", "result", "cleanup", "judge", "followup_start", "followup_status"];
    assert.equal(names.length, 18, "命令表 18 项（含 help + judge + followup 内部托管；steer_start 已归档——steer 由 e2e_steer 替代，plan 53 Step 16）");
    for (const n of expected) assert.ok(names.includes(n), `含 ${n}`);
    // params properties 键无 -- 前缀（对齐 cli-harness scanner 契约）
    const runCmd = d.commands.find((c) => c.name === "run")!;
    const props = Object.keys(runCmd.params.properties);
    assert.ok(props.includes("workflow") && !props.includes("--workflow"), "params 键无 -- 前缀");
    // required 契约（JSON Schema 必填语义：navigate event_id / goal action 实际必填）
    const navigateCmd = d.commands.find((c) => c.name === "navigate")!;
    assert.deepEqual(navigateCmd.params.required, ["event_id"], "navigate required event_id");
    const goalCmd = d.commands.find((c) => c.name === "goal")!;
    assert.deepEqual(goalCmd.params.required, ["action"], "goal required action");
    // help 不构造 client
    assert.equal(calls.length, 0, "help 不应构造 client");
  });

  // ---------------------------------------------------------------------------
  // 2/3. run 参数透传（--flag 与 --json 等价）
  // ---------------------------------------------------------------------------

  test("run --workflow → client.run({workflowRef}) + 输出快照", async () => {
    const calls: string[] = [];
    const r = await runCli(["run", "--workflow", "wf.md"], makeOptions(calls));
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ['run:{"workflowRef":"wf.md"}', "close"]);
    const d = JSON.parse(r.out) as { status: string; data: { execution_status: string; session_id: string } };
    assert.equal(d.status, "ok");
    assert.equal(d.data.execution_status, Status.RUNNING);
    assert.equal(d.data.session_id, "conv-1");
  });

  test("run --json 等价于 --flag（workflow/instruction/model/mode/workdir 透传）", async () => {
    const calls: string[] = [];
    const r = await runCli(
      ["run", "--json", '{"workflow":"wf.md","instruction":"hi","model":"m1","mode":"yolo","workdir":"/w"}'],
      makeOptions(calls),
    );
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ['run:{"workflowRef":"wf.md","instruction":"hi","model":"m1","sessionMode":"yolo","workDir":"/w"}', "close"]);
  });

  test("run 默认 workflowRef 用 options.workflowRef", async () => {
    const calls: string[] = [];
    const opts = { ...makeOptions(calls), workflowRef: "default.md" };
    const r = await runCli(["run"], opts);
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ['run:{"workflowRef":"default.md"}', "close"]);
  });

  // ---------------------------------------------------------------------------
  // 4. 命令路由命中正确 client 方法
  // ---------------------------------------------------------------------------

  test("resume/pause/interrupt/status/abort/confirm/finish/fork/cleanup/list/result 路由", async () => {
    const calls: string[] = [];
    const opts = makeOptions(calls);
    for (const cmd of ["resume", "pause", "interrupt", "status", "abort", "confirm", "finish", "fork", "cleanup", "list", "result"]) {
      const r = await runCli([cmd], opts);
      assert.equal(r.exitCode, 0, `${cmd} 退出码 0`);
      assert.equal(JSON.parse(r.out).status, "ok", `${cmd} 输出 ok`);
    }
    assert.ok(calls.includes("resume:{}"));
    assert.ok(calls.includes("pause"));
    assert.ok(calls.includes("interrupt"));
    assert.ok(calls.includes("status"));
    assert.ok(calls.includes("abort"));
    assert.ok(calls.includes("confirm:{}"));
    assert.ok(calls.includes("finish:"));
    assert.ok(calls.includes("fork:{}"));
    assert.ok(calls.includes("cleanup"));
    assert.ok(calls.includes("list"));
    assert.ok(calls.includes("result"));
    // 命令完成后 close transport（04 三审 🔴-2：WS keep-alive 否则挂住进程）
    assert.ok(calls.includes("close"), "命令完成后 close transport");
  });

  test("confirm --instruction / finish --reason / fork --from 参数透传", async () => {
    const calls: string[] = [];
    const opts = makeOptions(calls);
    assert.equal((await runCli(["confirm", "--instruction", "继续"], opts)).exitCode, 0);
    assert.equal((await runCli(["finish", "--reason", "够了"], opts)).exitCode, 0);
    assert.equal((await runCli(["fork", "--from", "evt-9"], opts)).exitCode, 0);
    assert.ok(calls.includes('confirm:{"instruction":"继续"}'));
    assert.ok(calls.includes("finish:够了"));
    assert.ok(calls.includes('fork:{"fromEventId":"evt-9"}'));
  });

  // ---------------------------------------------------------------------------
  // 5. goal/navigate 双支持（位置参数 vs --json 键）
  // ---------------------------------------------------------------------------

  test("goal start 位置参数 + --flag → client.goalStart 全参数", async () => {
    const calls: string[] = [];
    const r = await runCli(
      ["goal", "start", "--objective", "翻译 README", "--max-iterations", "5", "--model", "m1", "--mode", "yolo", "--workdir", "/w"],
      makeOptions(calls),
    );
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ['goalStart:{"objective":"翻译 README","maxIterations":5,"model":"m1","sessionMode":"yolo","workDir":"/w"}', "close"]);
  });

  test("goal start --json 键等价（action/objective 双承载）", async () => {
    const calls: string[] = [];
    const r = await runCli(["goal", "--json", '{"action":"start","objective":"翻译 README","max-iterations":"3"}'], makeOptions(calls));
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ['goalStart:{"objective":"翻译 README","maxIterations":3}', "close"]);
  });

  test("goal stop/resume 路由（位置参数 + --json）", async () => {
    const calls: string[] = [];
    const opts = makeOptions(calls);
    assert.equal((await runCli(["goal", "stop"], opts)).exitCode, 0);
    assert.equal((await runCli(["goal", "--json", '{"action":"resume"}'], opts)).exitCode, 0);
    assert.ok(calls.includes("goalStop"));
    assert.ok(calls.includes("goalResume"));
  });

  test("navigate 位置参数与 --json 键等价", async () => {
    const calls: string[] = [];
    const opts = makeOptions(calls);
    assert.equal((await runCli(["navigate", "evt-3"], opts)).exitCode, 0);
    assert.equal((await runCli(["navigate", "--json", '{"event_id":"evt-7"}'], opts)).exitCode, 0);
    assert.ok(calls.includes("navigate:evt-3"));
    assert.ok(calls.includes("navigate:evt-7"));
  });

  // ---------------------------------------------------------------------------
  // 6. 错误码
  // ---------------------------------------------------------------------------

  test("未知命令 → ERR_OPENHANDS_MCP_UNKNOWN_CMD + exitCode 1", async () => {
    const calls: string[] = [];
    const r = await runCli(["bogus"], makeOptions(calls));
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, "ERR_OPENHANDS_MCP_UNKNOWN_CMD");
  });

  test("navigate 缺 event_id → ERR_MISSING_EVENT_ID", async () => {
    const r = await runCli(["navigate"], makeOptions([]));
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_EVENT_ID");
  });

  test("goal 缺 action → ERR_MISSING_GOAL_ACTION", async () => {
    const r = await runCli(["goal"], makeOptions([]));
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_GOAL_ACTION");
  });

  test("goal start 缺 objective → ERR_MISSING_GOAL_OBJECTIVE", async () => {
    const r = await runCli(["goal", "start"], makeOptions([]));
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_GOAL_OBJECTIVE");
  });

  test("--json 非法 JSON → ERR_OPENHANDS_MCP_INVALID_PARAMS", async () => {
    const r = await runCli(["run", "--json", "{bad"], makeOptions([]));
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_OPENHANDS_MCP_INVALID_PARAMS");
  });

  test("--flag 无值 → 键存在无值（undefined），不传参数给 client", async () => {
    const calls: string[] = [];
    const r = await runCli(["run", "--workflow"], makeOptions(calls));
    assert.equal(r.exitCode, 0);
    // workflow undefined → 不传 workflowRef（client.run({})）
    assert.deepEqual(calls, ["run:{}", "close"]);
  });

  test("--json 后无值 → 空对象，等价无参数", async () => {
    const calls: string[] = [];
    const r = await runCli(["run", "--json"], makeOptions(calls));
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ["run:{}", "close"]);
  });

  test("goal --max-iterations 非数字 → ERR_OPENHANDS_MCP_INVALID_PARAMS", async () => {
    const r = await runCli(["goal", "start", "--objective", "x", "--max-iterations", "abc"], makeOptions([]));
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_OPENHANDS_MCP_INVALID_PARAMS");
  });

  test("client 抛错 → 错误透传 JSON + 退出码 1", async () => {
    const calls: string[] = [];
    const failing = {
      ...makeFakeClient(calls),
      run: async () => {
        throw new Error("boom");
      },
    };
    const r = await runCli(["run"], makeOptions(calls, failing));
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, "ERR_OPENHANDS_MCP");
    assert.ok(d.message.includes("boom"));
  });

  test("client 抛带 code 的 Error → code 透传（如 ERR_OPENHANDS_CLIENT_COMMAND）", async () => {
    const calls: string[] = [];
    const failing = {
      ...makeFakeClient(calls),
      run: async () => {
        const e = new Error("WAITING 恢复续跑必须带 --instruction") as Error & { code?: string };
        e.code = "ERR_OPENHANDS_CLIENT_COMMAND";
        throw e;
      },
    };
    const r = await runCli(["run"], makeOptions(calls, failing));
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { code: string };
    assert.equal(d.code, "ERR_OPENHANDS_CLIENT_COMMAND", "Error.code 透传（04 三审 🟡-5）");
  });

  test("--json 与 --flag 混合：后出现者覆盖（行为固化）", async () => {
    const calls: string[] = [];
    const r = await runCli(["run", "--json", '{"workflow":"a.md"}', "--workflow", "b.md"], makeOptions(calls));
    assert.equal(r.exitCode, 0);
    assert.deepEqual(calls, ['run:{"workflowRef":"b.md"}', "close"], "后出现 --flag 覆盖 --json（04 三审 🟡-4 固化）");
  });

  test("OPENHANDS_BASE_URL → makeClient 走 OpenHandsTransport 分支（status 不连网可跑）", async () => {
    const prev = process.env.OPENHANDS_BASE_URL;
    process.env.OPENHANDS_BASE_URL = "http://127.0.0.1:9";
    try {
      const r = await runCli(["status"], { stateDir: mkdtempSync(join(tmpdir(), "oh-cli-")), projectRoot: "D:/proj", log: () => {} });
      assert.equal(r.exitCode, 0, "status 经 OpenHandsTransport 分支不连网（04 三审 🟡-3）");
      const d = JSON.parse(r.out) as { status: string; data: { execution_status: string } };
      assert.equal(d.status, "ok");
      assert.equal(d.data.execution_status, Status.IDLE);
    } finally {
      if (prev === undefined) delete process.env.OPENHANDS_BASE_URL;
      else process.env.OPENHANDS_BASE_URL = prev;
    }
  });

  await Promise.all(tests);
  console.log(`  openhands-mcp: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`openhands-mcp 测试失败 ${failed} 项`);
}
