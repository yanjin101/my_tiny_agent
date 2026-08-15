// =============================================================================
// 测试：e2e-mcp（主 agent 监督工具面——e2e_spawn/observe/intervene/result）
// 方式：直接调 handleCall + setClientFactory（mock client）——不经 MCP 协议层
// 覆盖：4 工具行为（spawn 普通会话注入启动 / observe 快照 / intervene 分发 / result 结论 + 复盘确认）
// 移植自参考源 openhand_service/tools/e2e-mcp.test.ts（参考源 = MYPI_REF）：
//   - SKILL.md 模板内联适配（objective 断言"闭环流程"——模板常量含该字样）
//   - 默认 workDir 断言泛化（参考源 endsWith("mypi") 硬编码项目名 → 通用非空）
//   - 显式 workDir 测试数据去盘符（D:/tmp/xyz → tmp/xyz，no-user-path）
//   - 测试执行改串行（{name, fn} 注册 + 末尾逐测试 await）
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createOpenHandsClient } from "../openhands-client/index.ts";
import type { ITransport, OpenHandsClient } from "../openhands-client/index.ts";
import {
  buildComputerUseGoalInstruction,
  buildThreeScreenWorkflow,
  COMPUTER_USE_USER_INTERACT_TEMPLATE,
  resolveThreeScreenNorm,
  THREE_SCREEN_NORM_DEFAULT,
} from "./computer-use-user-interact.ts";
import {
  brainStateDirNew,
  brainStateDirReuse,
  computeStopCascadeOk,
  handleCall,
  persistBrainSession,
  resolveStateDir,
  setClientFactory,
  setStateDir,
  TOOLS,
} from "./e2e-mcp.ts";

/** mock OpenHandsClient（记录调用）；factory 捕获 workDir（clientFactory(workDir) 注入）。
 *  壳状态默认：大脑 + 小脑都 paused（stop_goal 命令链第一轮核对即达成，无轮询等待）；
 *  残留场景测试覆写 list 返回 running 会话 + computeStopCascadeOk 纯函数断言。 */
