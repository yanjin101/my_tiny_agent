// =============================================================================
// src/openhands-tools/e2e-mcp.ts — 主 agent 观测工具面（e2e_spawn/observe/intervene/result）
// 移植自参考源 openhand_service/tools/e2e-mcp.ts（参考源 = MYPI_REF），适配：
//   - BRAIN_STATE_DIR / auditsDir 硬编码参考源 mcp_service 布局 → ENV 注入（no-user-path）
//   - SKILL.md 模板（参考源读 computer-use 模块外部资产）→ **内联泛化模板常量**
//     （去掉 computer-use 专属机制：screen_perceive/观测面板；保留通用闭环协议——
//     plan 35 约束 3 加回「环境准备（三分屏）」段；plan 36 改可执行语义：搭屏 =
//     cu_run 小脑执行搭屏 workflow（归一化坐标）+ 收尾协议停止分支；computer_use 类
//     goal 注入 computer_use_user_interact 封装层，GOAL_INSTRUCTION_TEMPLATE 保留
//     作非 computer_use 场景回退）
//   - 消除模块级 `let brainClient` 反模式（参考源自标"反模式边缘"）→ per-session keyed Map
// 形态：http 长驻 MCP（:8126，service 管理）——主 agent 只挂本 MCP（约束工具面：
//   看不到 cu_*/screen_*），e2e 工具内部封装官方 goal 端点（薄封装）+ 壳结论 +
//   errHits 确定性验收 + goal_memory 复盘确认。
// 职责（v2）：主 agent = 观测者（只和用户一起看进度，用户叫停才介入），
//   裁判职责抽离给官方 goal 循环 + errHits 确定性程序——本 MCP 是观测层，不承担裁判判断。
// =============================================================================

import { join } from "node:path";

import { buildComputerUseGoalInstruction } from "./computer-use-user-interact.ts";
import { createOpenHandsClient } from "../openhands-client/index.ts";
import { OpenHandsTransport } from "../openhands-client/index.ts";
import type { ConversationSummary, OpenHandsClient } from "../openhands-client/index.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { jsonSchemaToZodShape } from "./http-mcp.ts";
import { withTimeout } from "./timeout.ts";
import { ENV, type ClientFactory } from "./types.ts";

/** 大脑会话 state dir（当前单活跃会话语义——目录共享，靠 spawn 覆盖最近；per-session dir 隔离后续按需） */
const BRAIN_STATE_DIR = `${ENV.stateDir}/e2e-mcp-brain`;

/** 大脑会话 transport（连壳 + 挂 brain-link mcpConfig——大脑拿到 cu_* 工具面） */
function makeBrainTransport(workDir: string, mcpConfigJson: string | undefined): OpenHandsTransport {
  let mcpConfig: Record<string, unknown> | undefined;
  if (mcpConfigJson !== undefined && mcpConfigJson.length > 0) {
    try {
      mcpConfig = JSON.parse(mcpConfigJson) as Record<string, unknown>;
    } catch {
      process.stderr.write(`[e2e-mcp] 忽略非法 mcpConfig: ${mcpConfigJson}\n`);
    }
  }
  return new OpenHandsTransport({
    baseUrl: ENV.baseUrl,
    workspacePath: workDir,
    acpCommand: ["kimi", "acp"],
    ...(mcpConfig !== undefined ? { mcpConfig } : {}),
  });
}

/** 创建大脑会话 client（每次 e2e_spawn 新建——会话独立；observe/intervene 复用最近） */
function createBrainClient(workDir: string): OpenHandsClient {
  return createOpenHandsClient({
    dir: BRAIN_STATE_DIR,
    transport: makeBrainTransport(workDir, ENV.brainMcpConfig),
  });
}

