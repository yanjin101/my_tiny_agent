// =============================================================================
// 测试：judge 验证命令（openhands-mcp/commands/judge.ts）
// 覆盖（plan 21 验收，A 方案——trace 唯一证据）：
//   1 spawn 分支（无 --session → sessionOps.newSession + sendMessage）
//   2 复用分支（--session → 直接 sendMessage，无 newSession）
//   3 验证消息组装（含验收标准 + trace 分析证据 + 越权纪律段，不含事件流）
//   4 verdict 解析容错（```json 块 / 前后缀 / 纯 JSON）
//   5 verdict 非 JSON/非枚举 → ERR_JUDGE_VERDICT_MALFORMED
//   6 轮询超时 → ERR_JUDGE_TIMEOUT；终态非 finished → 提前返回 ERR_JUDGE_TIMEOUT
//   7 缺参 → ERR_MISSING_JUDGE_ACCEPTANCE / ERR_MISSING_JUDGE_TRACE
//   8 trace 分析失败（trace 不存在）→ ERR_JUDGE_TRACE_UNAVAILABLE（不降级注入路径）
//   9 help --json 契约：judge required=["acceptance","trace"]，无 brain-session/events-limit
//   10 超大 trace 证据注入截断（truncateEvidence 纯函数 + handler 大 fixture 集成，审查 🟡-2）
//   11 idle 探测 finalResponse（非空 break / 空继续轮询，审查 🟡-3）
//   12 复用陈旧结论（对抗式审查 🟡-2）：历史旧结论 ≠ 本次产出 → 返回本次；finished 未翻转
//      （产出 == 历史）→ 不立即 break 返回陈旧，继续轮询等新产出
// 不依赖真实 client（fake clientFactory 注入，sessionOps mock）。
// trace 成功路径用自建 fixture（.mypi/traces/conversations/{traceId}.jsonl 最小合法 trace），测试结束清理——
// 不依赖真实 .mypi/traces 既有数据。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../cli.ts";
import { buildVerifyMessage, extractVerdict, truncateEvidence } from "./judge.ts";
import type { ConversationSummary } from "../../openhands-client/index.ts";

/** trace fixture：最小合法 span（mytiny-trace show 可分析），供 loadTraceAnalysis 成功路径用
 *  traceId 带 conversation- 前缀 + 落盘 conversations/ 子目录（消费端 2026-08-11 目录分层按前缀/目录定位） */
const TRACE_ID = "conversation-judge-test-1";
const TRACE_FIXTURE = {
  traceId: TRACE_ID,
  spanId: "s1",
  name: "run",
  kind: "run",
  startedAt: 1000,
  endedAt: 2000,
  duration: 1000,
  status: "ok",
  attrs: {},
};

/** 大 trace fixture（审查 🟡-2）：attrs 塞超限 payload → show --json 输出 >MAX_TRACE_EVIDENCE_CHARS → 触发注入截断 */
const BIG_TRACE_ID = "conversation-judge-test-big";
const BIG_ATTRS_PAYLOAD = "y".repeat(9000);