function makeMockClient(): {
  client: OpenHandsClient;
  calls: string[];
  lastGoalObjective: string;
  lastGoalSessionMode: string;
  lastSentSessionId: string;
  lastSentMessage: string;
  lastSentRun: boolean | undefined;
  lastEventsSessionId: string;
  lastEventsLimit: number;
  lastWorkDir: string;
  lastStateDir: string | null;
  factory: (workDir: string, stateDir?: string) => OpenHandsClient;
} {
  const calls: string[] = [];
  let lastGoalObjective = "";
  let lastGoalSessionMode = "";
  let lastSentSessionId = "";
  let lastSentMessage = "";
  let lastSentRun: boolean | undefined = undefined;
  let lastEventsSessionId = "";
  let lastEventsLimit = 0;
  let lastWorkDir = "";
  let lastStateDir: string | null = null;
  const client = {
    run: async (opts: { instruction?: string; sessionMode?: string }) => {
      calls.push("run");
      lastGoalObjective = opts.instruction ?? "";
      lastGoalSessionMode = opts.sessionMode ?? "";
      return {
        version: 1,
        execution_status: "RUNNING",
        session_id: "mock-brain-1",
        workflow_ref: null,
        stage: null,
        checkpoint: null,
        escalation: null,
      };
    },    goalStop: async () => { calls.push("goalStop"); return { execution_status: "paused", session_id: "mock-brain-1" }; },
    goalResume: async () => { calls.push("goalResume"); return { status: "ok" }; },
    status: async () => ({ execution_status: "RUNNING", stage: "observe", session_id: "mock-brain-1" }),
    abort: async () => ({ status: "ok" }),
    resume: async () => ({ status: "ok" }),
    finish: async () => ({ status: "ok" }),
    result: async () => ({ response: '{"errHits":[]}' }),
    // 壳会话列表（stop_goal 命令链第 3 环状态核对——大脑 + 小脑默认全 paused）
    list: async () => [
      { sessionId: "mock-brain-1", executionStatus: "paused", title: null },
      { sessionId: "mock-cerebellum-1", executionStatus: "paused", title: null },
    ],
    sessionOps: {
      sendMessage: async (sessionId: string, content: string, opts?: { run?: boolean }) => {
        calls.push("sendMessage");
        lastSentSessionId = sessionId;
        lastSentMessage = content;
        lastSentRun = opts?.run;
        return { ok: true };
      },
      status: async (sessionId: string) => ({ sessionId, executionStatus: "paused", title: null }),
      events: async (sessionId: string, limit?: number) => {
        calls.push("events");
        lastEventsSessionId = sessionId;
        lastEventsLimit = limit ?? 0;
        return [{ type: "agent_message_chunk", text: "阶段汇报" }];
      },
    },
  } as unknown as OpenHandsClient;
  return {
    client,
    calls,
    get lastGoalObjective() { return lastGoalObjective; },
    get lastGoalSessionMode() { return lastGoalSessionMode; },
    get lastSentSessionId() { return lastSentSessionId; },
    get lastSentMessage() { return lastSentMessage; },
    get lastSentRun() { return lastSentRun; },
    get lastEventsSessionId() { return lastEventsSessionId; },
    get lastEventsLimit() { return lastEventsLimit; },
    factory: (workDir: string, stateDir?: string) => { lastWorkDir = workDir; lastStateDir = stateDir ?? null; return client; },
    get lastWorkDir() { return lastWorkDir; },
    get lastStateDir() { return lastStateDir; },
  };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  // stateDir 注入接缝（审查建议 8）：测试用临时目录（spawn 写 brain-session.json / abort·finish 删），
  // 不污染真实 ENV.stateDir；收尾 setStateDir(null) 恢复
  const testStateDir = mkdtempSync(join(tmpdir(), "e2e-mcp-test-"));
  setStateDir(testStateDir);

  console.log("\n📦 e2e-mcp（监督工具面）");

  test("工具面只含 e2e_*（无 cu_*/screen_*——约束工具面；plan 53 Step 16 加 e2e_steer 后 5→6）", () => {
    const names = TOOLS.map((t) => t.name);
    assert.deepEqual(names.sort(), ["e2e_events", "e2e_intervene", "e2e_observe", "e2e_result", "e2e_spawn", "e2e_steer"].sort());
    assert.ok(!names.some((n) => n.startsWith("cu_") || n.startsWith("screen_")), "无业务工具外露");
  });

  test("e2e_events → 消费壳事件 API（sessionOps.events，与前端观测页同源）+ goalId/limit 透传", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    const data = await handleCall("e2e_events", { goalId: "mock-brain-1", limit: 30 }) as Record<string, unknown>;
    assert.ok(mock.calls.includes("events"), "sessionOps.events 被调（壳事件 API 消费）");
    assert.equal(mock.lastEventsSessionId, "mock-brain-1", "goalId 透传 session_id");
    assert.equal(mock.lastEventsLimit, 30, "limit 透传");
    assert.equal(data.session_id, "mock-brain-1");
    assert.equal(data.count, 1);
    assert.ok(Array.isArray(data.events) && data.events.length === 1, "返回事件数组");
  });

  test("e2e_spawn → client.run 普通会话启动（instruction 含 goal + 验收 + 闭环协议，方案 C 弃官方 goal 循环）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_spawn", { goal: "检测 mermaid 渲染错误", acceptance: "errHits 非空" }) as Record<string, unknown>;
    assert.equal(data.session_id, "mock-brain-1");
    assert.equal(data.instruction_ok, true);
    assert.ok(mock.calls.includes("run"), "client.run 被调（普通会话 + 注入初始指令，非官方 goal loop）");
    assert.ok(mock.lastGoalObjective.includes("检测 mermaid 渲染错误"), "instruction 含 goal");
    assert.ok(mock.lastGoalObjective.includes("errHits 非空"), "instruction 含验收标准");
    assert.ok(mock.lastGoalObjective.includes("闭环流程"), "instruction 含闭环协议（内联模板）");
    assert.equal(mock.lastGoalSessionMode, "default", "大脑会话传 sessionMode=default（plan 35 per-run 注入——Bash 门控）");
  });

  test("e2e_spawn objective 闭环段为事件驱动语义（hook 注入后决策 + cu_act 单动作下发，非 observe 轮询）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(mock.lastGoalObjective.includes("被注入后决策"), "objective 闭环段为被注入后决策（hook 事件驱动）");
    assert.ok(mock.lastGoalObjective.includes("cu_act"), "objective 指明 cu_act 单动作下发（非 workflow 全文）");
    assert.ok(mock.lastGoalObjective.includes('cu_status {command:"trace"}'), "objective 指明 cu_status trace 回溯（plan 66：旧 cu_trace 并入 cu_status command）");
    assert.ok(mock.lastGoalObjective.includes("hook 事件驱动"), "objective 提及 hook 事件驱动（替代轮询）");
    assert.ok(!mock.lastGoalObjective.includes("长轮询（after 游标"), "objective 不再指示大脑 cu_get_events 长轮询 observe（决策由 hook 注入驱动）");
    assert.ok(mock.lastGoalObjective.includes("结论由你自主判断并输出"), "objective 指明结论由大脑自主判断输出（唯一决策者，不依赖外部验收）");
    assert.ok(mock.lastGoalObjective.includes("禁止 sleep 阻塞轮询"), "objective 纪律禁 sleep 阻塞（等待由 hook 驱动）");
  });

  test("e2e_spawn objective 含 [AWAIT_CEREBELLUM] 硬纪律（Step 13——每个 cu_act 下发后立即结束本轮 run()，等待注入唤醒）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(mock.lastGoalObjective.includes("[AWAIT_CEREBELLUM]"), "objective 含 [AWAIT_CEREBELLUM] 硬纪律标记");
    assert.ok(mock.lastGoalObjective.includes("已下发动作"), "objective 指明下发后以 [AWAIT_CEREBELLUM] 行结束本轮（plan 66 去'第 N 步'——小脑无状态）");
    assert.ok(mock.lastGoalObjective.includes("结束本轮 run()"), "objective 指明下发后立即结束本轮 run()（不等推理）");
    assert.ok(mock.lastGoalObjective.includes("禁止"), "objective 指明下发后禁止继续调用工具/推理下一步");
    assert.ok(mock.lastGoalObjective.includes("(No response from ACP server)"), "objective 含原因一句话（busy 打断实测空完成）");
    // 纪律节同步（硬纪律在【纪律（违反即失败）】段有对应条目，违反即失败）
    assert.ok(mock.lastGoalObjective.includes("不结束本轮 → hook 注入打断推理 → 会话死亡"), "纪律节含对应硬纪律（违反即失败）");
  });

  test("e2e_spawn → 大脑会话状态落盘（brain-session.json——hook 注入大脑的会话 id 来源，写入注入 stateDir）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    const file = join(resolveStateDir(), "brain-session.json");
    assert.ok(existsSync(file), `spawn 成功写入注入 stateDir 的 brain-session.json（${file}）`);
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as { sessionId: string; at: string; phase: string; ready: boolean };
    assert.equal(parsed.sessionId, "mock-brain-1", "状态文件 sessionId = spawn 大脑会话");
    assert.ok(typeof parsed.at === "string" && parsed.at.length > 0, "状态文件含时间戳 at");
    assert.equal(parsed.phase, "环境准备", "状态文件 phase 初始态 = 环境准备（plan 66 决策 3/6——确定性工程写，大脑不自报）");
    assert.equal(parsed.ready, false, "状态文件 ready 初始态 = false");
  });

  test("persistBrainSession 纯函数：写 {sessionId, at, phase: 环境准备, ready: false} 到指定目录（跨服务共享文件解耦）", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-brain-session-"));
    persistBrainSession(dir, "brain-x");
    const parsed = JSON.parse(readFileSync(join(dir, "brain-session.json"), "utf-8")) as { sessionId: string; at: string; phase: string; ready: boolean };
    assert.equal(parsed.sessionId, "brain-x");
    assert.ok(typeof parsed.at === "string" && parsed.at.length > 0, "含 at 时间戳");
    assert.equal(parsed.phase, "环境准备", "phase 初始态 = 环境准备");
    assert.equal(parsed.ready, false, "ready 初始态 = false");
  });

  test("e2e_spawn objective 含「环境准备（三分屏）」段（约束 3：大脑闭环第一义务——可执行语义）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(mock.lastGoalObjective.includes("三分屏"), "objective 含三分屏字样（约束 3 模板断言）");
    assert.ok(mock.lastGoalObjective.includes("环境准备（第一义务"), "objective 含环境准备段（第一义务）");
    assert.ok(mock.lastGoalObjective.includes("env.md"), "objective 提及 env.md（hook 注入通道）");
    assert.ok(mock.lastGoalObjective.includes("拆原子步骤逐个 cu_act/cu_observe 下发"), "objective 指明搭屏 = 大脑拆原子步骤逐个 cu_act/cu_observe 下发（可执行语义，Step 12；plan 66 command 分发器）");
    assert.ok(!mock.lastGoalObjective.includes("cu_run"), "objective 不再引用 cu_run（Step 12 删除——唯一下发通道 cu_act）");
    assert.ok(mock.lastGoalObjective.includes("归一化坐标"), "objective 含归一化坐标（搭屏坐标机制）");
    assert.ok(mock.lastGoalObjective.includes("停止收尾指令"), "objective 收尾协议含停止分支（被叫停：复盘 + finish）");
    assert.ok(!mock.lastGoalObjective.includes("先停小脑"), "objective 收尾协议不再停小脑（Step 15：小脑确定性执行不再 run——cu_abort/cu_cleanup 工具已删）");
    assert.ok(mock.lastGoalObjective.includes("闭环流程"), "环境准备段不破坏闭环协议（闭环流程字样保留）");
  });

  test("e2e_spawn 默认 workDir = 项目根；显式 workDir 覆盖", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(mock.lastWorkDir.length > 0, `workDir 非空（实际 ${mock.lastWorkDir}）`);
    // 显式 workDir 覆盖
    const mock2 = makeMockClient();
    setClientFactory(mock2.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空", workDir: "tmp/xyz" });
    assert.equal(mock2.lastWorkDir, "tmp/xyz");
  });

  test("e2e_spawn 缺 goal/acceptance → 拒绝", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await assert.rejects(
      () => handleCall("e2e_spawn", {}),
      /goal 与 acceptance 必填/,
    );
  });

  test("e2e_observe → client.status 快照", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_observe", {}) as Record<string, unknown>;
    assert.equal((data.status as { execution_status: string }).execution_status, "RUNNING");
  });

  test("e2e_intervene abort → client.abort 分发", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_intervene", { action: "abort" }) as Record<string, unknown>;
    assert.equal(data.action, "abort");
    assert.equal((data.result as { status: string }).status, "ok");
  });

  test("e2e_steer → injectBrainMessage run=false 入队（{ queued: true }——不唤醒不打断，pit90；不进 brain_link hook 队列）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    const data = await handleCall("e2e_steer", { content: "布局纠偏：先看左侧窗口" }) as Record<string, unknown>;
    assert.deepEqual(data, { queued: true }, "入队立即返回 { queued: true }（不阻塞不轮询不打断）");
    assert.ok(mock.calls.includes("sendMessage"), "sendMessage 被调（入队）");
    assert.equal(mock.lastSentSessionId, "mock-brain-1", "注入大脑会话（resolveBrainClient 定位）");
    assert.equal(mock.lastSentMessage, "布局纠偏：先看左侧窗口", "content 透传（主 agent 纠偏消息）");
    assert.equal(mock.lastSentRun, false, "run=false 纯入队（不触发 run——不打断大脑当前轮）");
  });

  test("e2e_steer 显式 goalId → 指定会话（未 spawn 的 goalId → 拒绝）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    const data = await handleCall("e2e_steer", { goalId: "mock-brain-1", content: "x" }) as Record<string, unknown>;
    assert.deepEqual(data, { queued: true });
    assert.equal(mock.lastSentSessionId, "mock-brain-1", "goalId 指定会话");
    await assert.rejects(
      () => handleCall("e2e_steer", { goalId: "unknown-session", content: "x" }),
      /未知 goalId/,
    );
  });

  test("e2e_steer 缺 content → 拒绝；未 spawn（无会话）→ 拒绝", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await assert.rejects(
      () => handleCall("e2e_steer", {}),
      /content 必填/,
    );
    await assert.rejects(
      () => handleCall("e2e_steer", { content: "" }),
      /content 必填/,
    );
    // 未 spawn → 无 Map 会话 → 拒绝（e2e_events 同语义）
    const mock2 = makeMockClient();
    setClientFactory(mock2.factory);
    await assert.rejects(
      () => handleCall("e2e_steer", { content: "x" }),
      /无可用会话/,
    );
  });

  test("e2e_steer 与 e2e_intervene 边界（语义独立）：steer 入队不触发 stop 命令链（不调 goalStop）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    await handleCall("e2e_steer", { content: "继续执行" });
    assert.ok(!mock.calls.includes("goalStop"), "steer 不调 goalStop（纠偏 ≠ 终止——intervene=终止/steer=纠偏）");
  });

  test("e2e_intervene stop_goal（命令链）→ goalStop + 注入停止收尾指令 + 状态核对 ok", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_intervene", { action: "stop_goal" }) as Record<string, unknown>;
    assert.equal(data.action, "stop_goal");
    assert.ok(mock.calls.includes("goalStop"), "官方 goal stop 被调（命令链第 1 环）");
    assert.ok(mock.calls.includes("sendMessage"), "注入停止收尾指令（命令链第 2 环）");
    assert.equal(mock.lastSentSessionId, "mock-brain-1", "指令注入大脑会话（e2e-mcp 只注入指令 + 核对状态，不越级）");
    assert.ok(String(mock.lastSentMessage).includes("停止收尾"), "指令为「停止收尾」");
    assert.ok(String(mock.lastSentMessage).includes("复盘"), "指令含复盘沉淀语义（Step 15 后收尾协议 = 复盘 + finish，无停小脑）");
    // 状态核对（命令链第 3 环）：大脑 + 小脑全 paused → ok
    const result = data as {
      brain: { session_id: string; execution_status: string };
      cerebellum: { session_id: string | null; execution_status: string | null };
      ok: boolean;
    };
    assert.equal(result.ok, true, "大脑+小脑全 paused → ok");
    assert.equal(result.brain.session_id, "mock-brain-1");
    assert.equal(result.brain.execution_status, "paused");
    assert.equal(result.cerebellum.session_id, "mock-cerebellum-1", "小脑 = 壳会话列表非大脑会话");
    assert.equal(result.cerebellum.execution_status, "paused");
  });

  test("computeStopCascadeOk 纯函数——小脑残留 running → 不 ok（停彻底程序保障）", () => {
    // 大脑 paused + 小脑仍 running → 残留，不谎报 ok
    assert.equal(
      computeStopCascadeOk("paused", [{ sessionId: "mock-cerebellum-1", executionStatus: "running" }]),
      false,
      "小脑 running 残留 → ok=false",
    );
    // 全部 stopped（含无小脑——others 空）→ ok
    assert.equal(
      computeStopCascadeOk("paused", [{ sessionId: "mock-cerebellum-1", executionStatus: "finished" }]),
      true,
      "小脑 finished → ok",
    );
    assert.equal(computeStopCascadeOk("paused", []), true, "无小脑 → 大脑停即 ok");
    assert.equal(computeStopCascadeOk("finished", []), true, "大脑 finished → ok");
    // 大脑未停 → 不 ok（无论小脑）
    assert.equal(
      computeStopCascadeOk("running", [{ sessionId: "mock-cerebellum-1", executionStatus: "paused" }]),
      false,
      "大脑仍 running → ok=false",
    );
  });

  test("e2e_intervene 未知 action → 拒绝", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await assert.rejects(
      () => handleCall("e2e_intervene", { action: "explode" }),
      /未知 action/,
    );
  });

  test("e2e_result → 官方结论 + errHits 确定性验收 + review_confirmed", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_result", {}) as Record<string, unknown>;
    assert.equal((data.conclusion as { response: string }).response, '{"errHits":[]}');
    assert.ok(Array.isArray(data.errHits), "errHits 数组");
    assert.equal(data.completed, false, "errHits 空 = 未完成");
    assert.equal(data.err_hits_parsed, true, "errHits 已解析（区分空数组与未解析）");
    assert.equal(typeof data.review_confirmed, "boolean");
  });

  test("e2e_result errHits 非空 → completed=true（程序判定完成，v2 核心）", async () => {
    const mock = makeMockClient();
    mock.client.result = async () => ({ response: '{"errHits":[{"type":"mermaid_parse_error","line":212}]}' }) as never;
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_result", {}) as Record<string, unknown>;
    assert.equal(data.completed, true, "errHits 非空 = 完成");
    assert.equal((data.errHits as unknown[]).length, 1);
    assert.equal(data.err_hits_parsed, true);
  });

  test("e2e_result 结论非 JSON → err_hits_parsed=false（判定缺失，不静默假完成）", async () => {
    const mock = makeMockClient();
    mock.client.result = async () => ({ response: "无法解析的纯文本结论" }) as never;
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_result", {}) as Record<string, unknown>;
    assert.equal(data.completed, false);
    assert.equal(data.err_hits_parsed, false, "非 JSON 结论 = 判定缺失，不是 errHits 空");
  });

  test("e2e_intervene finish（带 reason）→ client.finish 分发", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    const data = await handleCall("e2e_intervene", { action: "finish", reason: "确证无法达成" }) as Record<string, unknown>;
    assert.equal(data.action, "finish");
    assert.equal((data.result as { status: string }).status, "ok");
  });

  test("e2e_intervene abort/finish → 删 brain-session.json（防 brain-session stale——goal 结束不向死会话注入）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    // spawn → 状态文件存在
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    const file = join(resolveStateDir(), "brain-session.json");
    assert.ok(existsSync(file), "spawn 后状态文件存在");
    // abort → 状态文件删除
    await handleCall("e2e_intervene", { action: "abort" });
    assert.ok(!existsSync(file), "abort 后状态文件被删（brain-link hook 不再向死会话注入）");
    // finish → 状态文件删除
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.ok(existsSync(file), "再次 spawn 后状态文件重建");
    await handleCall("e2e_intervene", { action: "finish", reason: "确证无法达成" });
    assert.ok(!existsSync(file), "finish 后状态文件被删");
  });

  test("e2e_spawn computer_use 类 goal → 注入 computer_use_user_interact 封装（搭屏步骤 + 归一化坐标）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "computer_use 打开 Excel 填写表格", acceptance: "errHits 非空" });
    assert.ok(mock.lastGoalObjective.includes("搭屏"), "含搭屏字样（搭屏前置段）");
    assert.ok(mock.lastGoalObjective.includes("归一化坐标"), "含归一化坐标（搭屏坐标机制）");
    assert.ok(mock.lastGoalObjective.includes('cu_observe {command:"list"}'), "含枚举窗口步骤（command 分发器简短名——screen_* 全名不外露）");
    assert.ok(mock.lastGoalObjective.includes('cu_act {command:"layout"'), "含三列平铺步骤");
    assert.ok(mock.lastGoalObjective.includes("三分屏就位"), "含回报三分屏就位");
    assert.ok(mock.lastGoalObjective.includes("computer_use 执行纪律"), "含 computer_use 执行纪律段");
    assert.ok(mock.lastGoalObjective.includes("闭环协议"), "含闭环协议引用段");
    assert.ok(mock.lastGoalObjective.includes("被注入后决策"), "闭环引用段为事件驱动语义（hook 注入后决策）");
    assert.ok(mock.lastGoalObjective.includes("[AWAIT_CEREBELLUM]"), "搭屏/闭环段含 [AWAIT_CEREBELLUM] 纪律（Step 13——每步 cu_act 后立即结束本轮 run()）");
    assert.ok(mock.lastGoalObjective.includes("打开 Excel 填写表格"), "objective 含 goal");
    assert.ok(mock.lastGoalObjective.includes("errHits 非空"), "objective 含验收标准");
  });

  test("e2e_spawn 非 computer_use goal → 回退通用闭环协议（GOAL_INSTRUCTION_TEMPLATE 保留）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "检测 mermaid 渲染错误", acceptance: "errHits 非空" });
    assert.ok(mock.lastGoalObjective.includes("闭环流程"), "通用模板含闭环流程");
    assert.ok(mock.lastGoalObjective.includes("拆原子步骤逐个 cu_act/cu_observe 下发"), "通用模板环境准备段含搭屏原子步骤语义（Step 12——删 cu_run 后唯一通道；plan 66 command 分发器）");
    assert.ok(mock.lastGoalObjective.includes("环境准备"), "通用模板仍含环境准备段（约束 3）");
    assert.ok(!mock.lastGoalObjective.includes("版本：v1"), "非 computer_use 不注入完整搭屏步骤模板（版本块——computer_use_user_interact 专属）");
    assert.ok(!mock.lastGoalObjective.includes("computer_use 执行纪律"), "非 computer_use 不注入封装层执行纪律段（回退语义）");
  });

  // -------------------------------------------------------------------------
  // plan 63：e2e_spawn 双模式（reuse/new）——stateDir 唯一化（坑 100 根治）
  // -------------------------------------------------------------------------

  test("brainStateDirNew 每次调用目录唯一（时间戳+随机后缀——per-spawn 隔离）", () => {
    const a = brainStateDirNew();
    const b = brainStateDirNew();
    assert.notEqual(a, b, "两次调用目录不同（唯一性——per-spawn 新目录）");
    assert.ok(a.startsWith(`${resolveStateDir()}/e2e-mcp-brain/`), "new 目录在 e2e-mcp-brain 下（唯一子目录）");
    assert.ok(a.length > `${resolveStateDir()}/e2e-mcp-brain`.length, "new 目录深于固定目录（含时间戳+随机后缀）");
  });

  test("brainStateDirReuse 固定目录（两次调用相同——reuse 复用既有会话现状）", () => {
    assert.equal(brainStateDirReuse(), brainStateDirReuse(), "两次调用相同（固定）");
    assert.equal(brainStateDirReuse(), `${resolveStateDir()}/e2e-mcp-brain`, "固定路径 = {stateDir}/e2e-mcp-brain");
    assert.notEqual(brainStateDirReuse(), brainStateDirNew(), "reuse 固定目录 ≠ new 唯一目录");
  });

  test("e2e_spawn mode 路由：new → per-spawn 唯一 stateDir；缺省/reuse → 固定目录（坑 100 根治）", async () => {
    // mode: "new" → clientFactory 收到唯一目录（StateStore 空 → sessionNew 新建）
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空", mode: "new" });
    assert.ok(mock.lastStateDir !== null, "new 模式 clientFactory 收到 stateDir");
    assert.ok(String(mock.lastStateDir).startsWith(`${resolveStateDir()}/e2e-mcp-brain/`), "new 目录在 e2e-mcp-brain 唯一子目录下");
    assert.notEqual(String(mock.lastStateDir), brainStateDirReuse(), "new ≠ reuse 固定目录（唯一化生效）");
    // 缺省（无 mode）→ 固定目录（reuse 现状——行为零变化）
    const mock2 = makeMockClient();
    setClientFactory(mock2.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空" });
    assert.equal(mock2.lastStateDir, brainStateDirReuse(), "缺省 mode → 固定目录（reuse 现状）");
    // mode: "reuse" 显式 → 固定目录
    const mock3 = makeMockClient();
    setClientFactory(mock3.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空", mode: "reuse" });
    assert.equal(mock3.lastStateDir, brainStateDirReuse(), "mode=reuse → 固定目录");
    // 非法 mode → 显式 throw（审查 W1：防"静默降级 reuse"复现坑 100 污染）
    await assert.rejects(
      () => handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空", mode: "fresh" }),
      /mode 非法/,
      "mode 非法值 → throw（不静默降级 reuse）",
    );
  });

  test("new 模式：唯一 stateDir（StateStore 空）→ client.run 走 sessionNew（新建会话，非 sessionPrompt 复用）", async () => {
    // 真实 createOpenHandsClient + mock transport（断言 run 内 sessionNew 调用——机制验证：
    //   唯一目录读不到 engine.state → state 无 session_id → run 走 sessionNew 新建而非复用）
    const calls: string[] = [];
    const transport = {
      kind: "mock",
      sessionNew: async () => { calls.push("sessionNew"); return { sessionId: "fresh-brain" }; },
      sessionPrompt: async () => { calls.push("sessionPrompt"); return { ok: true }; },
      onEvent: () => {},
      close: async () => {},
    } as unknown as ITransport;
    const client = createOpenHandsClient({ dir: brainStateDirNew(), transport });
    const result = await client.run({ instruction: "g", sessionMode: "default" });
    assert.ok(calls.includes("sessionNew"), "唯一目录 StateStore 空 → run 走 sessionNew（新建会话）");
    assert.equal(result.session_id, "fresh-brain");
    assert.ok(calls.includes("sessionPrompt"), "sessionNew 后注入 prompt（会话第一轮唤醒）");
    assert.ok(calls.indexOf("sessionNew") < calls.indexOf("sessionPrompt"), "顺序：sessionNew → sessionPrompt");
  });

  test("reuse 模式：固定目录已有 session_id → client.run 走 sessionPrompt 复用（不改复用机制——问题只在 stateDir）", async () => {
    // 预写 engine.state（含 session_id）到固定目录——模拟 reuse 现状（坑 100 的复用路径）
    const reuseDir = brainStateDirReuse();
    mkdirSync(reuseDir, { recursive: true });
    writeFileSync(
      join(reuseDir, "engine.state"),
      JSON.stringify({
        version: 1,
        execution_status: "idle",
        session_id: "old-brain",
        workflow_ref: null,
        stage: null,
        checkpoint: null,
        escalation: null,
        updated_at: new Date().toISOString(),
      }),
      "utf-8",
    );
    const calls: string[] = [];
    const transport = {
      kind: "mock",
      sessionNew: async () => { calls.push("sessionNew"); return { sessionId: "fresh-brain" }; },
      sessionPrompt: async () => { calls.push("sessionPrompt"); return { ok: true }; },
      onEvent: () => {},
      close: async () => {},
    } as unknown as ITransport;
    const client = createOpenHandsClient({ dir: reuseDir, transport });
    await client.run({ instruction: "g" });
    assert.ok(calls.includes("sessionPrompt"), "有 session_id → sessionPrompt（复用既有会话）");
    assert.ok(!calls.includes("sessionNew"), "复用路径不新建（commands.ts 复用逻辑未改——问题在 stateDir 固定）");
  });

  test("persistBrainSession 共享路径不变（new 模式 spawn 仍写 {stateDir}/brain-session.json——brain-link hook 固定读）", async () => {
    const mock = makeMockClient();
    setClientFactory(mock.factory);
    await handleCall("e2e_spawn", { goal: "g", acceptance: "errHits 非空", mode: "new" });
    const sharedFile = join(resolveStateDir(), "brain-session.json");
    assert.ok(existsSync(sharedFile), "new 模式 spawn 后共享 brain-session.json 仍在（固定路径）");
    const parsed = JSON.parse(readFileSync(sharedFile, "utf-8")) as { sessionId: string; phase: string; ready: boolean };
    assert.equal(parsed.sessionId, "mock-brain-1", "共享文件 sessionId = 本次 spawn 大脑会话");
    assert.equal(parsed.phase, "环境准备", "共享文件 phase 初始态 = 环境准备（new 模式同样写初始态）");
    assert.equal(parsed.ready, false, "共享文件 ready 初始态 = false");
    // 唯一化的是 client 的 stateDir（engine.state 所在），不是共享 brain-session.json——路径不含唯一后缀
    assert.ok(!sharedFile.includes("/e2e-mcp-brain/"), "共享路径不含 e2e-mcp-brain/ 唯一子目录（非唯一化对象）");
  });

  // -------------------------------------------------------------------------
  // computer-use-user-interact build 函数单测（占位符替换 + 归一化 env 解析 + 默认值）
  // -------------------------------------------------------------------------

  test("buildComputerUseGoalInstruction 占位符替换（goal/acceptance/搭屏步骤嵌入）", () => {
    const ins = buildComputerUseGoalInstruction("打开计算器", "errHits 非空", THREE_SCREEN_NORM_DEFAULT);
    assert.ok(ins.includes("打开计算器"), "goal 占位符替换");
    assert.ok(ins.includes("errHits 非空"), "验收标准占位符替换");
    assert.ok(ins.includes("搭屏步骤"), "搭屏步骤嵌入（占位符 <搭屏步骤>）");
    assert.ok(ins.includes("版本：v2"), "步骤模板版本块（doc-completeness——plan 66 改造后 v2）");
    assert.ok(ins.includes("变更历史"), "步骤模板变更历史");
    assert.ok(!ins.includes("<goal>") && !ins.includes("<验收标准>") && !ins.includes("<搭屏步骤>"), "占位符全部替换，无残留");
  });

  test("buildThreeScreenWorkflow 默认归一化（1/4 1/4 1/2）嵌入 + 搭屏步骤齐全（command 分发器简短名——plan 66）", () => {
    const wf = buildThreeScreenWorkflow();
    assert.ok(wf.includes("norm_left=0.25 norm_mid=0.25"), "默认 norm_left/norm_mid = 0.25（1/4）");
    assert.ok(wf.includes("剩余 0.5"), "默认右列 = 0.5（1/2）");
    assert.ok(wf.includes('cu_observe {command:"list"}'), "步骤 1 枚举窗口（简短感知名，非 screen_windows_list）");
    assert.ok(wf.includes('cu_act {command:"click"'), "步骤 2 缺失窗口启动");
    assert.ok(wf.includes('cu_act {command:"layout"'), "步骤 3 三列平铺");
    assert.ok(wf.includes('cu_observe {command:"perceive"}'), "步骤 4 全屏确认");
    assert.ok(wf.includes("三分屏就位"), "步骤 5 回报三分屏就位");
    assert.ok(wf.includes("不临场判断"), "布局失效恢复：重调不临场判断");
    assert.ok(!wf.includes("screen_windows_list") && !wf.includes("screen_layout_windows"), "不露 screen_* 全名（command 分发器——简短名外露，引擎零改动）");
  });

  test("buildThreeScreenWorkflow env OH_THREE_SCREEN_NORM 覆盖归一化（0.3,0.3,0.4）", () => {
    const old = process.env.OH_THREE_SCREEN_NORM;
    process.env.OH_THREE_SCREEN_NORM = "0.3,0.3,0.4";
    try {
      const wf = buildThreeScreenWorkflow();
      assert.ok(wf.includes("norm_left=0.3 norm_mid=0.3"), "env 覆盖 norm_left/norm_mid");
      assert.ok(wf.includes("剩余 0.4"), "env 覆盖右列");
    } finally {
      if (old === undefined) delete process.env.OH_THREE_SCREEN_NORM;
      else process.env.OH_THREE_SCREEN_NORM = old;
    }
  });

  test("buildComputerUseGoalInstruction 显式 norm 参数优先于 env", () => {
    const old = process.env.OH_THREE_SCREEN_NORM;
    process.env.OH_THREE_SCREEN_NORM = "0.4,0.4,0.2";
    try {
      const ins = buildComputerUseGoalInstruction("g", "a", THREE_SCREEN_NORM_DEFAULT);
      assert.ok(ins.includes("norm_left=0.25"), "显式 norm 参数优先（env 0.4 被忽略）");
    } finally {
      if (old === undefined) delete process.env.OH_THREE_SCREEN_NORM;
      else process.env.OH_THREE_SCREEN_NORM = old;
    }
  });

  test("resolveThreeScreenNorm env 解析（合法/非法/缺失回退默认）", () => {
    assert.deepEqual(resolveThreeScreenNorm(undefined), THREE_SCREEN_NORM_DEFAULT, "缺失 → 默认");
    assert.deepEqual(resolveThreeScreenNorm("0.3,0.3,0.4"), { left: 0.3, mid: 0.3, right: 0.4 }, "合法解析");
    assert.deepEqual(resolveThreeScreenNorm("0.25,0.25,0.5"), THREE_SCREEN_NORM_DEFAULT, "默认值等价");
    assert.deepEqual(resolveThreeScreenNorm("0.1,0.2"), THREE_SCREEN_NORM_DEFAULT, "不足 3 值 → 默认");
    assert.deepEqual(resolveThreeScreenNorm("abc"), THREE_SCREEN_NORM_DEFAULT, "非数字 → 默认");
    assert.deepEqual(resolveThreeScreenNorm("1.5,0.2,0.3"), THREE_SCREEN_NORM_DEFAULT, "越界(>1) → 默认");
    assert.deepEqual(resolveThreeScreenNorm(""), THREE_SCREEN_NORM_DEFAULT, "空串 → 默认");
    assert.deepEqual(THREE_SCREEN_NORM_DEFAULT, { left: 0.25, mid: 0.25, right: 0.5 }, "默认常量 1/4 1/4 1/2");
  });

  test("COMPUTER_USE_USER_INTERACT_TEMPLATE 常量结构（搭屏前置 + 执行纪律 + 闭环引用，不内联闭环协议全文）", () => {
    assert.ok(COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("第一义务：搭屏前置"), "搭屏前置段");
    assert.ok(COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("computer_use 执行纪律"), "执行纪律段");
    assert.ok(COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("闭环协议（引用"), "闭环协议引用段");
    assert.ok(COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("禁 bash 捷径"), "禁 bash 捷径纪律");
    assert.ok(COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("不临场判断"), "布局失效重调不临场判断");
    assert.ok(COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("[AWAIT_CEREBELLUM]"), "搭屏/闭环段含 [AWAIT_CEREBELLUM] 纪律（Step 13——每步 cu_act 后立即结束本轮 run()）");
    // 引用语义：不含通用闭环协议的逐条展开（如"长轮询（after 游标"——GOAL_INSTRUCTION_TEMPLATE 专属细节）
    assert.ok(!COMPUTER_USE_USER_INTERACT_TEMPLATE.includes("after 游标"), "不内联通用闭环协议实现细节（引用非复制）");
  });

  // 顺序执行（真正串行——沿用 computer-use 修复判定：立即入队会交错，防全局状态竞态）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  // 恢复 stateDir（注入接缝收尾——防残留影响后续测试/用例）
  setStateDir(null);

  console.log(`  e2e-mcp: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`e2e-mcp: ${failed} failed`);
}