// ---------------------------------------------------------------------------
// goal 指令模板（内联泛化——参考源读 computer-use SKILL.md 外部资产，本项目无此资产；
//   保留通用闭环协议骨架：执行→观察→沉淀→迭代，去 computer-use 专属机制：
//   三分屏观测面/screen_perceive/观测面板/mermaid 报错检测。占位符替换逻辑同参考源）
// 注意（约束 3，plan 35 + 36）：环境准备（三分屏）段——大脑闭环第一义务 = 确认 env.md
//   已注入 + 三分屏就位；plan 36 改可执行语义：搭屏 = cu_run 小脑执行搭屏 workflow
//   （归一化坐标），确认就位后进入任务闭环（无 bash 捷径——Bash 门控）；收尾协议加
//   停止分支（被叫停：先停小脑 → 复盘 → finish）。
// ---------------------------------------------------------------------------
const GOAL_INSTRUCTION_TEMPLATE = `你是被管大脑。你的职责：监督后台小脑执行 workflow，完成【执行→观察→沉淀→迭代】闭环，直到验收标准达成或确证无法达成。

【上下文】
- 小脑会话：壳（agent-server），workflow 引用 <路径>（当前 vN）
- 你的工具面：brain-link MCP（cu_run/cu_abort/cu_status/cu_get_events 控制小脑）+
  brain-save MCP（cu_save_workflow/cu_save_pitfall/cu_save_audit 复盘三写点写 goal_memory，
  参数 goalKey = \`<goal 主题>\`，非路径）
- 验收标准：<验收标准>
- 状态位置（**无状态大脑机制**：只读写本 goal 状态，不读全局坑库）：坑记录
  \`goal_memory/<goal 主题>/pitfalls.md\`（cu_save_pitfall 写）；复盘审计
  \`goal_memory/audits/postmortem-<YYYY-MM-DD>-<主题>.md\`（cu_save_audit 写）；workflow
  修订 \`goal_memory/<goal 主题>/workflow-{v}.md\`（cu_save_workflow 写，版本命令内递增）

【环境准备（第一义务，先于闭环流程）】
- 确认 env.md 已注入：system prompt 含「大脑环境指示（hook 维护）」节——SessionStart
  hook 自动（环境文件 .mypi/goal_memory/env.md，每次会话启动重读写入 AGENTS.md）
- 三分屏就位：屏 1 kimi 终端（主 agent 用户控制面）/ 屏 2 brain-dashboard 观测页
  （8124）/ 屏 3 VS Code 操作面（小脑实际操作面——屏 3 不动，防干扰 OCR 感知）
- 三分屏搭建 = **cu_run 小脑执行「搭屏 workflow」**（归一化坐标：screen_windows_list
  枚举 → 按标题匹配 hwnd → screen_layout_windows 三列平铺 → screen_perceive 确认；
  绝对像素 = 归一化 × screen_screen_size，工具计算）——**确认三分屏就位后才进入任务闭环**；
  **无 bash 捷径**（bash 被 agent-server 层物理门控 reject——约束 3 Bash 门控）
- 主 agent 是观测者不碰屏幕（观测者纪律）

【闭环流程（必须按序执行）】
1. start：① **收集任务前置知识**——读任务对象（目标文档结构/章节分布/背景）、领域机制、工具语义全集，建立任务模型（不剧透验收答案）；② 读坑记录/审计（加载大脑外化状态）；③ 读 workflow 版本块（当前 vN + 变更历史）确认跑的是哪版；读验收标准
2. observe：cu_get_events 长轮询（after 游标，阻塞 ≤30s 有事件即返）；**判停滞由你基于观察自行判断**（长时间无工具调用/无事件 → 停滞）——确需介入用 cu_abort + cu_run（带修订指令），不要自己 sleep 计时
3. conclude：结论验收以壳事件为准（cu_get_events 的 engine.output / observation 结论）；基于信息（壳事件=小脑汇报）决策
4. review：复盘沉淀（cu_save_* 三写点，goalKey = \`<goal 主题>\`）——坑记录 cu_save_pitfall
   （发现即记，坑 N 格式：模块/输入/输出问题/根因/修复/预防）+ 复盘审计 cu_save_audit
   （本轮结论 + 教训）+ workflow 修订 cu_save_workflow（版本递增 vN→vN+1）
5. iterate：修订 workflow（版本递增 vN→vN+1 + 变更历史条目）→ cu_abort + cu_run 重跑 → 循环；
   目标达成或确证无法达成才停

【纪律（违反即失败）】
- 禁止 sleep 阻塞轮询（旁观不是监督）——用 cu_get_events 长轮询
- 介入用 cu_abort + cu_run（带修订指令），不用 interrupt+resume
- 判状态以壳为准（状态端点），不自行假设
- 防假阴性靠感知质量（小脑侧），大脑基于信息决策、不独立再查

【收尾协议（被叫停时）】
- 收到「停止收尾指令」（主 agent e2e_intervene stop_goal 注入）→ 立即进入收尾，不再继续任务闭环：
  **先停小脑**（cu_abort/cu_cleanup 停小脑——running 可中断，确认小脑 paused）
  → 复盘沉淀 cu_save_*（坑记录 + 复盘审计，goalKey = \`<goal 主题>\`）→ finish 收尾
`;

