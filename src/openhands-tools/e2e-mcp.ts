// =============================================================================
// src/openhands-tools/e2e-mcp.ts — 主 agent 观测工具面（e2e_spawn/observe/intervene/result）
// 移植自参考源 openhand_service/tools/e2e-mcp.ts（参考源 = MYPI_REF），适配：
//   - BRAIN_STATE_DIR / auditsDir 硬编码参考源 mcp_service 布局 → ENV 注入（no-user-path）
//   - SKILL.md 模板（参考源读 computer-use 模块外部资产）→ **内联泛化模板常量**
//     （去掉 computer-use 专属机制：screen_perceive/观测面板；保留通用闭环协议——
//     plan 35 约束 3 加回「环境准备（三分屏）」段；plan 36 改可执行语义：搭屏 =
//     拆原子 screen_* 步骤逐个 cu_act 下发（归一化坐标，Step 12 删 cu_run 后唯一通道）+
//     收尾协议停止分支；computer_use 类
//     goal 注入 computer_use_user_interact 封装层，GOAL_INSTRUCTION_TEMPLATE 保留
//     作非 computer_use 场景回退）
//   - 消除模块级 `let brainClient` 反模式（参考源自标"反模式边缘"）→ per-session keyed Map
// 形态：http 长驻 MCP（:8126，service 管理）——主 agent 只挂本 MCP（约束工具面：
//   看不到 cu_*/screen_*），e2e 工具内部封装普通会话注入（方案 C，弃官方 goal 循环）+
//   壳结论 + errHits 确定性验收 + goal_memory 复盘确认。
// 职责（v2）：主 agent = 观测者（只和用户一起看进度，用户叫停才介入），
//   裁判职责抽离给大脑自主判断（结论 JSON）+ errHits 确定性程序——本 MCP 是观测层，不承担裁判判断。
// =============================================================================

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildComputerUseGoalInstruction } from "./computer-use-user-interact.ts";
import { injectBrainMessage } from "./brain-inject.ts";
import { createOpenHandsClient } from "../openhands-client/index.ts";
import { OpenHandsTransport } from "../openhands-client/index.ts";
import type { ConversationSummary, OpenHandsClient } from "../openhands-client/index.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { jsonSchemaToZodShape } from "./http-mcp.ts";
import { withTimeout } from "./timeout.ts";
import { ENV, type ClientFactory } from "./types.ts";

/** 随机后缀（防同 ms 碰撞——时间戳 + 随机双保险，plan 63） */
function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8);
}

/** reuse：固定目录（现状——StateStore 恢复旧 session_id → run 复用既有 kimi 会话，省 prefix cache 大脑带记忆） */
export function brainStateDirReuse(): string {
  return `${resolveStateDir()}/e2e-mcp-brain`;
}

/** new：每次唯一目录（时间戳 + 随机后缀——StateStore 读空目录 → state 无 session_id → run 走 sessionNew 新建，干净上下文；plan 63 坑 100 根治） */
export function brainStateDirNew(): string {
  return `${resolveStateDir()}/e2e-mcp-brain/${Date.now().toString(36)}-${randomSuffix()}`;
}

/** 大脑会话状态落盘（plan 53：hook 注入大脑的会话 id 来源——brain-link 跨服务经共享文件解耦）。
 *  写 `${stateDir}/brain-session.json`{sessionId, at, phase: "环境准备", ready: false}（plan 66 决策 3/6：
 *  phase 初始态由确定性工程维护——大脑不自报，cu_status 惰性验证三分屏就位后由 brain-link 推进为执行）；
 *  失败静默（hook 注入退化为不触发，不阻断 spawn） */
export function persistBrainSession(stateDir: string, sessionId: string): void {
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "brain-session.json"), JSON.stringify({ sessionId, at: new Date().toISOString(), phase: "环境准备", ready: false }), "utf-8");
  } catch { /* 落盘失败不阻断 spawn */ }
}

// ---------------------------------------------------------------------------
// stateDir 注入接缝（审查建议 8：测试不污染真实 ENV.stateDir——handleCall 硬编码曾无处注入）
// ---------------------------------------------------------------------------

