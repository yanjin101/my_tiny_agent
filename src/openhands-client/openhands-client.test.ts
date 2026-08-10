// =============================================================================
// 测试：openhands-client（状态机/相位机/Fact 日志/快照/审批/命令流/事件流）
// 闭环验证覆盖 plan 全部原始目标：
//   1 状态机 8 态转换合法/非法（spec §3.2 全部边 + 扩展边 + DELETING）
//   2 相位机 resuming 禁 commit/effect/signal（design §5.4.3）
//   3 持久化双轨：Fact 日志可回放 + 快照 autosave（design §5.4.2）
//   4 命令流：8 命令验证→commit→Transport 副作用→写回声（design §4/§5.4.4）
//   5 审批决策器：白名单/拒绝/升级三路（design §9.1）
//   6 事件流：engine.* 投影 + Signal 不落盘（design §7）+ escalate 提取（§8.3）
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ApprovalPolicy } from "./approval.ts";
import { OpenHandsClient } from "./commands.ts";
import { FactLog } from "./fact-log.ts";
import { PhaseError, PhaseGuard } from "./phase.ts";
import { StateStore } from "./state.ts";
import {
  canTransition,
  StateMachineError,
  validateTransition,
} from "./state-machine.ts";
import { InMemoryTransport, type InMemoryTransportOptions } from "./transport.ts";
import { Status, initialSnapshot } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve().then(fn).then(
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

  console.log("\n📦 openhands-client");

  const tmp = mkdtempSync(join(tmpdir(), "openhands-client-"));
  const dir = join(tmp, ".run");
  const makeTransport = (opts?: InMemoryTransportOptions) => {
    const t = new InMemoryTransport(opts);
    return t;
  };
  // 每个 client 独立子目录（状态/Fact 不串扰——快照 autosave 共享会污染后续测试）
  let testDirCounter = 0;
  const makeClient = (t: InMemoryTransport) => {
    testDirCounter += 1;
    const cdir = join(tmp, `t${testDirCounter}`);
    const client = new OpenHandsClient({
      dir: cdir,
      transport: t,
      workflowRef: "workflow.md",
    });
    return { client, dir: cdir };
  };

  // ---------------------------------------------------------------------------
  // 1. 状态机：转换表（spec §3.2）
  // ---------------------------------------------------------------------------

  test("状态机：合法转换矩阵", () => {
    assert.ok(canTransition(Status.IDLE, Status.RUNNING), "IDLE→RUNNING");
    assert.ok(canTransition(Status.PAUSED, Status.RUNNING), "PAUSED→RUNNING");
    assert.ok(canTransition(Status.ERROR, Status.RUNNING), "ERROR→RUNNING");
    assert.ok(canTransition(Status.STUCK, Status.RUNNING), "STUCK→RUNNING");
    assert.ok(canTransition(Status.RUNNING, Status.FINISHED), "RUNNING→FINISHED");
    assert.ok(canTransition(Status.RUNNING, Status.WAITING), "RUNNING→WAITING");
    assert.ok(canTransition(Status.RUNNING, Status.STUCK), "RUNNING→STUCK");
    assert.ok(canTransition(Status.RUNNING, Status.ERROR), "RUNNING→ERROR");
    assert.ok(canTransition(Status.RUNNING, Status.PAUSED), "RUNNING→PAUSED");
    assert.ok(canTransition(Status.WAITING, Status.RUNNING), "WAITING→RUNNING（确认续跑）");
    assert.ok(canTransition(Status.FINISHED, Status.RUNNING), "FINISHED→RUNNING（Stop 拒绝）");
    assert.ok(canTransition(Status.FINISHED, Status.IDLE), "FINISHED→IDLE（新消息重置）");
    assert.ok(canTransition(Status.STUCK, Status.IDLE), "STUCK→IDLE（重置）");
    assert.ok(canTransition(Status.STUCK, Status.FINISHED), "STUCK→FINISHED（扩展边）");
    for (const st of [
      Status.IDLE,
      Status.RUNNING,
      Status.PAUSED,
      Status.WAITING,
      Status.FINISHED,
      Status.ERROR,
      Status.STUCK,
    ]) {
      assert.ok(canTransition(st, Status.DELETING), `${st}→DELETING（任意态删除窗口）`);
    }
  });

  test("状态机：非法转换抛错", () => {
    assert.throws(() => validateTransition(Status.IDLE, Status.PAUSED), StateMachineError);
    assert.throws(() => validateTransition(Status.IDLE, Status.FINISHED), StateMachineError);
    assert.throws(() => validateTransition(Status.PAUSED, Status.STUCK), StateMachineError);
    assert.throws(() => validateTransition(Status.DELETING, Status.IDLE), StateMachineError);
    assert.throws(() => validateTransition(Status.FINISHED, Status.WAITING), StateMachineError);
  });

  // ---------------------------------------------------------------------------
  // 2. 相位机（design §5.4.3）
  // ---------------------------------------------------------------------------

  test("相位机：resuming 期 commit/signal/effect 抛错，live 放行", () => {
    const guard = new PhaseGuard();
    assert.equal(guard.current, "resuming");
    assert.throws(() => guard.assertCanCommit(), PhaseError);
    assert.throws(() => guard.assertCanEmitSignal(), PhaseError);
    assert.throws(() => guard.assertCanRunEffect(), PhaseError);
    guard.enterLive();
    assert.equal(guard.current, "live");
    assert.doesNotThrow(() => guard.assertCanCommit());
    assert.doesNotThrow(() => guard.assertCanEmitSignal());
    assert.doesNotThrow(() => guard.assertCanRunEffect());
  });

  // ---------------------------------------------------------------------------
  // 3. 持久化双轨（design §5.4.2）
  // ---------------------------------------------------------------------------

  test("Fact 日志：append → readAll 一致 + seq 递增 + 重开续 seq", () => {
    const log = new FactLog({ dir });
    const f1 = log.append({ type: "state.transition", from: Status.IDLE, to: Status.RUNNING, at: "t" });
    const f2 = log.append({ type: "resume.instructed", instruction: "继续", at: "t" });
    assert.equal(f1.seq, 1);
    assert.equal(f2.seq, 2);
    const all = log.readAll();
    assert.equal(all.length, 2);
    assert.equal(all[0]!.seq, 1);
    assert.equal(all[1]!.type, "resume.instructed");
    // 重开（新实例）续 seq
    const log2 = new FactLog({ dir });
    const f3 = log2.append({ type: "output", status: "done", at: "t" });
    assert.equal(f3.seq, 3);
    assert.equal(log2.readFrom(2).length, 2);
  });

  test("快照：autosave → 重开 load 一致 + 初始状态", () => {
    const store = new StateStore({ dir });
    const init = store.get();
    assert.equal(init.execution_status, Status.IDLE);
    assert.equal(store.get().version, 1);
    store.update({ execution_status: Status.RUNNING, session_id: "mem-1" });
    const store2 = new StateStore({ dir });
    assert.equal(store2.get().execution_status, Status.RUNNING);
    assert.equal(store2.get().session_id, "mem-1");
    assert.ok(store2.get().updated_at.length > 0);
  });

  // ---------------------------------------------------------------------------
  // 4. 命令流（design §4 + §5.4.4）
  // ---------------------------------------------------------------------------

  test("命令流：run 全链路（IDLE→RUNNING + Fact 落盘 + Transport sessionNew）", async () => {
    const t = makeTransport();
    const { client, dir: cdir } = makeClient(t);
    const events: string[] = [];
    client.onEngine((ev) => events.push(ev.type));

    const st = await client.run({ workflowRef: "workflow.md" });
    assert.equal(st.execution_status, Status.RUNNING);
    assert.ok(st.session_id, "session_id 已分配");
    assert.equal(st.workflow_ref, "workflow.md");
    assert.ok(t.calls.some((c) => c.startsWith("sessionNew:")), "Transport 收到 sessionNew");
    assert.ok(t.calls.some((c) => c.startsWith("sessionPrompt:")), "Transport 收到 sessionPrompt");
    assert.ok(events.includes("engine.state"), "run 发 engine.state");

    // Fact 日志有 state.transition(IDLE→RUNNING)
    const facts = new FactLog({ dir: cdir }).readAll();
    assert.ok(
      facts.some((f) => f.type === "state.transition" && f.from === "idle" && f.to === "running"),
      "Fact 日志记录状态转换",
    );
  });

  test("命令流：run 复用会话（2026-08-10 决策变更——resetTaskState 保留 session_id，二次 run 复用同一 kimi 会话省 prefix cache）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    // 首次 run：无既有会话 → 新建
    const first = await client.run();
    assert.ok(first.session_id, "首次 run 分配 session_id");
    const firstId = first.session_id;
    assert.ok(t.calls.some((c) => c.startsWith("sessionNew:")), "首次走 sessionNew");

    // resetTaskState：任务状态归 IDLE，session_id 保留（复用前提）
    const reset = client.resetTaskState();
    assert.equal(reset.execution_status, Status.IDLE, "任务状态归 IDLE");
    assert.equal(reset.session_id, firstId, "session_id 保留（复用同一 kimi 会话）");

    // 第二次 run：复用既有会话（sessionPrompt 直接发，不再 sessionNew）
    const second = await client.run();
    assert.equal(second.session_id, firstId, "二次 run 复用同一会话 id");
    assert.equal(t.calls.filter((c) => c.startsWith("sessionNew:")).length, 1, "只新建一次（二次复用）");
    assert.ok(t.calls.some((c) => c.startsWith("sessionPrompt:") && c.includes(firstId!)), "复用走 sessionPrompt 到既有会话");
  });

  test("命令流：复用失败 → fallback sessionNew（会话失效不阻塞新 run）", async () => {
    // failPromptOnCall=2：第 1 次 prompt（首次 run 新建后）成功；第 2 次 prompt（run2 复用既有会话）失败
    const t = makeTransport({ failPromptOnCall: 2 });
    const { client } = makeClient(t);
    const first = await client.run();
    assert.ok(first.session_id, "首次 run 分配 session_id");
    const firstId = first.session_id;

    client.resetTaskState(); // IDLE + 保留 session_id（复用前提）

    // 二次 run：复用 sessionPrompt 失败（会话失效）→ fallback sessionNew + 成功 prompt
    const second = await client.run();
    assert.equal(second.execution_status, Status.RUNNING, "fallback 后进入 RUNNING");
    assert.notEqual(second.session_id, firstId, "复用失败 → 新会话（不留在失效会话）");
    assert.equal(t.calls.filter((c) => c.startsWith("sessionNew:")).length, 2, "fallback 新建第二次");
  });

  test("命令流：state_update(finished) 镜像 → RUNNING → FINISHED（client 级状态同步）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    const first = await client.run();
    assert.equal(client.status().execution_status, Status.RUNNING);
    const firstId = first.session_id;

    // 壳会话完成事件（agent-server 推送）→ client 状态机镜像
    t.emit({ kind: "state_update", status: "finished" });
    assert.equal(client.status().execution_status, Status.FINISHED, "镜像进 FINISHED");

    // 下轮 run：FINISHED → resetTaskState（IDLE，保留 session）→ 复用同会话
    const next = await client.run();
    assert.equal(next.execution_status, Status.RUNNING);
    assert.equal(next.session_id, firstId, "FINISHED 后 run 复用同一会话");
    assert.equal(t.calls.filter((c) => c.startsWith("sessionNew:")).length, 1, "全程只新建一次（镜像 + 复用）");
  });

  test("命令流：resetTaskState 在 WAITING 态清空 session_id（防复用死锁——壳会话阻塞在确认点）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    await client.run();
    const firstId = client.status().session_id;
    assert.ok(firstId, "run 后应有 session_id");

    // escalate → WAITING（壳会话有挂起确认）
    await client.escalate({ level: 2, reason: "需要人工确认", stage: "C" });
    assert.equal(client.status().execution_status, Status.WAITING);

    // WAITING 态 resetTaskState：任务归 IDLE，但 session_id 清空（防复用死锁）
    const reset = client.resetTaskState();
    assert.equal(reset.execution_status, Status.IDLE);
    assert.equal(reset.session_id, null, "WAITING 态清空 session_id——复用会排到挂起确认之后死锁");

    // 下轮 run：无 session_id → sessionNew（不复用阻塞会话）
    const next = await client.run();
    assert.ok(next.session_id, "新 run 有会话");
    assert.notEqual(next.session_id, firstId, "不复用 WAITING 阻塞会话");
    assert.equal(t.calls.filter((c) => c.startsWith("sessionNew:")).length, 2, "WAITING 后 run 新建会话");
  });

  test("命令流：非法状态命令报错（IDLE 不能 pause / abort）", async () => {
    const { client } = makeClient(makeTransport());
    await assert.rejects(() => client.pause(), /ERR_OPENHANDS_CLIENT_COMMAND/);
    await assert.rejects(() => client.abort(), /ERR_OPENHANDS_CLIENT_COMMAND/);
    await assert.rejects(() => client.resume(), /ERR_OPENHANDS_CLIENT_COMMAND/);
    await assert.rejects(() => client.confirm(), /ERR_OPENHANDS_CLIENT_COMMAND/);
  });

  test("命令流：run→pause→resume 全生命周期", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    await client.run();
    const paused = await client.pause();
    assert.equal(paused.execution_status, Status.PAUSED);
    assert.ok(t.calls.some((c) => c.startsWith("sessionCancel:")), "pause 走 sessionCancel");
    const resumed = await client.resume();
    assert.equal(resumed.execution_status, Status.RUNNING);
    assert.ok(t.calls.some((c) => c.startsWith("sessionResume:")), "resume 走 sessionResume");
  });

  test("命令流：escalate（消费方判定后驱动）→ WAITING → confirm 续跑", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    const upgrades: unknown[] = [];
    client.onEngine((ev) => {
      if (ev.type === "engine.upgrade") upgrades.push(ev);
    });
    await client.run();
    // 消费方 ToolStateTracker 解析小脑文本 → 判定升级 → 调用 client.escalate()（适配层只执行转换）
    const st = await client.escalate({
      level: 2,
      reason: "需要人工确认某处",
      stage: "C",
    });
    assert.equal(st.execution_status, Status.WAITING, "escalate → WAITING");
    assert.equal(st.escalation?.level, 2);
    assert.equal(upgrades.length, 1, "发 engine.upgrade");

    // confirm 续跑
    const confirmed = await client.confirm({ instruction: "继续" });
    assert.equal(confirmed.execution_status, Status.RUNNING);
    assert.equal(confirmed.escalation, null, "confirm 清 escalation");
  });

  test("命令流：no_progress 判定在消费方（ToolStateTracker 数 3 次）→ notifyStuck 驱动 STUCK", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    const upgrades: unknown[] = [];
    client.onEngine((ev) => {
      if (ev.type === "engine.upgrade") upgrades.push(ev);
    });
    await client.run();
    // 适配层透传 no_progress（含字段），判定在消费方——模拟 ToolStateTracker：数到 3 次后调用 client.notifyStuck()
    let streak = 0;
    client.onEngine((ev) => {
      if (ev.type === "engine.tool_call" && ev.status === "success") {
        streak += 1;
        if (streak === 3) {
          void client.notifyStuck("no_progress：连续 3 次感知内容相同（程序化检测，LLM 无法绕过）");
        }
      }
    });
    // 前两次 no_progress：透传，状态不变
    for (let i = 0; i < 2; i++) {
      t.emit({
        kind: "tool_call_terminal",
        tool_call_id: `tc-${i}`,
        tool_name: "mcp__plugin-computer-use_engine__screen_perceive",
        status: "success",
        no_progress: true,
      });
      assert.equal(client.status().execution_status, Status.RUNNING, "前 2 次不触发 STUCK");
    }
    // 第三次 → 消费方判定 → notifyStuck → STUCK + upgrade(level 1, STUCK)
    t.emit({
      kind: "tool_call_terminal",
      tool_call_id: "tc-2",
      tool_name: "mcp__plugin-computer-use_engine__screen_perceive",
      status: "success",
      no_progress: true,
    });
    // 等异步 notifyStuck 完成
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(client.status().execution_status, Status.STUCK, "连续 3 次 → STUCK");
    assert.equal(client.status().escalation?.level, 1);
    assert.equal(upgrades.length, 1, "发 engine.upgrade(level 1, STUCK)");
  });

  test("命令流：STUCK → finish（扩展边）记录中止原因", async () => {
    const t = makeTransport();
    const { client, dir: cdir } = makeClient(t);
    await client.run();
    // 消费方判定（ToolStateTracker 数 no_progress 3 次）→ notifyStuck 驱动 STUCK
    await client.notifyStuck("no_progress：连续 3 次感知内容相同");
    assert.equal(client.status().execution_status, Status.STUCK);
    const finished = await client.finish("滚动无效，放弃");
    assert.equal(finished.execution_status, Status.FINISHED, "STUCK→FINISHED（扩展边）");
    assert.equal(finished.checkpoint?.detail, "滚动无效，放弃", "记录中止原因到 checkpoint");
    const facts = new FactLog({ dir: cdir }).readAll();
    assert.ok(
      facts.some((f) => f.type === "state.transition" && f.from === "stuck" && f.to === "finished"),
      "Fact 日志记录扩展边",
    );
  });

  test("命令流：abort 重置（STUCK/WAITING → IDLE）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    await client.run();
    // 消费方判定（ToolStateTracker 解析 escalate）→ escalate 命令驱动 WAITING
    await client.escalate({ level: 3, reason: "搞不定" });
    assert.equal(client.status().execution_status, Status.WAITING);
    const aborted = await client.abort();
    assert.equal(aborted.execution_status, Status.IDLE);
    assert.equal(aborted.session_id, null, "abort 弃会话");
    assert.ok(t.calls.some((c) => c.startsWith("sessionCancel:")), "abort 走 sessionCancel");
  });

  test("命令流：WAITING → finish（自研决策边，卡点 2.2 拍板）", async () => {
    const t = makeTransport();
    const { client, dir: cdir } = makeClient(t);
    await client.run();
    // 消费方判定（ToolStateTracker 解析 escalate）→ escalate 命令驱动 WAITING（无 toolCallId——无在途确认请求，不调 reject）
    await client.escalate({ level: 2, reason: "workflow 岔路升级点" });
    assert.equal(client.status().execution_status, Status.WAITING);
    const beforeRejects = t.calls.filter((c) => c.startsWith("approvePermission:")).length;
    const finished = await client.finish("升级点中止");
    assert.equal(finished.execution_status, Status.FINISHED, "WAITING→FINISHED（自研决策边）");
    assert.equal(finished.checkpoint?.detail, "升级点中止");
    assert.equal(finished.escalation, null, "finish 清 escalation");
    // 无 toolCallId 的升级无在途确认 → 不调 approvePermission（拒绝挂起确认逻辑待 elicitation 落地后覆盖：
    //   request_permission 升级路径当前 escalateReasons 传空不可达，2.5c 方案 B 落地后有 toolCallId 输入）
    const rejectsAfter = t.calls.filter((c) => c.startsWith("approvePermission:")).length;
    assert.equal(rejectsAfter, beforeRejects, "无在途确认 → 不调 approvePermission");
    const facts = new FactLog({ dir: cdir }).readAll();
    assert.ok(
      facts.some((f) => f.type === "state.transition" && f.from === "waiting_for_confirmation" && f.to === "finished"),
      "Fact 日志记录 WAITING→FINISHED 边",
    );
  });

  test("命令流：fork / navigate（STUCK 第三张牌，卡点 2.4 提前）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    await client.run();
    const before = client.status().session_id;
    const forked = await client.fork();
    assert.notEqual(forked.session_id, before, "fork 切换会话到新副本（源会话保留在壳）");
    assert.ok(forked.session_id?.startsWith("mem-fork-"), "fork 返回新会话 id");
    assert.ok(t.calls.some((c) => c.startsWith("sessionFork:")), "fork 走 sessionFork");
    const st = await client.navigate("evt-1");
    assert.ok(
      t.calls.some((c) => c.startsWith('sessionNavigate:{"sessionId"') && c.includes('"eventId":"evt-1"')),
      "navigate 走 sessionNavigate",
    );
    assert.equal(st.execution_status, Status.RUNNING, "navigate 不改变状态（HEAD 回退后 resume 继续）");
    const withFrom = await client.fork({ fromEventId: "evt-2" });
    assert.ok(
      t.calls.some((c) => c.startsWith('sessionFork:') && c.includes('"fromEventId":"evt-2"')),
      "fork --from 传 fromEventId（事件切片）",
    );
    assert.equal(withFrom.execution_status, Status.RUNNING, "fork 不改变状态");
  });

  test("命令流：run 带小脑配置（快模型/yolo/工作目录/工具服务，卡点 2.5a/b）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    const st = await client.run({
      model: "deepseek/deepseek-v4-flash",
      sessionMode: "yolo",
      workDir: "/tmp/agent-workspace",
      mcpServers: { "screen-tools": { command: "node", args: ["entry.ts"] } },
    });
    assert.equal(st.execution_status, Status.RUNNING);
    const newCall = t.calls.find((c) => c.startsWith("sessionNew:"));
    assert.ok(newCall !== undefined, "有 sessionNew 调用");
    assert.ok(newCall!.includes('"agent":{"model":"deepseek/deepseek-v4-flash","sessionMode":"yolo"}'), "sessionNew 带小脑配置（快模型 + yolo）");
    assert.ok(newCall!.includes('"cwd":"/tmp/agent-workspace"'), "sessionNew 带工作目录（AGENTS.md 注入）");
    assert.ok(newCall!.includes('"mcpServers":{"screen-tools"'), "sessionNew 带工具服务转发");
  });

  test("命令流：cleanup 任意态 → 清残留 + 重置 IDLE（可接新任务）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    await client.run();
    const cleaned = await client.cleanup();
    assert.equal(cleaned.execution_status, Status.IDLE, "cleanup 后回 IDLE（DELETING 归壳，spec §3.1）");
    assert.ok(t.calls.includes("close"), "cleanup 关连接");
    assert.equal(cleaned.session_id, null);
    // cleanup 后可再 run（新会话）
    const again = await client.run();
    assert.equal(again.execution_status, Status.RUNNING);
  });

  test("命令流：status 读快照无副作用", async () => {
    const { client } = makeClient(makeTransport());
    const st = client.status();
    assert.equal(st.execution_status, Status.IDLE);
    assert.equal(st.version, 1);
  });

  test("命令流：run 后 Transport 失败 → 状态不转换（先副作用后提交）", async () => {
    const t = makeTransport({ failSessionNew: true });
    const { client } = makeClient(t);
    await assert.rejects(() => client.run(), /in-memory sessionNew failed/);
    assert.equal(client.status().execution_status, Status.IDLE, "Transport 失败不提交状态");
  });

  test("命令流：run 的 sessionPrompt 失败 → 清理孤儿会话（sessionCancel）", async () => {
    const t = new InMemoryTransport({ failPrompt: true });
    const { client } = makeClient(t);
    await assert.rejects(() => client.run(), /in-memory sessionPrompt failed/);
    assert.ok(
      t.calls.some((c) => c.startsWith("sessionCancel:")),
      "prompt 失败清理孤儿会话（run 是第一次，session_id 未保存）",
    );
    assert.equal(client.status().execution_status, Status.IDLE, "状态不提交");
  });

  // ---------------------------------------------------------------------------
  // 5. 审批决策器（design §9.1）
  // ---------------------------------------------------------------------------

  test("审批：白名单 approve_always / 非白 reject / escalate 三路", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: ["mcp__plugin-computer-use_engine__"] });
    assert.equal(
      (await policy.decide("mcp__plugin-computer-use_engine__screen_perceive")).kind,
      "approve_always",
    );
    assert.equal((await policy.decide("mcp__plugin-computer-use_engine__screen_click")).kind, "approve_always");
    assert.equal((await policy.decide("read")).kind, "reject");
    assert.equal(
      (await policy.decide("read", { escalateReasons: ["需要大脑确认"] })).kind,
      "escalate",
    );
    // 无白名单 = 全拒
    const strict = new ApprovalPolicy({ allowPrefixes: [] });
    assert.equal((await strict.decide("mcp__plugin-computer-use_engine__screen_perceive")).kind, "reject");
  });

  test("审批：request_permission 事件 → 透传 engine.request_permission（判定上移消费方，2026-08-08）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    await client.run();

    // 适配层透传：request_permission → engine.request_permission（消费方 ToolStateTracker 决策）
    const emitted: string[] = [];
    client.onEngine((e) => emitted.push(e.type));
    t.emit({
      kind: "request_permission",
      tool_call_id: "tc-1",
      tool_name: "mcp__plugin-computer-use_engine__screen_perceive",
    });
    assert.ok(
      emitted.includes("engine.request_permission"),
      "request_permission 透传为 engine.request_permission",
    );
    // 适配层不再自动 approve/reject（无 approvePermission 调用）
    assert.ok(
      !t.calls.some((c) => c.includes("approvePermission")),
      "适配层不自动审批",
    );
    assert.equal(client.status().execution_status, Status.RUNNING, "透传不改状态");
  });

  // ---------------------------------------------------------------------------
  // 6. 事件流（design §7）
  // ---------------------------------------------------------------------------

  test("Transport：sessionList 返回预置会话 + run 新增会话", async () => {
    const t = new InMemoryTransport({ preloadedSessions: ["mem-old-1"] });
    const list1 = await t.sessionList();
    assert.deepEqual(
      list1.map((s) => s.sessionId),
      ["mem-old-1"],
      "预置会话可枚举（模拟磁盘旧会话）",
    );
    const { client } = makeClient(t);
    await client.run();
    const list2 = await t.sessionList();
    assert.ok(list2.some((s) => s.sessionId === "mem-old-1"), "预置会话保留");
    assert.equal(list2.length, 2, "run 新增 1 个会话");
  });

  test("Transport：sessionList 无预置会话返回空列表", async () => {
    const t = new InMemoryTransport();
    const list = await t.sessionList();
    assert.deepEqual(list, []);
  });

  test("会话隔离（plan 20 🔴-1）：非被管会话事件被过滤（sessionOps 直通不污染状态机）", async () => {
    const t = makeTransport();
    const { client } = makeClient(t);
    const st = await client.run();
    const mine = st.session_id!;
    assert.ok(mine, "被管会话已建立");

    const emitted: string[] = [];
    client.onEngine((e) => emitted.push(e.type));

    // 非被管会话事件（judge 等 sessionOps 直通会话）→ 应被 handleTransportEvent 过滤
    t.emit({ kind: "tool_call_terminal", tool_call_id: "tc-j", tool_name: "bash", status: "success", sessionId: "judge-other" });
    t.emit({ kind: "state_update", status: "finished", sessionId: "judge-other" });
    assert.equal(emitted.filter((e) => e === "engine.tool_call").length, 0, "judge 会话工具事件不投影 engine.tool_call");
    assert.equal(client.status().execution_status, Status.RUNNING, "judge 会话 finished 不翻转被管会话状态");

    // 被管会话事件 → 正常投影
    t.emit({ kind: "tool_call_terminal", tool_call_id: "tc-m", tool_name: "screen_perceive", status: "success", sessionId: mine });
    assert.equal(emitted.filter((e) => e === "engine.tool_call").length, 1, "被管会话工具事件正常投影 engine.tool_call");

    // 无 sessionId 标签（InMemory/旧事件）→ 不过滤（兼容）
    t.emit({ kind: "agent_message_chunk", text: "hi" });
    assert.ok(emitted.includes("engine.agent_message"), "无标签事件兼容投影");
  });

  test("事件流：tool_call terminal → Fact 落盘 + engine.tool_call", async () => {
    const t = makeTransport();
    const { client, dir: cdir } = makeClient(t);
    const toolEvents: unknown[] = [];
    client.onEngine((ev) => {
      if (ev.type === "engine.tool_call") toolEvents.push(ev);
    });
    await client.run();
    t.emit({
      kind: "tool_call_terminal",
      tool_call_id: "tc-1",
      tool_name: "mcp__plugin-computer-use_engine__screen_perceive",
      status: "success",
      raw_output: "digest",
    });
    assert.equal(toolEvents.length, 1);
    const facts = new FactLog({ dir: cdir }).readAll();
    assert.ok(facts.some((f) => f.type === "tool_call" && f.tool_name.includes("screen_perceive")));
  });

  test("事件流：Signal 只发不落盘（usage/tool_progress）", async () => {
    const t = makeTransport();
    const { client, dir: cdir } = makeClient(t);
    const signals: string[] = [];
    client.onSignal((ev) => signals.push(ev.type));
    await client.run();
    t.emit({ kind: "usage", inputTokens: 10, outputTokens: 20 });
    t.emit({ kind: "tool_call_start", tool_call_id: "tc-1", tool_name: "x" });
    assert.deepEqual(signals, ["signal.usage", "signal.tool_progress"]);
    const facts = new FactLog({ dir: cdir }).readAll();
    assert.ok(
      !facts.some((f) => (f as { type: string }).type === "usage"),
      "usage 不落盘",
    );
  });

  test("快照初始状态 initialSnapshot", () => {
    const snap = initialSnapshot();
    assert.equal(snap.execution_status, "idle");
    assert.equal(snap.version, 1);
    assert.equal(snap.session_id, null);
  });

  // ---------------------------------------------------------------------------

  await Promise.all(tests);
  rmSync(tmp, { recursive: true, force: true });

  console.log(`  openhands-client: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}