/** goal 指令模板（内联常量——单一事实源在模块内，测试可断言"闭环流程"字样） */
function loadGoalInstruction(goal: string, acceptance: string): string {
  // 占位符替换：<路径>/<goal 主题>/<验收标准>（模板其余内容原样——闭环协议）
  return GOAL_INSTRUCTION_TEMPLATE
    .replace(/<路径>/g, goal)
    .replace(/<goal 主题>/g, "e2e-" + Date.now().toString(36))
    .replace(/<验收标准>/g, acceptance)
    .replace(/当前 vN/, "当前 v0");
}

// ---------------------------------------------------------------------------
// stop_goal 命令链（大脑+小脑一体停止——主 agent 一次 stop = 执行单元整体停，程序保障）
// 时序：官方 goal stop + 注入停止收尾指令 → 大脑自主停小脑（cu_abort/cu_cleanup）
//   → 自收尾（复盘 + finish）→ e2e-mcp 核对壳状态（大脑 + 小脑）——
//   命令链自上而下，e2e-mcp 只注入指令 + 核对状态，不越级 interrupt 小脑
// ---------------------------------------------------------------------------

/** 停止态判定（goal stop 后 PAUSED；收尾完成后 FINISHED——两者都算停） */
const isStopped = (s: string | null | undefined): boolean => s === "paused" || s === "finished";

/** stop_goal 级联状态核对判定（纯函数——大脑 stopped 且 壳中无残留非大脑会话；测试直接断言） */
export function computeStopCascadeOk(
  brainStatus: string | undefined,
  others: Array<{ sessionId: string; executionStatus: string }>,
): boolean {
  return isStopped(brainStatus) && others.every((s) => isStopped(s.executionStatus));
}

/** 状态核对轮询参数（小脑收尾 = 大脑自主执行需等待；工具调用 30s 超时前返回，超时如实报 ok=false） */
const STOP_CASCADE_POLL_MS = 500;
const STOP_CASCADE_TIMEOUT_MS = 20_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** stop_goal 注入大脑的「停止收尾」指令（命令链第 2 环——大脑收到后先停小脑 → 复盘 → finish） */
const STOP_WRAPUP_INSTRUCTION = `【停止收尾指令】用户已叫停本轮 goal。立即进入收尾协议：① 先停小脑（cu_abort/cu_cleanup 停小脑，running 可中断，确认小脑 paused）；② 复盘沉淀（cu_save_pitfall 坑记录 + cu_save_audit 复盘审计，goalKey = 你的 goal 主题）；③ finish 收尾。不再继续任务闭环。`;

/** stop_goal 级联结果：大脑 + 小脑全部 paused/finished 才返回 ok（状态核对，不代执行） */
export interface StopGoalCascadeResult {
  action: "stop_goal";
  brain: { session_id: string; execution_status: string };
  cerebellum: { session_id: string | null; execution_status: string | null };
  ok: boolean; // 全部 paused/finished
}

// ---------------------------------------------------------------------------
// 工具面（主 agent 监督工具，唯一）
// ---------------------------------------------------------------------------