/** 注入的 stateDir（null = 用 ENV.stateDir）——测试用临时目录 + 收尾清理；e2e_spawn 写 / abort/finish 删 brain-session.json 均走这里 */
let injectedStateDir: string | null = null;

/** 解析当前 stateDir（注入优先；默认 ENV.stateDir——生产两侧 ENV 一致） */
export function resolveStateDir(): string {
  return injectedStateDir ?? ENV.stateDir;
}

/** 注入 stateDir（测试接缝：null 恢复默认 ENV.stateDir；测试结束必须恢复，防污染后续用例） */
export function setStateDir(dir: string | null): void {
  injectedStateDir = dir;
}

/** 大脑会话状态清理（abort/finish 终止会话 → 删共享状态文件，防 brain-session stale——审查建议 7：
 *   goal 结束后向死会话注入；失败静默） */
export function clearBrainSession(stateDir: string): void {
  try {
    rmSync(join(stateDir, "brain-session.json"), { force: true });
  } catch { /* 清理失败不阻断 */ }
}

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

/** 创建大脑会话 client（stateDir 由调用方传——reuse 固定 / new 每 spawn 唯一；缺省 = reuse 固定目录，plan 63） */
function createBrainClient(workDir: string, stateDir?: string): OpenHandsClient {
  return createOpenHandsClient({
    dir: stateDir ?? brainStateDirReuse(),
    transport: makeBrainTransport(workDir, ENV.brainMcpConfig),
  });
}