export async function run() {
  // 0. 建 trace fixture（成功路径证据源）——测试结束清理，不依赖真实 .mypi/traces 数据
  const cwd = process.cwd();
  // 目录分层（2026-08-11）：span 树文件落 conversations/ 子目录（消费端按目录分组读取，根目录不再读）
  const tracesDir = join(cwd, ".mypi", "traces", "conversations");
  const traceFile = join(tracesDir, `${TRACE_ID}.jsonl`);
  mkdirSync(tracesDir, { recursive: true });
  writeFileSync(traceFile, `${JSON.stringify(TRACE_FIXTURE)}\n`, "utf8");
  // 大 trace fixture（🟡-2 集成测试用）
  const bigTraceFile = join(tracesDir, `${BIG_TRACE_ID}.jsonl`);
  writeFileSync(
    bigTraceFile,
    `${JSON.stringify({ ...TRACE_FIXTURE, traceId: BIG_TRACE_ID, spanId: "big", attrs: { big: BIG_ATTRS_PAYLOAD } })}\n`,
    "utf8",
  );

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

  console.log("\n📦 openhands-mcp judge（独立验证 agent 命令）");

  interface FakeCalls {
    newSession: number;
    sendMessage: Array<{ sid: string; content: string }>;
    finalResponse: string[]; // finalResponse 队列（每次调用消费下一个，耗尽 = 返回最后一个，verdict 稳定）
    statuses: string[]; // 状态队列（每次 status 消费一个，耗尽 = finished）
    prevFinalResponse?: string; // 复用路径 sendMessage 前历史旧结论（🟡-2 mock；不设 = 无历史）
  }

  const makeFakeClient = (calls: FakeCalls, stateDir: string) => {
    // finalResponse 索引游标：耗尽后停留最后值（verdict 产出后保持稳定）
    let fi = 0;
    let sent = false; // sendMessage 已发（finalResponse 区分前后——🟡-2 prevOutput 基线）
    return {
      close: async () => {},
      sessionOps: {
        newSession: async () => {
          calls.newSession++;
          return { sessionId: "judge-new" };
        },
        sendMessage: async (sid: string, content: string) => {
          calls.sendMessage.push({ sid, content });
          sent = true;
          return { ok: true };
        },
        finalResponse: async () => {
          // 🟡-2 处置：复用路径 sendMessage 前读 prevOutput（历史旧结论）——真实 kimi 中
          // finalResponse = 历史最后一条 finish 文本，sendMessage 处理后才更新为新输出；
          // mock 用 sent 标志区分（sendMessage 前返回 prevFinalResponse，不消费 verdict 队列）。
          if (!sent) return { response: calls.prevFinalResponse ?? "" };
          const idx = Math.min(fi, calls.finalResponse.length - 1);
          const r = calls.finalResponse[idx];
          if (fi < calls.finalResponse.length - 1) fi++;
          return { response: r ?? "" };
        },
        status: async (sid: string): Promise<ConversationSummary> => {
          const st = calls.statuses.shift() ?? "finished";
          return { sessionId: sid, executionStatus: st, title: null };
        },
      },
      // runCli 会调 client.close()——上面 close 已给
      _stateDir: stateDir,
    };
  };

  const makeRunner = (calls: FakeCalls) => ({
    stateDir: "/tmp/judge-test",
    clientFactory: (opts: { dir: string }) => makeFakeClient(calls, opts.dir) as never,
  });

  // ---- 纯函数：验证消息组装（A 方案：trace 唯一证据 + 越权纪律，无事件流） ----
  test("buildVerifyMessage：含验收标准 + trace 证据 + 越权纪律 + 输出要求（不含事件流）", () => {
    const msg = buildVerifyMessage("产物存在且可运行", '{"status":"ok","data":{}}', "/work");
    assert.ok(msg.includes("验收标准"), "含验收标准标题");
    assert.ok(msg.includes("产物存在且可运行"), "含验收标准内容");
    assert.ok(msg.includes("trace 分析"), "含 trace 证据章节");
    assert.ok(msg.includes("/work"), "含工作目录");
    assert.ok(msg.includes("越权"), "含越权纪律段");
    assert.ok(msg.includes("bash/read"), "纪律段提及 bash/read 不越权");
    assert.ok(msg.includes("verdict"), "含输出要求（JSON 模板）");
    assert.ok(msg.includes("不信任大脑自述"), "防作弊语义");
    assert.ok(!msg.includes("事件流"), "不含事件流证据（A 方案 trace 唯一）");
  });

  // ---- 纯函数：trace 证据注入截断（审查 🟡-2） ----
  test("truncateEvidence：≤8000 字符原样返回（不截断）", () => {
    const small = "x".repeat(8000);
    assert.equal(truncateEvidence(small), small);
  });

  test("truncateEvidence：>8000 字符截断 + 末尾截断提示", () => {
    const big = "x".repeat(9000);
    const t = truncateEvidence(big);
    assert.ok(t.length < 9000, "超限被截断");
    assert.ok(t.startsWith("x".repeat(8000)), "保留前 8000 字符");
    assert.ok(t.endsWith("...(截断，trace 过大仅注入摘要)"), "末尾截断提示（诚实告知注入已截断）");
  });

  test("truncateEvidence：自定义 limit 生效", () => {
    const t = truncateEvidence("abcdef", 3);
    assert.ok(t.startsWith("abc"), "按自定义 limit 截断");
    assert.ok(t.includes("截断"), "含截断提示");
  });

  // ---- 纯函数：verdict 解析容错 ----
  test("extractVerdict：```json 块 + 前后缀容错", () => {
    const v = extractVerdict("以下是验证结果：\n```json\n{\"verdict\":\"pass\",\"summary\":\"OK\",\"evidence\":[],\"missing\":[]}\n```\n完毕");
    assert.ok(v !== null);
    assert.equal(v["verdict"], "pass");
  });

  test("extractVerdict：纯 JSON 对象", () => {
    const v = extractVerdict('{"verdict":"fail","summary":"缺产物","evidence":[{"source":"trace","detail":"不存在"}],"missing":["产物"]}');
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
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ['{"verdict":"pass","summary":"通过","evidence":[],"missing":[]}'], statuses: ["running", "running", "finished"] };
    const res = await runCli(["judge", "--acceptance", "产物存在", "--trace", TRACE_ID, "--timeout", "30"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    const data = JSON.parse(res.out).data;
    assert.equal(calls.newSession, 1, "spawn 新 judge 会话");
    assert.equal(calls.sendMessage.length, 1);
    assert.equal(calls.sendMessage[0]!.sid, "judge-new", "消息发到新会话");
    assert.equal(data.judge_session, "judge-new");
    assert.equal(data.verdict.verdict, "pass");
  });

  // ---- 命令：复用分支 ----
  test("judge：--session 给 → 复用（无 newSession，sendMessage 到指定会话）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ['{"verdict":"fail","summary":"缺产物","evidence":[],"missing":["产物"]}'], statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "产物存在", "--trace", TRACE_ID, "--session", "judge-1"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    assert.equal(calls.newSession, 0, "复用不 spawn");
    assert.equal(calls.sendMessage[0]!.sid, "judge-1", "消息发到复用会话");
    assert.equal(JSON.parse(res.out).data.verdict.verdict, "fail");
  });

  // ---- 命令：复用陈旧结论（🟡-2 处置） ----
  test("judge：复用会话历史旧结论 ≠ 本次产出 → 返回本次 verdict（🟡-2 防陈旧）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], prevFinalResponse: '{"verdict":"fail","summary":"上次旧结论","evidence":[],"missing":["产物"]}', finalResponse: ['{"verdict":"pass","summary":"本次通过","evidence":[],"missing":[]}'], statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1", "--timeout", "10"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    assert.equal(JSON.parse(res.out).data.verdict.verdict, "pass", "返回本次产出 pass，非 sendMessage 前的陈旧 fail");
  });

  test("judge：复用会话 finished 未翻转（产出 == 历史）→ 不立即 break 返回陈旧，继续轮询等新产出（🟡-2）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], prevFinalResponse: '{"verdict":"pass","summary":"同","evidence":[],"missing":[]}', finalResponse: ['{"verdict":"pass","summary":"同","evidence":[],"missing":[]}', '{"verdict":"fail","summary":"新","evidence":[],"missing":["x"]}'], statuses: ["finished", "running", "finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1", "--timeout", "10"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    assert.equal(JSON.parse(res.out).data.verdict.verdict, "fail", "产出变化后 break 返回新 verdict（未翻转时不返回陈旧 pass）");
  });

  // ---- 命令：消息含证据（trace 唯一 + 越权纪律） ----
  test("judge：验证消息含 acceptance + trace 证据 + 越权纪律（sendMessage content 断言，无事件流）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ['{"verdict":"pass","summary":"","evidence":[],"missing":[]}'], statuses: ["finished"] };
    await runCli(["judge", "--acceptance", "界面可用", "--trace", TRACE_ID, "--session", "judge-1"], makeRunner(calls));
    const content = calls.sendMessage[0]!.content;
    assert.ok(content.includes("界面可用"), "消息含验收标准");
    assert.ok(content.includes(TRACE_ID), "消息含 trace id（分析输出内）");
    assert.ok(content.includes("trace 分析"), "消息含 trace 证据章节");
    assert.ok(content.includes("越权"), "消息含越权纪律段");
    assert.ok(!content.includes("事件流"), "消息不含事件流（A 方案 trace 唯一）");
  });

  // ---- 命令：超大 trace 证据注入截断（审查 🟡-2，handler 集成——真实 exec mytiny-trace） ----
  test("judge：超大 trace 证据注入截断（消息含截断提示，不含全量）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ['{"verdict":"pass","summary":"","evidence":[],"missing":[]}'], statuses: ["finished"] };
    await runCli(["judge", "--acceptance", "x", "--trace", BIG_TRACE_ID, "--session", "j1"], makeRunner(calls));
    const content = calls.sendMessage[0]!.content;
    assert.ok(content.includes("...(截断，trace 过大仅注入摘要)"), "消息含截断提示");
    assert.ok(!content.includes(BIG_ATTRS_PAYLOAD), "不注入完整大 trace 内容（截断生效）");
  });

  // ---- 命令：MALFORMED ----
  test("judge：verdict 非 JSON → ERR_JUDGE_VERDICT_MALFORMED", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ["我没法验证（无证据）"], statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_VERDICT_MALFORMED");
  });

  test("judge：verdict 非枚举（verdict=maybe）→ ERR_JUDGE_VERDICT_MALFORMED", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ['{"verdict":"maybe"}'], statuses: ["finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1"], makeRunner(calls));
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_VERDICT_MALFORMED");
  });

  // ---- 命令：超时 ----
  test("judge：状态一直 running → ERR_JUDGE_TIMEOUT", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: [""], statuses: ["running", "running", "running"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1", "--timeout", "1"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_TIMEOUT");
  });

  // ---- 命令：轮询终态非 finished 提前返回 ----
  test("judge：judge 状态 error → 提前返回 ERR_JUDGE_TIMEOUT（不空等满 timeout）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: [""], statuses: ["error"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1", "--timeout", "60"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_TIMEOUT");
    assert.ok(out.message.includes("error"), "消息带终态状态");
  });

  // 冒烟实测（plan 21）：spawn 后消息处理前状态短暂 idle——非终态，不得提前返回
  test("judge：idle + finalResponse 空 → 继续轮询不提前返回（直到 finished）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ["", "", "", '{"verdict":"pass","summary":"","evidence":[],"missing":[]}'], statuses: ["idle", "idle", "running", "finished"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1", "--timeout", "10"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    assert.equal(JSON.parse(res.out).data.verdict.verdict, "pass", "idle 探测空 → 继续轮询到 finished 正常产出 verdict");
  });

  // 🟡-3 处置：服务器任务完成标 idle 而非 finished（verdict 已在 finalResponse）→ 探测非空即 break，不等满 timeout 误报
  test("judge：idle + finalResponse 非空 → 视为完成 break（不等满 timeout）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: ['{"verdict":"pass","summary":"","evidence":[],"missing":[]}'], statuses: ["idle"] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", TRACE_ID, "--session", "j1", "--timeout", "5"], makeRunner(calls));
    assert.equal(res.exitCode, 0, res.out);
    assert.equal(JSON.parse(res.out).data.verdict.verdict, "pass", "idle 探测 finalResponse 非空 → break 出 verdict");
  });

  // ---- 命令：trace 证据不可用（A 方案：失败不降级注入路径） ----
  test("judge：trace 不存在 → ERR_JUDGE_TRACE_UNAVAILABLE（不降级注入路径）", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: [""], statuses: [] };
    const res = await runCli(["judge", "--acceptance", "x", "--trace", "judge-test-does-not-exist", "--session", "j1"], makeRunner(calls));
    assert.equal(res.exitCode, 1);
    const out = JSON.parse(res.out);
    assert.equal(out.code, "ERR_JUDGE_TRACE_UNAVAILABLE");
    assert.equal(calls.sendMessage.length, 0, "证据不可用不发消息（不降级注入路径）");
  });

  // ---- 命令：参数校验 ----
  test("judge：缺 --acceptance → ERR_MISSING_JUDGE_ACCEPTANCE", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: [""], statuses: [] };
    const res = await runCli(["judge", "--trace", TRACE_ID], makeRunner(calls));
    assert.equal(JSON.parse(res.out).code, "ERR_MISSING_JUDGE_ACCEPTANCE");
  });

  test("judge：缺 --trace → ERR_MISSING_JUDGE_TRACE", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: [""], statuses: [] };
    const res = await runCli(["judge", "--acceptance", "x"], makeRunner(calls));
    assert.equal(JSON.parse(res.out).code, "ERR_MISSING_JUDGE_TRACE");
  });

  // ---- help --json 契约 ----
  test("help --json：judge required=[acceptance,trace] + 无 brain-session/events-limit", async () => {
    const calls: FakeCalls = { newSession: 0, sendMessage: [], finalResponse: [""], statuses: [] };
    const res = await runCli(["help", "--json"], makeRunner(calls));
    assert.equal(res.exitCode, 0);
    const help = JSON.parse(res.out);
    const judge = help.commands.find((c: { name: string }) => c.name === "judge");
    assert.ok(judge, "help 含 judge 命令");
    assert.ok(judge.params.properties["acceptance"], "judge 参数含 acceptance");
    assert.ok(judge.params.properties["trace"], "judge 参数含 trace");
    assert.ok(!judge.params.properties["brain-session"], "无 brain-session（A 方案移除）");
    assert.ok(!judge.params.properties["events-limit"], "无 events-limit（A 方案移除）");
    assert.deepEqual(judge.params.required, ["acceptance", "trace"]);
  });

  try {
    await Promise.all(tests);
  } finally {
    // 清理 fixture（只删自建文件，不动 .mypi/traces 其他数据）
    try {
      rmSync(traceFile, { force: true });
      rmSync(bigTraceFile, { force: true });
    } catch {
      // 清理失败不阻塞结果
    }
  }
  console.log(`  judge: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`judge 测试失败 ${failed} 项`);
}