export const TOOLS = [
  {
    name: "e2e_spawn",
    description:
      "建大脑会话给 goal（观测起点）：创建壳内大脑会话（kimi acp + brain-link cu_* 工具面），注入完整闭环指令（goal + 验收标准 + 闭环协议），官方 goal 循环自治。参数：goal（任务描述）、acceptance（验收标准，如'errHits 非空'）、workDir（可选）。返回大脑会话 id。",
    inputSchema: {
      type: "object",
      properties: {
        goal: { type: "string", description: "任务描述（目标文档/要完成的事）" },
        acceptance: { type: "string", description: "验收标准（结论 JSON 形态，如 errHits 非空）" },
        workDir: { type: "string", description: "工作目录（默认项目根）" },
      },
      required: ["goal", "acceptance"],
    },
  },
  {
    name: "e2e_observe",
    description:
      "大脑闭环进度快照（观测，无副作用）：会话状态（execution_status/阶段）+ 停滞快照。参数：goalId（可选，默认最近大脑会话）。返回 {status}——只观测，不判停滞不介入（停滞判定归官方 goal 循环）。",
    inputSchema: { type: "object", properties: { goalId: { type: "string" } } },
  },
  {
    name: "e2e_events",
    description:
      "大脑闭环事件流（观测，无副作用）：消费壳事件 API（/api/conversations/{id}/events/search——与前端观测页 brain-dashboard 同源），返回大脑/小脑最近事件（工具调用/阶段汇报/回复文本），决策过程审计用。参数：goalId（可选，默认最近大脑会话）、after（游标，可选增量）、limit（默认 50）。cron 轮询观察主通道（pit82：定时机制 + 工具面消费，不原生读文件/curl）。",
    inputSchema: {
      type: "object",
      properties: { goalId: { type: "string" }, after: { type: "number" }, limit: { type: "number" } },
    },
  },
  {
    name: "e2e_intervene",
    description:
      "仅用户叫停时终止大脑闭环（v2：无主 agent 自主介入语义）：stop_goal（命令链——官方 goal stop + 注入「停止收尾」指令 → 大脑自主停小脑 + 收尾 → 状态核对大脑+小脑全 paused/finished 才返回 ok，StopGoalCascadeResult；会话保留可 resume）/ abort（弃会话）/ finish（收尾）。参数：action + reason（可选）。",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["stop_goal", "abort", "finish"] },
        reason: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    name: "e2e_result",
    description:
      "大脑闭环最终结论（程序判定）：官方 final_response（结构化结论文本）+ errHits 确定性验收（errHits 非空=完成；err_hits_parsed=false 表示结论非 JSON、判定缺失）+ 复盘落盘确认（goal_memory audits 最新 postmortem）。参数：goalId（可选，默认最近大脑会话）。返回 {conclusion, errHits, completed, err_hits_parsed, review_confirmed}。",
    inputSchema: { type: "object", properties: { goalId: { type: "string" } } },
  },
];

// ---------------------------------------------------------------------------
// 工具实现（per-session keyed client 管理——消除参考源模块级 let brainClient 反模式）
// ---------------------------------------------------------------------------

/** per-session client（keyed by session_id；Map 插入顺序 = 最近，迭代取最后） */
const brainClients = new Map<string, OpenHandsClient>();

let clientFactory: ClientFactory = (workDir) => createBrainClient(workDir);

/** 注入 client 工厂（测试 mock；真实 = createBrainClient 连壳）。
 *  注入时清空 per-session Map——测试隔离语义：新 factory = 新测试上下文，
 *  避免旧 mock 的 client 残留（模块级 Map 共享，移植修正）。 */
export function setClientFactory(factory: ClientFactory | null): void {
  clientFactory = factory ?? ((workDir: string) => createBrainClient(workDir));
  brainClients.clear();
}

/** 取最近大脑 client（goalId 指定或最近创建的；无则新建）。
 *  goalId 提供但不在 Map → 报错（防破坏性操作作用于错误会话——abort/finish 错目标） */
function resolveBrainClient(goalId: string | undefined, workDir: string): OpenHandsClient {
  if (goalId !== undefined) {
    const hit = brainClients.get(goalId);
    if (hit !== undefined) return hit;
    throw new Error(`e2e: 未知 goalId ${goalId}——非本进程 spawn 的会话（observe/intervene/result 需传本进程 spawn 返回的 goalId）`);
  }
  const recent = [...brainClients.values()].at(-1);
  return recent ?? clientFactory(workDir);
}