// ---------------------------------------------------------------------------
// goal 指令模板（内联泛化——参考源读 computer-use SKILL.md 外部资产，本项目无此资产；
//   保留通用闭环协议骨架：执行→观察→沉淀→迭代，去 computer-use 专属机制：
//   三分屏观测面/screen_perceive/观测面板/mermaid 报错检测。占位符替换逻辑同参考源）
// 注意（约束 3，plan 35 + 36）：环境准备（三分屏）段——大脑闭环第一义务 = 确认 env.md
//   已注入 + 三分屏就位；plan 36 改可执行语义：搭屏 = 大脑拆原子 screen_* 步骤逐个 cu_act
//   下发（归一化坐标；Step 12 删 cu_run 后唯一通道），确认就位后进入任务闭环（无 bash
//   捷径——Bash 门控）；收尾协议加停止分支（被叫停：先停小脑 → 复盘 → finish）。
// ---------------------------------------------------------------------------
const GOAL_INSTRUCTION_TEMPLATE = `你是被管大脑。你的职责：**事件驱动地驱动后台小脑逐动作执行**（决策下一步 → cu_act 下发单动作 → hook 注入唤醒 → 再决策），完成【决策→下发→被注入→沉淀→迭代】闭环，直到验收标准达成或确证无法达成。小脑 = 纯执行器（单动作输入输出，无结论）；**结论（判断结果、要不要做某件事）只在你大脑侧**。

【上下文】
- 任务目标：<goal>（你要驱动小脑完成的事）
- 小脑执行链路：brain-link 直接调 screen-tools（Step 15 确定性执行——不经小脑 LLM，工具必然执行，无"未执行即停"）；小脑 kimi 会话暂留不注入（身份保留，稳定后清理）
- 你的工具面：brain-link MCP（**cu_act 单动作执行（command + 扁平参数，直接调 screen-tools——Step 15 确定性执行）/ cu_observe 只读观察（同步返回）/ cu_status 任务状态（status + trace 回溯）**）+
  brain-save MCP（cu_memory 记忆读写——save_workflow/save_pitfall/save_audit 写 goal_memory、
  recall 读自己记忆，参数 goalKey = \`<goal 主题>\`，非路径）
- 验收标准：<验收标准>
- 状态位置（**无状态大脑机制**：只读写本 goal 状态，不读全局坑库）：坑记录
  \`goal_memory/<goal 主题>/pitfalls.md\`（cu_memory save_pitfall 写）；复盘审计
  \`goal_memory/audits/postmortem-<YYYY-MM-DD>-<主题>.md\`（cu_memory save_audit 写）；workflow
  修订 \`goal_memory/<goal 主题>/workflow-{v}.md\`（cu_memory save_workflow 写，版本命令内递增）

【环境准备（第一义务，先于闭环流程）】
- 确认 env.md 已注入：system prompt 含「大脑环境指示（hook 维护）」节——SessionStart
  hook 自动（环境文件 .mypi/goal_memory/env.md，每次会话启动重读写入 AGENTS.md）
- 三分屏就位：屏 1 kimi 终端（主 agent 用户控制面）/ 屏 2 brain-dashboard 观测页
  （8124）/ 屏 3 VS Code 操作面（小脑实际操作面——屏 3 不动，防干扰 OCR 感知）
- 三分屏搭建 = **拆原子步骤逐个 cu_act/cu_observe 下发**（每步一个原子动作，如
  cu_observe list 枚举窗口 → cu_act act 激活 → cu_observe perceive 感知；判断/选参由你做，
  小脑只执行；归一化坐标：绝对像素 = 归一化 × cu_observe size，工具计算）——**不得下发
  workflow 全文或抽象描述**；**确认三分屏就位后才进入任务闭环**；
  **无 bash 捷径**（bash 被 agent-server 层物理门控 reject——约束 3 Bash 门控）
- 主 agent 是观测者不碰屏幕（观测者纪律）

【闭环流程（必须按序执行）】
1. start：① **收集任务前置知识**——读任务对象（目标文档结构/章节分布/背景）、领域机制、工具语义全集，建立任务模型（不剧透验收答案）；② 读坑记录/审计（cu_memory recall 加载大脑外化状态）；③ 确认三分屏就位（cu_status status 查 phase/ready + 搭屏回报——已就位才进入任务闭环）
2. **被注入后决策（hook 事件驱动，替代轮询）**：你下发 cu_act → **brain-link 直接调 screen-tools 执行（Step 15 确定性执行——不经小脑 LLM，工具必然执行）→ 执行结果（成功/失败/超时）直接注入决策请求**（"小脑动作完成（工具名）+ 输出摘要"，agent-server 会话注入 run=true 自动唤醒你）。你每次被唤醒：① **判断执行结果**（注入的摘要）；② **判断验收标准是否已达成**——**已达成 → 直接输出结论 JSON**（含 errHits 数组，格式见验收标准）并停止；**未达成 → 决策下一步动作**（选择下一步要用的命令 + 扁平参数）→ **cu_act {command, x, y, ...} 下发确定性单动作**（command ∈ 简短动作名如 click/type/hotkey，参数扁平平铺；**指令必须是"调用 X 命令 + 参数"，不得写"确认/判断/结合上下文"等抽象描述**）→ brain-link 直接执行 → 结果注入唤醒 → 循环。**等待由 hook 注入驱动，不轮询不 sleep**。**下发后立即结束本轮 run()（硬纪律，违反即失败）**：每个 cu_act 下发后，**立即以一行 \`[AWAIT_CEREBELLUM] 已下发动作：{command}\` 作为最终回复结束本轮 run()**——**禁止**下发后继续调用任何工具或推理下一步（拿到 cu_act 返回快照后不再思考）；等待收到"小脑动作完成"的注入消息唤醒后再判断/决策。原因：你下发后若不立即结束本轮，hook 注入会打断你进行中的推理导致会话死亡（实测 "(No response from ACP server)"——注入落 IDLE 窗口才是干净路径）
3. 回溯/增补（按需）：需要小脑全量事件历史 → **cu_status {command:"trace"}**（after 游标 + 类型过滤 tool_call/agent_message/state_update）
4. conclude：**结论由你自主判断并输出（你是唯一决策者）**——判断"做完了没/对不对"归大脑（小脑不产出结论）；基于注入输出 + 回溯信息判断验收标准是否达成：**达成 → 输出结论 JSON（含 errHits 数组，格式见验收标准）**；确证无法达成 → 输出结论 JSON（errHits 空数组 + 失败说明）。**不依赖外部验收**（无 goal loop / judge——结论 JSON 即最终结论载体，e2e_result 从你的 final_response 解析）
5. review：复盘沉淀（cu_memory save_* 命令，goalKey = \`<goal 主题>\`）——坑记录 save_pitfall
   （发现即记，坑 N 格式：模块/输入/输出问题/根因/修复/预防）+ 复盘审计 save_audit
   （本轮结论 + 教训）+ workflow 修订 save_workflow（版本递增 vN→vN+1）
6. 目标达成或确证无法达成才停（收尾协议）

【纪律（违反即失败）】
- **禁止 sleep 阻塞轮询（决策由 hook 注入唤醒——等待不靠你轮询）**
- **每个 cu_act 下发后立即结束本轮 run()**：以一行 \`[AWAIT_CEREBELLUM] 已下发动作：{command}\` 作为最终回复结束本轮（禁止继续推理下一步/调用任何工具）；等待"小脑动作完成"注入消息唤醒后再决策——不结束本轮 → hook 注入打断推理 → 会话死亡（实测 "(No response from ACP server)"）
- 下发动作用 **cu_act {command, ...}**（确定性单动作——指定简短动作名 + 扁平参数，不写抽象描述；brain-link 直接调 screen-tools 执行（Step 15），结果注入唤醒）；工具必然执行（程序调用，无 LLM"未执行即停"）
- **操作前先激活目标窗口确认焦点**：任何窗口操作（快捷键/打字/点击）前，先 cu_act {command:"act", hwnd} 激活目标窗口，并用 cu_observe {command:"title", hwnd} 或 input_method 返回的 hwnd 确认**前台确实是目标窗口**（前台非目标 → 快捷键/输入会发到错误窗口——实测 ctrl+p 发给终端致 Quick Open 不弹出）；激活后再操作
- **输入法纪律（输入英文/路径前必做）**：cu_observe {command:"input_method"} 查实际输入模式——**仅当返回 zh 才 shift 切英文**（en 态不要 shift——会误切回中文）；切换后复查确认 en；输入后感知确认上屏无顿号/撇号乱码再回车
- 判状态以壳为准（cu_status status——phase/ready/stalled），不自行假设
- 防假阴性靠感知质量（小脑侧），大脑基于注入输出决策、不独立再查

【收尾协议（被叫停时）】
- 收到「停止收尾指令」（主 agent e2e_intervene stop_goal 注入）→ 立即进入收尾，不再继续任务闭环：
  → 复盘沉淀 cu_memory save_*（坑记录 + 复盘审计，goalKey = \`<goal 主题>\`）→ finish 收尾
`;

