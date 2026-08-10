// =============================================================================
// 测试：judge 验证命令（openhands-cli/commands/judge.ts）
// 覆盖（plan 20 验收）：
//   1 spawn 分支（无 --session → sessionOps.newSession + sendMessage）
//   2 复用分支（--session → 直接 sendMessage，无 newSession）
//   3 验证消息组装（含验收标准 + 大脑事件流证据 + trace 路径）
//   4 verdict 解析容错（```json 块 / 前后缀 / 纯 JSON）
//   5 verdict 非 JSON/非枚举 → ERR_JUDGE_VERDICT_MALFORMED
//   6 轮询超时 → ERR_JUDGE_TIMEOUT
//   7 缺参 → ERR_MISSING_JUDGE_ACCEPTANCE / ERR_MISSING_BRAIN_SESSION
//   8 help --json 契约含 judge 命令
// 不依赖真实 client（fake clientFactory 注入，sessionOps mock）。
// =============================================================================

import { strict as assert } from "node:assert";
import { runCli } from "../cli.ts";
import { buildVerifyMessage, extractVerdict } from "./judge.ts";
import type { ConversationSummary } from "../../openhands-client/index.ts";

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

  console.log("\n📦 openhands-cli judge（独立验证 agent 命令）");

  interface FakeCalls {
    newSession: number;
    sendMessage: Array<{ sid: string; content: string }>;
    events: Array<{ sid: string; limit: number }>;
    finalResponse: string;
    statuses: string[]; // 状态队列（每次 status 消费一个，耗尽 = finished）
  }

  const makeFakeClient = (calls: FakeCalls, stateDir: string) => ({
    close: async () => {},
    sessionOps: {
      newSession: async () => {
        calls.newSession++;
        return { sessionId: "judge-new" };
      },
      sendMessage: async (sid: string, content: string) => {
        calls.sendMessage.push({ sid, content });
        return { ok: true };
      },
      events: async (sid: string, limit: number) => {
        calls.events.push({ sid, limit });
        return [{ type: "message", text: "大脑事件样本" }];
      },
      finalResponse: async () => ({ response: calls.finalResponse }),
      status: async (sid: string): Promise<ConversationSummary> => {
        const st = calls.statuses.shift() ?? "finished";
        return { sessionId: sid, executionStatus: st, title: null };
      },
    },
    // runCli 会调 client.close()——上面 close 已给
    _stateDir: stateDir,
  });

  const makeRunner = (calls: FakeCalls) => ({
    stateDir: "/tmp/judge-test",
    clientFactory: (opts: { dir: string }) => makeFakeClient(calls, opts.dir) as never,
  });

  // ---- 纯函数：验证消息组装 ----
  test("buildVerifyMessage：含验收标准 + 事件流证据 + trace 路径 + 输出要求", () => {
    const msg = buildVerifyMessage("产物存在且可运行", "事件流JSON", ".mypi/traces/t-1.jsonl", "/work");
    assert.ok(msg.includes("验收标准"), "含验收标准标题");
    assert.ok(msg.includes("产物存在且可运行"), "含验收标准内容");
    assert.ok(msg.includes("事件流JSON"), "含事件流证据");
    assert.ok(msg.includes(".mypi/traces/t-1.jsonl"), "含 trace 路径");
    assert.ok(msg.includes("verdict"), "含输出要求（JSON 模板）");
    assert.ok(msg.includes("不信任大脑自述"), "防作弊语义");
  });

  // ---- 纯函数：verdict 解析容错 ----
  test("extractVerdict：```json 块 + 前后缀容错", () => {
    const v = extractVerdict("以下是验证结果：\n```json\n{\"verdict\":\"pass\",\"summary\":\"OK\",\"evidence\":[],\"missing\":[]}\n```\n完毕");
    assert.ok(v !== null);
    assert.equal(v["verdict"], "pass");
  });

  test("extractVerdict：纯 JSON 对象", () => {
    const v = extractVerdict('{"verdict":"fail","summary":"缺产物","evidence":[{"source":"文件","detail":"不存在"}],"missing":["产物"]}');
    assert.ok(v !== null);
    assert.equal(v["verdict"], "fail");
  });

  test("extractVerdict：非 JSON → null", () => {
    assert.equal(extractVerdict("我不能验证这个任务"), null);
  });

  test("extractVerdict：尾随 prose 含 } 不误判（平衡大括号扫描）", () => {
    const v = extractVerdict('{"verdict":"pass","summary":"OK","evidence":[],"missing":[]} 完毕 } 结束');
    assert.ok(v !== null, "尾随 } 不应破坏解析");
    assert.equal(v["verdict"], "pass");
  });

  test("extractVerdict：前置 prose 含 { 从首个平衡对象解析", () => {
    const v = extractVerdict('先说下结论 { "verdict": "fail", "summary": "缺产物", "evidence": [], "missing": ["产物"] } 就这样');
    assert.ok(v !== null, "前置 { 应被跳过（取首个平衡对象）");
    assert.equal(v["verdict"], "fail");
  });

  // ---- 命令：spawn 分支 ----
  test("judge：无 --session → spawn（newSession + sendMessage + 轮询 + verdict）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: '{"verdict":"pass","summary":"通过","evidence":[],"missing":[]}', statuses: ["running", "running", "finished"] };
    const res = await runCli(["judge", "--acceptance", "产物存在", "--brain-session", "brain-1", "--timeout", "30"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    const data = JSON.parse(res.out).data;
    assert.equal(calls.newSession, 1, "spawn 新 judge 会话");
    assert.equal(calls.events.length, 1, "读大脑事件流");
    assert.equal(calls.events[0]!.sid, "brain-1");
    assert.equal(calls.sendMessage.length, 1);
    assert.equal(calls.sendMessage[0]!.sid, "judge-new", "消息发到新会话");
    assert.equal(data.judge_session, "judge-new");
    assert.equal(data.verdict.verdict, "pass");
  });

  // ---- 命令：复用分支 ----
  test("judge：--session 给 → 复用（无 newSession，sendMessage 到指定会话）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: '{"verdict":"fail","summary":"缺产物","evidence":[],"missing":["产物"]}', statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "产物存在", "--brain-session", "brain-1", "--session", "judge-1"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    assert.equal(calls.newSession, 0, "复用不 spawn");
    assert.equal(calls.sendMessage[0]!.sid, "judge-1", "消息发到复用会话");
    assert.equal(JSON.parse(res.out).data.verdict.verdict, "fail");
  });

  // ---- 命令：消息含证据 ----
  test("judge：验证消息含 acceptance + 事件流（sendMessage content 断言）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: '{"verdict":"pass","summary":"","evidence":[],"missing":[]}', statuses: ["finished"] };
    await runCli(["judge", "--acceptance", "界面可用", "--brain-session", "brain-1", "--session", "judge-1"], makeRunner(calls));
    const content = calls.sendMessage[0]!.content;
    assert.ok(content.includes("界面可用"), "消息含验收标准");
    assert.ok(content.includes("大脑事件样本"), "消息含事件流证据内容");
  });

  // ---- 命令：MALFORMED ----
  test("judge：verdict 非 JSON → ERR_JUDGE_VERDICT_MALFORMED", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "我没法验证（无证据）", statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--brain-session", "b1", "--session", "j1"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_VERDICT_MALFORMED");
  });

  test("judge：verdict 非枚举（verdict=maybe）→ ERR_JUDGE_VERDICT_MALFORMED", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: '{"verdict":"maybe"}', statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--brain-session", "b1", "--session", "j1"], makeRunner(calls));
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_VERDICT_MALFORMED");
  });

  // ---- 命令：超时 ----
  test("judge：状态一直 running → ERR_JUDGE_TIMEOUT", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "", statuses: ["running", "running", "running"] };
    const res = await runCli(["judge", "--acceptance", "x", "--brain-session", "b1", "--session", "j1", "--timeout", "1"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_TIMEOUT");
  });

  // ---- 命令：trace 证据注入 ----
  test("judge：--trace 注入 trace 证据（分析输出或回退路径注入）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: '{"verdict":"pass","summary":"","evidence":[],"missing":[]}', statuses: ["finished"] };
    await runCli(["judge", "--acceptance", "x", "--brain-session", "b1", "--session", "j1", "--trace", "trace-不存在"], makeRunner(calls));
    const content = calls.sendMessage[0]!.content;
    assert.ok(content.includes("trace 分析"), "消息含 trace 证据章节");
  });

  // ---- 命令：轮询终态非 finished 提前返回 ----
  test("judge：judge 状态 error → 提前返回 ERR_JUDGE_TIMEOUT（不空等满 timeout）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "", statuses: ["error"] };
    const res = await runCli(["judge", "--acceptance", "x", "--brain-session", "b1", "--session", "j1", "--timeout", "60"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_TIMEOUT");
    assert.ok(out.message.includes("error"), "消息带终态状态");
  });

  // ---- 命令：参数校验 ----
  test("judge：--events-limit 0 → ERR_OPENHANDS_CLI_INVALID_PARAMS", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "", statuses: [] };
    const res = await runCli(["judge", "--acceptance", "x", "--brain-session", "b1", "--events-limit", "0"], makeRunner(calls));
    assert.equal(JSON.parse(res.out).code, "ERR_OPENHANDS_CLI_INVALID_PARAMS");
  });

  // ---- 命令：缺参 ----
  test("judge：缺 --acceptance → ERR_MISSING_JUDGE_ACCEPTANCE", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "", statuses: [] };
    const res = await runCli(["judge", "--brain-session", "b1"], makeRunner(calls));
    assert.equal(JSON.parse(res.out).code, "ERR_MISSING_JUDGE_ACCEPTANCE");
  });

  test("judge：缺 --brain-session → ERR_MISSING_BRAIN_SESSION", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "", statuses: [] };
    const res = await runCli(["judge", "--acceptance", "x"], makeRunner(calls));
    assert.equal(JSON.parse(res.out).code, "ERR_MISSING_BRAIN_SESSION");
  });

  // ---- help --json 契约 ----
  test("help --json：含 judge 命令 + 参数 schema", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], events: [], finalResponse: "", statuses: [] };
    const res = await runCli(["help", "--json"], makeRunner(calls));
    assert.equal(res.exitCode, 0);
    const help = JSON.parse(res.out);
    const judge = help.commands.find((c: { name: string }) => c.name === "judge");
    assert.ok(judge, "help 含 judge 命令");
    assert.ok(judge.params.properties["acceptance"], "judge 参数含 acceptance");
    assert.ok(judge.params.properties["brain-session"], "judge 参数含 brain-session");
    assert.deepEqual(judge.params.required, ["acceptance", "brain-session"]);
  });

  await Promise.all(tests);
  console.log(`  judge: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`judge 测试失败 ${failed} 项`);
}