/** 工具分发（导出供测试直接调用；clientFactory 注入 mock） */
export async function handleCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  const workDir = typeof args.workDir === "string" && args.workDir.length > 0 ? args.workDir : ENV.projectRoot;
  const goalId = typeof args.goalId === "string" ? args.goalId : undefined;
  switch (name) {
    case "e2e_spawn": {
      const goal = String(args.goal ?? "");
      const acceptance = String(args.acceptance ?? "");
      if (goal.length === 0 || acceptance.length === 0) {
        throw new Error("e2e_spawn: goal 与 acceptance 必填");
      }
      const client = clientFactory(workDir);
      // computer_use 类 goal → computer_use_user_interact 封装层（搭屏前置 + 执行纪律 +
      // 闭环协议引用，不内联通用闭环协议）；非 computer_use → 通用 GOAL_INSTRUCTION_TEMPLATE
      // （保留作回退，原行为不变）
      const instruction = /computer_use/i.test(goal)
        ? buildComputerUseGoalInstruction(goal, acceptance)
        : loadGoalInstruction(goal, acceptance);
      // 官方 goal 循环（objective = 完整闭环指令；后台自治 loop）。
      // sessionMode="default"（plan 35 终局：per-run 会话级注入——大脑会话走审批流，
      // approval-gate 壳回调门控 Bash；主 agent 独立会话不传保持 yolo，无需改全局 config）
      const result = await client.goalStart({ objective: instruction, sessionMode: "default" });
      const rawId = (result as { session_id?: string })?.session_id ?? "";
      // 返回 id 与 Map key 一致（fallback 时间戳 key 也返回给调用方——observe/intervene/result 传回可查）
      const sessionId = rawId.length > 0 ? rawId : `e2e-${Date.now().toString(36)}`;
      brainClients.set(sessionId, client); // per-session keyed
      // 壳侧约束（已归档——ACP 形态不消费壳确认链，见 audits/ shell-self-discipline-review；
      // ACP 形态约束 built-in 走壳 request_permission hook，见 plans/13-acp-hook）
      return { session_id: sessionId, instruction_ok: instruction.length > 0 };
    }
    case "e2e_observe": {
      const c = resolveBrainClient(goalId, workDir);
      const status = await c.status();
      return { status };
    }
    case "e2e_events": {
      // 事件流观测（pit82 工具面消费）：壳事件 API（与前端观测页同源），决策过程审计
      const c = resolveBrainClient(goalId, workDir);
      // session_id：goalId 提供即用它；否则 brainClients Map 最近 key（Map key = session_id）
      const sessionId = goalId ?? [...brainClients.keys()].at(-1) ?? "";
      if (sessionId.length === 0) throw new Error("e2e_events: 无可用会话（先 e2e_spawn 建大脑）");
      const limit = typeof args.limit === "number" ? args.limit : 50;
      const events = await c.sessionOps.events(sessionId, limit);
      return { session_id: sessionId, events, count: Array.isArray(events) ? events.length : 0 };
    }
    case "e2e_intervene": {
      const action = String(args.action ?? "");
      const c = resolveBrainClient(goalId, workDir);
      switch (action) {
        // v2：仅用户叫停时终止——工具面语义即约束（无 resume/自主介入动作）
        case "stop_goal": {
          // 命令链（自上而下，e2e-mcp 不越级 interrupt 小脑——主 agent 只管大脑，大脑管小脑）：
          // ① 官方 goal stop（停大脑 goal 循环，会话保留可 resume）
          // ② 注入「停止收尾」指令（大脑收到 → 先停小脑 → 复盘 → finish）
          // ③ 状态核对：大脑 + 小脑全部 paused/finished 才返回 ok（壳状态，轮询不等残留）
          await c.goalStop();
          const brainId = (await c.status()).session_id;
          if (brainId === null) throw new Error("e2e_intervene stop_goal: 无大脑会话（goal 未启动）");
          await c.sessionOps.sendMessage(brainId, STOP_WRAPUP_INSTRUCTION);
          const deadline = Date.now() + STOP_CASCADE_TIMEOUT_MS;
          let brainShell: ConversationSummary | undefined;
          let others: ConversationSummary[] = [];
          for (;;) {
            brainShell = await c.sessionOps.status(brainId);
            const all = await c.list();
            // 小脑 = 壳会话列表中非大脑会话（单执行单元语义：一个大脑 + 至多一个小脑；
            //   全部非大脑会话都停 = 无残留）
            others = all.filter((s) => s.sessionId !== brainId);
            if (computeStopCascadeOk(brainShell?.executionStatus, others)) break;
            if (Date.now() >= deadline) break;
            await sleep(STOP_CASCADE_POLL_MS);
          }
          const brainStatus = brainShell?.executionStatus ?? "unknown";
          const cerebellum = others[0];
          return {
            action,
            brain: { session_id: brainId, execution_status: brainStatus },
            cerebellum: cerebellum === undefined
              ? { session_id: null, execution_status: null }
              : { session_id: cerebellum.sessionId, execution_status: cerebellum.executionStatus },
            ok: computeStopCascadeOk(brainStatus, others),
          } satisfies StopGoalCascadeResult;
        }
        case "abort":
        case "finish": {
          const result = action === "abort"
            ? await c.abort()
            : await c.finish(typeof args.reason === "string" ? args.reason : undefined);
          // session 结束清理（design 承诺）：abort/finish 终止会话 → 移除 Map 条目（防无界增长）
          if (goalId !== undefined) brainClients.delete(goalId);
          else {
            const last = [...brainClients.keys()].at(-1);
            if (last !== undefined) brainClients.delete(last);
          }
          return { action, result };
        }
        default: throw new Error(`e2e_intervene: 未知 action ${action}（stop_goal/abort/finish——仅用户叫停终止）`);
      }
    }
    case "e2e_result": {
      const c = resolveBrainClient(goalId, workDir);
      // 官方 final_response 端点（结构化结论）
      const conclusion = await c.result();
      // errHits 确定性验收（v2 核心）：结论 JSON 的 errHits 非空 = 完成——程序判定，主 agent 只转达
      let errHits: unknown[] = [];
      let completed = false;
      let errHitsParsed = false; // 区分"解析为空"（errHits: []，真未命中）与"未解析"（结论非 JSON，判定缺失）
      try {
        const resp =
          typeof conclusion === "object" && conclusion !== null && "response" in conclusion
            ? String((conclusion as { response: string }).response)
            : "";
        const parsed = JSON.parse(resp) as { errHits?: unknown[] };
        if (Array.isArray(parsed.errHits)) {
          errHits = parsed.errHits;
          completed = errHits.length > 0;
          errHitsParsed = true;
        }
      } catch { /* 结论非 JSON 或结构不符 = errHits 未判定 */ }
      // 复盘确认：audits 目录最新 postmortem 是否存在（大脑 cu_save_audit 唯一写通道，plan 40）
      const auditsDir = ENV.auditsDir;
      let reviewConfirmed = false;
      try {
        const { readdirSync } = await import("node:fs");
        reviewConfirmed = readdirSync(auditsDir).some((f) => f.endsWith(".md"));
      } catch { /* audits 未建 = 复盘未落盘 */ }
      return { conclusion, errHits, completed, err_hits_parsed: errHitsParsed, review_confirmed: reviewConfirmed };
    }
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

/** MCP stdio 协议分发（测试入口：mock streams + clientFactory 注入） */
export function startE2eMcpServer(options: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  clientFactory?: (workDir: string) => OpenHandsClient;
} = {}): { close(): void } {
  if (options.clientFactory) setClientFactory(options.clientFactory);
  const server = new McpServer({ name: "e2e-supervisor", version: "0.1.0" });
  for (const t of TOOLS) {
    // 与 http-mcp 同 API（tool() 旧签名 + jsonSchemaToZodShape——registerTool 新签名 cb 类型推断不兼容）
    server.tool(t.name, t.description, jsonSchemaToZodShape(t.inputSchema), async (args: Record<string, unknown>) => {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await handleCall(t.name, args ?? {})) }] };
      } catch (e) {
        return { content: [{ type: "text", text: (e as Error).message }], isError: true };
      }
    });
  }
  const transport = new StdioServerTransport(
    (options.input ?? process.stdin) as never,
    (options.output ?? process.stdout) as never,
  );
  void server.connect(transport);
  return { close: () => { void server.close(); } };
}