/** goal 指令模板（内联常量——单一事实源在模块内，测试可断言"闭环流程"字样） */
function loadGoalInstruction(goal: string, acceptance: string): string {
  // 占位符替换：<goal>/<goal 主题>/<验收标准>（模板其余内容原样——闭环协议）
  return GOAL_INSTRUCTION_TEMPLATE
    .replace(/<goal>/g, goal)
    .replace(/<goal 主题>/g, "e2e-" + Date.now().toString(36))
    .replace(/<验收标准>/g, acceptance)
    .replace(/当前 vN/, "当前 v0");
}

// ---------------------------------------------------------------------------
// stop_goal 命令链（大脑一体停止——主 agent 一次 stop = 执行单元整体停，程序保障）
// 时序：官方 goal stop + 注入停止收尾指令 → 大脑自收尾（复盘 + finish）→ e2e-mcp 核对壳状态
//   （Step 15：小脑确定性执行不再 run——无需要停的小脑执行；壳中残留会话若存在保持 idle，
//   命令链只注入指令 + 核对状态，不越级）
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

/** stop_goal 注入大脑的「停止收尾」指令（命令链第 2 环——Step 15 后小脑确定性执行不再 run，
 *  无需"停小脑"；大脑收到后直接复盘 + finish；plan 66：cu_save_* → cu_memory 命令） */
const STOP_WRAPUP_INSTRUCTION = `【停止收尾指令】用户已叫停本轮 goal。立即进入收尾协议：① 复盘沉淀（cu_memory save_pitfall 坑记录 + cu_memory save_audit 复盘审计，goalKey = 你的 goal 主题）；② finish 收尾。不再继续任务闭环。`;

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
      "建大脑会话给 goal（观测起点）：创建壳内大脑会话（kimi acp + brain-link cu_* 工具面），注入完整闭环指令（goal + 验收标准 + 闭环协议），普通会话纯注入驱动（方案 C：run=true 注入唤醒第一轮，无官方 goal 循环）。参数：goal（任务描述）、acceptance（验收标准，如'errHits 非空'）、workDir（可选）、mode（可选：reuse 复用既有会话默认 / new 强制新建干净上下文）。返回大脑会话 id。",
    inputSchema: {
      type: "object",
      properties: {
        goal: { type: "string", description: "任务描述（目标文档/要完成的事）" },
        acceptance: { type: "string", description: "验收标准（结论 JSON 形态，如 errHits 非空）" },
        workDir: { type: "string", description: "工作目录（默认项目根）" },
        mode: { type: "string", enum: ["reuse", "new"], description: "会话模式：reuse 复用既有（默认）/ new 强制新建（干净上下文）" },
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
  {
    name: "e2e_steer",
    description:
      "大脑外部注入（纠偏，主 agent → 大脑独立通道）：向大脑会话入队一条消息（run=false 纯入队——不唤醒不打断，大脑下一轮 run 自然消费，pit90 不打断铁律）；消息不进 brain_link hook 队列（语义隔离防洗脑）。参数：goalId（可选，默认最近大脑会话）、content（必填，纠偏消息）。返回 {queued: true}。",
    inputSchema: {
      type: "object",
      properties: {
        goalId: { type: "string" },
        content: { type: "string", description: "纠偏消息（注入大脑消息队列，下一轮消费）" },
      },
      required: ["content"],
    },
  },
];

// ---------------------------------------------------------------------------
// 工具实现（per-session keyed client 管理——消除参考源模块级 let brainClient 反模式）
// ---------------------------------------------------------------------------

/** per-session client（keyed by session_id；Map 插入顺序 = 最近，迭代取最后） */
const brainClients = new Map<string, OpenHandsClient>();

let clientFactory: ClientFactory = (workDir, stateDir) => createBrainClient(workDir, stateDir);

/** 注入 client 工厂（测试 mock；真实 = createBrainClient 连壳）。
 *  注入时清空 per-session Map——测试隔离语义：新 factory = 新测试上下文，
 *  避免旧 mock 的 client 残留（模块级 Map 共享，移植修正）。 */
export function setClientFactory(factory: ClientFactory | null): void {
  clientFactory = factory ?? ((workDir: string, stateDir?: string) => createBrainClient(workDir, stateDir));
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
  const stateDir = resolveStateDir(); // 注入接缝（测试临时目录）；默认 ENV.stateDir
  switch (name) {
    case "e2e_spawn": {
      const goal = String(args.goal ?? "");
      const acceptance = String(args.acceptance ?? "");
      if (goal.length === 0 || acceptance.length === 0) {
        throw new Error("e2e_spawn: goal 与 acceptance 必填");
      }
      // mode 路由（plan 63 坑 100 根治）：reuse（默认）→ 固定目录——StateStore 恢复旧 session_id 复用
      //   既有会话（省 prefix cache，大脑带记忆）；new → per-spawn 唯一目录——StateStore 读空目录 →
      //   run 走 sessionNew 新建（干净上下文，新 goal 不被旧历史污染——端到端验证推荐）
      //   （审查 W1：非法 mode 显式 throw——防"静默降级 reuse"复现坑 100 污染）
      const rawMode = args.mode;
      const mode = rawMode === undefined || rawMode === "reuse"
        ? "reuse"
        : rawMode === "new"
          ? "new"
          : (() => { throw new Error("e2e_spawn: mode 非法（reuse/new）"); })();
      const clientStateDir = mode === "new" ? brainStateDirNew() : brainStateDirReuse();
      const client = clientFactory(workDir, clientStateDir);
      // computer_use 类 goal → computer_use_user_interact 封装层（搭屏前置 + 执行纪律 +
      // 闭环协议引用，不内联通用闭环协议）；非 computer_use → 通用 GOAL_INSTRUCTION_TEMPLATE
      // （保留作回退，原行为不变）
      const instruction = /computer_use/i.test(goal)
        ? buildComputerUseGoalInstruction(goal, acceptance)
        : loadGoalInstruction(goal, acceptance);
      // 方案 C（plan 53 Step 8）：弃官方 goal 循环，纯注入驱动——普通会话 + 注入初始指令。
      // run = 单轮 prompt 注入（state 无 session_id → sessionNew 建会话 + sessionPrompt run=true
      //   唤醒大脑跑第一轮 = start 阶段；非官方 goal loop——壳 send_message 无条件 stop_goal_loop，
      //   注入与 goal loop 互斥，方案 C 起普通会话语义）
      // sessionMode="default"（plan 35 终局：per-run 会话级注入——大脑会话走审批流，
      // approval-gate 壳回调门控 Bash；主 agent 独立会话不传保持 yolo，无需改全局 config）
      const result = await client.run({ instruction, sessionMode: "default" });
      const rawId = result.session_id ?? "";
      // 返回 id 与 Map key 一致（fallback 时间戳 key 也返回给调用方——observe/intervene/result 传回可查）
      const sessionId = rawId.length > 0 ? rawId : `e2e-${Date.now().toString(36)}`;
      brainClients.set(sessionId, client); // per-session keyed
      // 大脑会话状态落盘（plan 53）：brain-link hook 读 `${stateDir}/brain-session.json` 注入大脑决策请求
      persistBrainSession(stateDir, sessionId);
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
          // brain-session.json 清理（审查建议 7）：goal 结束后删共享状态文件——防 brain-link hook 向死会话注入
          clearBrainSession(stateDir);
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
        // 结论 JSON 提取（健壮化，坑 89）：大脑 final_response 可能是
        //   ① 纯 JSON（JSON.parse 全串） ② 文本+```json 代码块 ③ 文本+{...} 对象块
        //   （stop_goal 收尾指令会在结论前加文本——全串 parse 失败误判未完成，e2e 第 3 轮实测；
        //   且可能有**多个** json 块（迭代草稿）——须遍历逐个试 parse，取首个"可解析且含 errHits"的）
        let parsed: { errHits?: unknown[] } | null = null;
        try {
          parsed = JSON.parse(resp) as { errHits?: unknown[] };
        } catch {
          // ② 遍历所有 ```json 代码块（含 ```json / ``` 围栏），逐个试 parse——
          //    取**最后一个**可解析且含 errHits 的块（大脑迭代输出多个草稿，最终结论 = 最后一个）
          const fenceBlocks = [...resp.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
          for (const candidate of fenceBlocks) {
            try {
              const p = JSON.parse(candidate) as { errHits?: unknown[] };
              if (Array.isArray(p.errHits)) parsed = p; // 不 break——继续找更晚的完整结论
            } catch { /* 该块非 JSON/无 errHits → 试下一个 */ }
          }
          // ③ 无可用代码块 → 提取首个 { 到最后一个 } 的对象子串
          if (parsed === null) {
            const braceMatch = resp.match(/\{[\s\S]*\}/);
            if (braceMatch !== null) {
              try {
                const p = JSON.parse(braceMatch[0]) as { errHits?: unknown[] };
                if (Array.isArray(p.errHits)) parsed = p;
              } catch { /* 提取后仍非 JSON = 结论结构不符 */ }
            }
          }
        }
        if (parsed !== null && Array.isArray(parsed.errHits)) {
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
    case "e2e_steer": {
      // 主 agent → 大脑外部注入（独立通道，与 brain_link hook 队列语义隔离防洗脑；pit90：run=false
      //   纯入队不打断——大脑当前轮结束后的下次注入（hook 完成信号 run=true）触发 kimi 下一轮消费）
      const content = String(args.content ?? "");
      if (content.length === 0) throw new Error("e2e_steer: content 必填（纠偏消息）");
      const c = resolveBrainClient(goalId, workDir);
      const sessionId = goalId ?? [...brainClients.keys()].at(-1) ?? "";
      if (sessionId.length === 0) throw new Error("e2e_steer: 无可用会话（先 e2e_spawn 建大脑）");
      // 共享注入底层（injectBrainMessage run=false——纯入队立即返回 { queued: true }，不阻塞不轮询不打断）
      return await injectBrainMessage(c, sessionId, content, { run: false });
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