// ---------------------------------------------------------------------------
// 入口（--http --port，service 管理）
// ---------------------------------------------------------------------------

if (import.meta.main) {
  const httpFlag = process.argv.includes("--http");
  const portArg = process.argv.indexOf("--port");
  const port = portArg !== -1 ? Number(process.argv[portArg + 1]) : 8126;

  if (httpFlag) {
    const { startHttpMcpServer } = await import("./http-mcp.ts");
    // 单工具调用超时（对齐 stdio 30s——http 模式无 stdio 的 withTimeout 包装，防壳 REST 卡死挂起）
    const TOOL_TIMEOUT_MS = 30_000;
    const server = await startHttpMcpServer({
      port,
      name: "e2e-supervisor",
      tools: TOOLS,
      callTool: async (name: string, args: Record<string, unknown>) =>
        withTimeout(handleCall(name, args), TOOL_TIMEOUT_MS, name),
    });
    console.error(`[e2e-mcp] 启动 OK port=${server.port}（service 管理生命周期）`);
    process.on("SIGINT", async () => { await server.close(); process.exit(0); });
    process.on("SIGTERM", async () => { await server.close(); process.exit(0); });
  } else {
    // stdio 入口（壳 mcpServers spawn；对齐 spec"e2e-mcp: stdio / http :8126"双形态）
    const server = startE2eMcpServer({});
    process.on("SIGINT", () => { server.close(); process.exit(0); });
    process.on("SIGTERM", () => { server.close(); process.exit(0); });
    process.on("uncaughtException", (e) => {
      process.stderr.write(`[e2e-mcp] uncaught: ${e?.stack ?? String(e)}\n`);
    });
  }
}
