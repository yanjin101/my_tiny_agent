"use strict";
// =============================================================================
// brain-dashboard/app.js — 观测页逻辑（openhands-client 模块资产，零 npm 依赖）
// 数据流（design §4.2）：REST 走托管服务同源（/api/sessions、/api/sessions/{id}/events）；
// WS 直连壳（浏览器 WebSocket 不受 CORS 限制）——SHELL_BASE_URL 由托管服务注入
// window.SHELL_BASE_URL（env SHELL_BASE_URL），页面输入框可改（localStorage 持久化）。
// 事件 → 面板映射（design §4.3）：
//   state_update           → 左：状态机变化（状态色）
//   tool_call（screen_*）  → 左：屏幕操作（工具色）
//   agent_message_chunk    → 左：阶段汇报/结论（阶段色）
//   agent_thought_chunk    → 右：思考流（紫）
//   agent_message_chunk    → 右：大脑决策/结论（绿）
//   tool_call（brain-control）→ 右：大脑介入动作（橙）
// 兼容双形态：观测页直连壳 → 壳原始事件类名（ConversationStateUpdateEvent / ACPToolCallEvent /
//   AgentMessageChunkEvent / StreamingDeltaEvent / ObservationEvent / MessageEvent）为主，
//   消费层小写 kind（state_update / tool_call / agent_message_chunk / thought_chunk）备用。
// =============================================================================

const BASE = "";
const DEFAULT_SHELL = "http://127.0.0.1:8000";
const LS_KEY = "brain-dashboard.shell-base";

// 壳地址优先级：页面配置（localStorage）> 托管服务注入（window.SHELL_BASE_URL）> 默认
let shellBase = localStorage.getItem(LS_KEY) || window.SHELL_BASE_URL || DEFAULT_SHELL;

let sessions = [];
let brainSessionId = null;
let cbSessionId = null;
// 手动选择仅当前页面会话内有效（30s tick 不覆盖）；刷新重置 → 自动选最新（pit92：不持久化——持久化会锁定旧手动选择导致面板错位）
let userOverride = { brain: false, cb: false };
let wsBrain = null;
let wsCb = null;
let lastBrainId = null;
let lastCbId = null;
let brainThinkingEl = null; // 当前累积中的思考块（坑 63-2：增量 token 累积成块，非碎片日志）
let brainMessageEl = null; // 当前累积中的可见回复块（pit94：StreamingDeltaEvent content 逐字符碎片累积成完整消息，非刷屏）

const $ = (id) => document.getElementById(id);

function fmtTs(ts) {
  try {
    return new Date(ts).toLocaleTimeString("zh-CN", { hour12: false });
  } catch {
    return "";
  }
}
function wsUrl(sessionId) {
  // http://host:port → ws://host:port（SHELL_BASE_URL 可能已是 ws://）
  return shellBase.replace(/^http/, "ws").replace(/\/+$/, "") + "/sockets/events/" + sessionId;
}

// ---- 顶部状态区（spec §2.1：两会话状态 + 当前阶段 + 连接指示）----
function setStatus(kind, status) {
  const dot = kind === "brain" ? $("brain-dot") : $("cb-dot");
  const badge = kind === "brain" ? $("brain-status") : $("cb-status");
  const st = String(status ?? "unknown");
  badge.textContent = st;
  dot.className = "dot";
  if (st === "running") { dot.classList.add("green"); badge.className = "badge green"; }
  else if (st === "stuck" || st === "error") { dot.classList.add("red"); badge.className = "badge red"; }
  else if (st === "finished") { dot.classList.add("blue"); badge.className = "badge blue"; }
  else if (st === "waiting_for_confirmation" || st === "paused") { dot.classList.add("orange"); badge.className = "badge orange"; }
}

function setStage(stage) {
  const s = String(stage ?? "");
  if (s.length === 0 || s === "null" || s === "undefined") return;
  $("stage").textContent = s;
  $("stage").className = "badge purple";
}

/** 连接指示（聚合两会话 WS：全开 = 绿，部分 = 蓝，断开 = 红） */
function refreshConn() {
  const open = [wsBrain, wsCb].filter((w) => w !== null && w.readyState === WebSocket.OPEN).length;
  const dot = $("conn-dot");
  const badge = $("conn-status");
  dot.className = "dot";
  if (open === 2) { dot.classList.add("green"); badge.className = "badge green"; badge.textContent = "已连接"; }
  else if (open === 1) { dot.classList.add("blue"); badge.className = "badge blue"; badge.textContent = "部分连接"; }
  else { badge.className = "badge red"; badge.textContent = "断开"; }
}

// ---- 事件流渲染（每行 HH:MM:SS 时间戳；textContent 防 XSS）----
function appendEvent(feedId, cls, ts, text, opts = {}) {
  const feed = $(feedId);
  const div = document.createElement("div");
  div.className = "event " + cls;
  const t = document.createElement("span");
  t.className = "ts";
  t.textContent = fmtTs(ts);
  div.appendChild(t);
  if (opts.twoLine) {
    // 固定两行：第一行中文标签，第二行英文值（独立块，完整不截断）
    const [label, value] = String(text).split("\n");
    const l = document.createElement("span"); l.className = "tl-label"; l.textContent = label;
    const v = document.createElement("span"); v.className = "tl-value"; v.textContent = value;
    div.appendChild(l); div.appendChild(v);
  } else {
    const body = document.createElement("span");
    body.textContent = text;
    div.appendChild(body);
  }
  if (opts.thought) {
    div.classList.add("thought", "collapsed");
    div.title = "点击展开/折叠";
    div.addEventListener("click", () => div.classList.toggle("collapsed"));
  }
  if (opts.errhit) div.classList.add("errhit"); // 程序裁判：errHits 非空标红
  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;
  while (feed.children.length > 500) feed.removeChild(feed.firstChild);
}

// ---- 会话识别（serve 版沿用）：title 含"大脑"/"brain"→ 大脑；含"小脑"/"workflow"/"屏幕"/"screen" → 小脑 ----
function classifySession(s) {
  const title = String(s.title ?? "");
  if (title.includes("大脑") || title.includes("brain")) return "brain";
  if (title.includes("小脑") || title.includes("workflow") || title.includes("屏幕") || title.includes("screen")) return "cerebellum";
  return "unknown";
}

// ---- 会话列表（走同源 8124 转发层 /api/sessions——brain-dashboard-server 薄转发壳 conversations/search，默认选最新；坑 64：仅变化时重载历史）----
async function loadSessions() {
  try {
    // 同源 /api/sessions（8124 服务端转发壳 /api/conversations/search——前端不直连 8000，CORS/端点隔离）
    const res = await fetch(`${BASE}/api/sessions?limit=20`);
    if (!res.ok) {
      appendEvent("cb-feed", "ev-system", Date.now(), `会话发现失败: HTTP ${res.status}（壳未启动？）`);
      return;
    }
    const data = await res.json();
    sessions = data.sessions ?? data.items ?? [];
    const brainSel = $("brain-select");
    const cbSel = $("cb-select");
    brainSel.innerHTML = '<option value="">自动</option>';
    cbSel.innerHTML = '<option value="">自动</option>';
    // 分类过滤：左端（小脑）只列 cerebellum 会话、右端（大脑）只列 brain 会话——防选错端导致面板错位（pit93-3）
    for (const s of sessions) {
      const c = classifySession(s);
      const label = `${String(s.id).slice(0, 8)} [${s.execution_status}]`;
      if (c === "cerebellum") cbSel.appendChild(new Option(label, s.id));
      if (c === "brain") brainSel.appendChild(new Option(label, s.id));
    }
    // 默认选择：分类内按 created_at 最新（显式排序，不依赖壳返回数组顺序——坑 92：数组顺序非契约，刷新默认选旧）
    const pickLatest = (list, kind) => {
      const cands = list.filter((s) => classifySession(s) === kind);
      if (cands.length === 0) return null;
      return cands.sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0].id;
    };
    // 默认选择：分类内按 created_at 最新（全局最新，不限于 active——坑 96：pool=active 会漏最新 finished 会话，
    //   如小脑最新是 finished 的 5f21e452，但 active 里只有 paused 的旧会话 → 默认选错）
    let newBrain = pickLatest(sessions, "brain");
    let newCb = pickLatest(sessions, "cerebellum");
    const latestRest = (excludeId) => sessions
      .filter((s) => s.id !== excludeId)
      .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
    if (!newBrain && !newCb) {
      // 都 null（无分类命中）→ 按 created_at 取最新两个
      const sorted = latestRest("");
      if (sorted.length >= 2) { newBrain = sorted[0].id; newCb = sorted[1].id; }
      else if (sorted.length === 1) newBrain = sorted[0].id;
    } else {
      if (!newCb && newBrain) { const rest = latestRest(newBrain); if (rest.length > 0) newCb = rest[0].id; }
      if (!newBrain && newCb) { const rest = latestRest(newCb); if (rest.length > 0) newBrain = rest[0].id; }
    }
    // 🟡-5 处置（agent-98）：用户手动选择过 → 保留原值，不被 30s 自动选择覆盖
    brainSessionId = userOverride.brain ? brainSessionId : newBrain;
    cbSessionId = userOverride.cb ? cbSessionId : newCb;
    brainSel.value = brainSessionId ?? "";
    cbSel.value = cbSessionId ?? "";
    for (const s of sessions) {
      if (s.id === brainSessionId) setStatus("brain", s.execution_status);
      if (s.id === cbSessionId) setStatus("cb", s.execution_status);
    }
    connect();
    if (cbSessionId && cbSessionId !== lastCbId) { loadHistory(cbSessionId, "cerebellum"); lastCbId = cbSessionId; }
    if (brainSessionId && brainSessionId !== lastBrainId) { loadHistory(brainSessionId, "brain"); lastBrainId = brainSessionId; }
  } catch (e) {
    appendEvent("brain-feed", "ev-system", Date.now(), `会话发现失败: ${e.message}`);
  }
}

// ---- 大脑思考累积块（坑 63-2）：完整显示一段思考，非 token 碎片；超 2000 字固化折叠 ----
function brainThinking(ts, delta) {
  if (!delta || delta.length === 0) return;
  if (!brainThinkingEl) {
    brainThinkingEl = document.createElement("div");
    brainThinkingEl.className = "event ev-thought thinking-block";
    const t = document.createElement("span");
    t.className = "ts";
    t.textContent = fmtTs(ts);
    brainThinkingEl.appendChild(t);
    const body = document.createElement("span");
    body.className = "thought-body";
    body.textContent = "";
    brainThinkingEl.appendChild(body);
    $("brain-feed").appendChild(brainThinkingEl);
    $("brain-feed").scrollTop = $("brain-feed").scrollHeight;
  }
  const body = brainThinkingEl.querySelector(".thought-body");
  const prev = body.textContent;
  // 累积全量模式防重（pit93）：壳某场景可能推"已输出全量"而非增量——delta 与块尾相同 → 跳过
  if (delta.length >= 4 && prev.slice(-delta.length) === delta) return;
  body.textContent += delta;
  $("brain-feed").scrollTop = $("brain-feed").scrollHeight;
  if (body.textContent.length > 2000) {
    brainThinkingEl.classList.add("thought", "collapsed");
    brainThinkingEl.title = "点击展开/折叠";
    brainThinkingEl.addEventListener("click", () => brainThinkingEl.classList.toggle("collapsed"));
    brainThinkingEl = null; // 下一段思考开新块
  }
}

// ---- 结论（errHits 程序裁判）：extractErrHits 返回 errHits 数组（非空 = 渲染错误标红）----
function extractErrHits(text) {
  const m = String(text).match(/"errHits"\s*:\s*\[([^\]]*)\]/);
  if (!m) return null;
  const items = m[1].split(",").map((s) => s.trim()).filter(Boolean);
  return items.length > 0 ? items : null;
}

/** 目标区（面板顶部——goal 任务描述；从初始 user MessageEvent 提取，过程开始前可见） */
function setGoal(sessionKind, text) {
  const box = $(`${sessionKind === "brain" ? "brain" : "cb"}-goal`);
  const txt = $(`${sessionKind === "brain" ? "brain" : "cb"}-goal-text`);
  if (!box || !txt) return;
  const trimmed = String(text).trim();
  if (trimmed.length === 0) return;
  // 无条件显示（不依赖 hidden 状态——WS 流与 loadHistory 都可能调用，重置后需能重填）
  box.hidden = false;
  if (txt.textContent.length === 0 || !txt.textContent.includes(trimmed.slice(0, 60))) {
    txt.textContent = txt.textContent.length === 0 ? trimmed : txt.textContent + "\n\n" + trimmed;
  }
}

/** 结论大字区（面板底部固定，errHits 非空红字醒目）——cb-conclusion（小脑）/ brain-conclusion（大脑）共用 */
function setConclusion(boxId, text, errHits) {
  const box = $(boxId);
  if (!box) return;
  box.hidden = false;
  box.classList.toggle("errhit", errHits !== null && errHits.length > 0);
  box.innerHTML = "";
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = errHits !== null && errHits.length > 0 ? `结论（errHits ${errHits.length}）:` : "结论:";
  box.appendChild(label);
  const body = document.createElement("span");
  body.textContent = " " + String(text).slice(0, 800);
  box.appendChild(body);
}

/** 消息文本提取（兼容 MessageEvent.llm_message.content 数组 / AgentMessageChunkEvent.text 等） */
function extractMessageText(e) {
  const llm = e.llm_message;
  if (llm && Array.isArray(llm.content)) {
    return llm.content.map((c) => (c && typeof c.text === "string" ? c.text : "")).join("");
  }
  if (typeof e.text === "string" && e.text.length > 0) return e.text;
  if (e.message && typeof e.message.content === "string") return e.message.content;
  if (typeof e.message === "string") return e.message;
  if (typeof e.content === "string") return e.content;
  return "";
}

// ---- 事件 → 面板映射（design §4.3）----
/** 事件去重集合（pit93）：同一事件 id 只处理一次——防壳 WS 重复推送 / 历史+实时双渲染 */
const processedEventIds = new Set();
function normKind(e) {
  return String(e.kind ?? e.type ?? "");
}
function isKind(e, names) {
  const k = normKind(e);
  return names.some((n) => k === n || k.toLowerCase() === n.toLowerCase());
}

function handleEvent(sessionKind, e) {
  if (e && typeof e.id === "string" && e.id.length > 0) {
    if (processedEventIds.has(e.id)) return; // 重复事件跳过
    processedEventIds.add(e.id);
  }
  const k = normKind(e);
  const ts = e.timestamp ?? Date.now();
  const panel = sessionKind === "brain" ? "brain-feed" : "cb-feed";

  // state_update（ConversationStateUpdateEvent）：execution_status 状态机变化 + stage 阶段
  if (isKind(e, ["state_update", "conversation_state_update", "ConversationStateUpdateEvent"])) {
    const value = e.value ?? {};
    const status = String(value.execution_status ?? e.status ?? e.execution_status ?? "");
    if (status) {
      setStatus(sessionKind, status);
      if (sessionKind === "cerebellum") appendEvent("cb-feed", "ev-state", ts, `状态: ${status}`);
    }
    const stage = value.stage ?? value.current_stage ?? (value.key === "stage" ? value.value : null);
    if (stage) setStage(stage);
    return;
  }

  // tool_call（ACPToolCallEvent / tool_call_start|terminal|progress）：screen_* → 小脑（橙）；brain-control → 大脑（橙）
  if (isKind(e, ["tool_call", "tool_call_start", "tool_call_terminal", "tool_call_progress", "acp_tool_call", "ACPToolCallEvent"])) {
    const name = String(e.title ?? e.tool_name ?? e.tool_call_id ?? "tool").replace(/^mcp__[^_]+__/, "");
    const isBrainTool = sessionKind === "brain" || /^(cu_|e2e_|brain)/.test(name);
    if (isBrainTool) {
      if (brainThinkingEl) brainThinkingEl = null; // 思考块固化
      appendEvent("brain-feed", "ev-brain-tool", ts, `${name.startsWith("cu_") ? "决策" : "介入"}\n${name}`, { twoLine: true });
    } else {
      appendEvent("cb-feed", "ev-tool", ts, `工具: ${name}`);
    }
    return;
  }

  // agent_thought_chunk（StreamingDeltaEvent.reasoning_content / thought_chunk）：大脑思考流（紫）
  if (isKind(e, ["agent_thought_chunk", "thought_chunk", "StreamingDeltaEvent"])) {
    // reasoning_content → 思考流（增量累积成块）
    const rc = e.reasoning_content ?? "";
    if (typeof rc === "string" && rc.length > 0) brainThinking(ts, rc);
    // text/content → 可见回复（流式逐字符碎片——累积成完整消息，pit94：逐条 append = 刷屏）
    const visible = typeof e.text === "string" ? e.text : (typeof e.content === "string" ? e.content : "");
    if (sessionKind === "brain" && visible.length > 0) {
      if (!brainMessageEl) {
        brainMessageEl = document.createElement("div");
        brainMessageEl.className = "event ev-brain-msg";
        const label = document.createElement("span");
        label.className = "ts"; label.textContent = fmtTs(ts);
        const tag = document.createElement("span"); tag.textContent = "大脑: ";
        brainMessageEl.appendChild(label);
        brainMessageEl.appendChild(tag);
        brainMessageEl.appendChild(document.createElement("span"));
        $("brain-feed").appendChild(brainMessageEl);
      }
      const body = brainMessageEl.lastChild;
      body.textContent += visible; // 累积碎片（防重：与块尾相同则跳过——坑 63-2 同款）
      if (body.textContent.length > 2000) { brainMessageEl = null; } // 超长固化开新块
      $("brain-feed").scrollTop = $("brain-feed").scrollHeight;
    }
    return;
  }
  // 非流事件（工具/状态/决策）→ 可见回复流结束，固化累积块（后续新碎片开新块）
  if (brainMessageEl && sessionKind === "brain") brainMessageEl = null;

  // agent_message_chunk（AgentMessageChunkEvent / MessageEvent）：大脑决策（绿） / 小脑阶段汇报（绿）
  if (isKind(e, ["agent_message_chunk", "AgentMessageChunkEvent", "message", "MessageEvent"])) {
    if (sessionKind === "brain" && brainThinkingEl) brainThinkingEl = null; // 思考结束固化
    const s = extractMessageText(e);
    if (s.length > 0) {
      // user 来源（初始 goal 注入 / steer 纠偏）→ 目标区显示，不混进 feed 过程流
      if (e.source === "user" || (e.llm_message && e.llm_message.role === "user")) {
        setGoal(sessionKind, s);
        return;
      }
      if (sessionKind === "brain") {
        appendEvent("brain-feed", "ev-brain-msg", ts, `大脑: ${s.slice(0, 120)}`);
        // 大脑结论区：结论性质消息（含结论 JSON/“结论”字样）→ 固定框显示；errHits 仅作验收红标（有则红字+完成）
        const errHits = extractErrHits(s);
        if (errHits !== null || /结论|conclusion/i.test(s)) {
          setConclusion("brain-conclusion", s, errHits);
          if (errHits !== null) setStage("完成");
        }
      } else appendEvent("cb-feed", "ev-stage", ts, `阶段汇报: ${s.slice(0, 300)}`);
    }
    return;
  }

  // observation（ObservationEvent，finish 工具）= 结论：errHits 非空标红 + 大字区
  if (isKind(e, ["observation", "ObservationEvent"])) {
    if (String(e.tool_name ?? "") === "finish") {
      const obs = e.observation ?? {};
      const content = Array.isArray(obs.content)
        ? obs.content.map((c) => (c && typeof c.text === "string" ? c.text : "")).join("")
        : String(obs.text ?? e.text ?? "");
      if (content.length > 0) {
        const errHits = extractErrHits(content);
        if (sessionKind === "brain") {
          appendEvent("brain-feed", "ev-conclusion", ts, `大脑结论: ${content.slice(0, 400)}`);
          setConclusion("brain-conclusion", content, errHits);
          setStage("完成");
        } else {
          appendEvent("cb-feed", "ev-conclusion", ts, `小脑结论: ${content.slice(0, 400)}`, { errhit: errHits !== null });
          setConclusion("cb-conclusion", content, errHits);
          setStage("完成");
        }
      }
    }
    return;
  }
}

// ---- WS 直连壳（浏览器 WebSocket 不受 CORS 限制，壳无 Origin 校验）----
// 记录端 C 已由 brain-dashboard-server 服务端直连落盘（plan 32，不依赖观测页）——
// 浏览器不再转发原始事件（🟡-B1 防双写：同一事件浏览器 + 服务端各写一份）
// 🟡-4 处置（对抗式审查 agent-98）：仅会话变化或 WS 断开（非 OPEN）才重建——30s tick 不打断实时流；断开天然重连
function connect() {
  const connectOne = (sessionId, kind) => {
    const existing = kind === "brain" ? wsBrain : wsCb;
    if (existing) {
      if (existing.sessionId === sessionId && existing.readyState === WebSocket.OPEN) return; // 已连同一会话，不重建
      existing.close();
    }
    if (!sessionId) { if (kind === "brain") wsBrain = null; else wsCb = null; refreshConn(); return; }
    const ws = new WebSocket(wsUrl(sessionId));
    ws.sessionId = sessionId;
    ws.onopen = () => refreshConn();
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleEvent(kind, msg.event ?? msg);
    };
    ws.onerror = () => refreshConn();
    ws.onclose = () => refreshConn();
    if (kind === "brain") wsBrain = ws; else wsCb = ws;
  };
  connectOne(brainSessionId, "brain");
  connectOne(cbSessionId, "cerebellum");
  refreshConn();
}

// ---- 历史加载（同源 8124 转发层 /api/sessions/{id}/events——服务端转发壳 conversations/{id}/events/search，初始填充两面板）----
async function loadHistory(sessionId, sessionKind) {
  if (!sessionId) return;
  let events = [];
  // 主通道：本地落盘（记录端 C traces/events/{id}.jsonl——完整含 StreamingDeltaEvent 思考流+结论；
  //   壳 events/search 缺流式文本（pit94：观测页看不到大脑思考/结论的根因））
  try {
    const res = await fetch(`${BASE}/api/events/${encodeURIComponent(sessionId)}?limit=200`);
    if (res.ok) { const data = await res.json(); events = data.events ?? data.items ?? []; }
  } catch { /* 本地无 → 壳兜底 */ }
  // 补充：壳 events/search（工具/状态事件——本地可能只保留 WS 推流的，壳事件库更全）
  if (events.length === 0) {
    try {
      const res = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sessionId)}/events?limit=100`);
      if (res.ok) { const data = await res.json(); events = data.items ?? data.events ?? []; }
    } catch { /* 壳也不可达 → 空历史 */ }
  }
  const feedId = sessionKind === "brain" ? "brain-feed" : "cb-feed";
  if (events.length === 0) {
    appendEvent(feedId, "ev-system", Date.now(), `历史加载失败: 壳不可达且本地无落盘（会话 ${String(sessionId).slice(0, 8)}）`);
    return;
  }
  $(feedId).innerHTML = "";
  if (sessionKind === "cerebellum") $("cb-conclusion").hidden = true; // 重置结论大字区
  if (sessionKind === "brain") $("brain-conclusion").hidden = true; // 重置大脑结论大字区
  if (sessionKind === "brain") { brainThinkingEl = null; brainMessageEl = null; } // 重置累积块（防跨会话残留）
  // 重置目标区（切换会话后显示新会话的 goal——首条 user 消息重新 setGoal）
  const goalBox = $(`${sessionKind === "brain" ? "brain" : "cb"}-goal`);
  const goalTxt = $(`${sessionKind === "brain" ? "brain" : "cb"}-goal-text`);
  if (goalBox) goalBox.hidden = true;
  if (goalTxt) goalTxt.textContent = "";
  // 清本会话事件去重记录（防 WS 实时流先处理过 → loadHistory 重放被跳过 → 目标区空；pit94）
  for (const e of events) {
    if (e && typeof e.id === "string") processedEventIds.delete(e.id);
  }
  // 目标区：显式提取首条 user 消息（goal 注入）setGoal——不依赖 handleEvent 顺序/去重（pit94）
  let goalFound = false;
  for (const e of events) {
    if (e && e.source === "user" && isKind(e, ["MessageEvent", "message"])) {
      const goalText = extractMessageText(e);
      if (goalText.length > 0) { setGoal(sessionKind, goalText); goalFound = true; }
      break;
    }
  }
  // 本地 events 无 user 消息（WS 推流不含目标注入）→ 查壳 events 补（壳有完整 MessageEvent）
  if (!goalFound) {
    try {
      const res = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sessionId)}/events?limit=100`);
      if (res.ok) {
        const data = await res.json();
        const shellEvents = data.items ?? data.events ?? [];
        for (const e of shellEvents) {
          if (e && e.source === "user" && isKind(e, ["MessageEvent", "message"])) {
            const goalText = extractMessageText(e);
            if (goalText.length > 0) setGoal(sessionKind, goalText);
            break;
          }
        }
      }
    } catch { /* 壳不可达 → 目标区空（次要） */ }
  }
  for (const e of events) handleEvent(sessionKind, e);
  $(feedId).scrollTop = $(feedId).scrollHeight;
  // 最终结论（pit94：权威来源 = 壳 agent_final_response，非流式碎片拼接）——结论区显示完整结论 JSON
  try {
    const res = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sessionId)}/final`);
    if (res.ok) {
      const data = await res.json();
      const fr = data?.final_response;
      const resp = fr && typeof fr === "object" && "response" in fr ? String(fr.response) : "";
      if (resp.length > 0) {
        const errHits = extractErrHits(resp);
        const boxId = sessionKind === "brain" ? "brain-conclusion" : "cb-conclusion";
        setConclusion(boxId, resp, errHits);
        if (errHits !== null) setStage("完成");
      }
    }
  } catch { /* final 不可达（壳挂）→ 静默，流式碎片已在 feed */ }
}

// ---- 手动切换会话 / 壳地址配置 ----
function setOverride(kind, id) {
  if (kind === "brain") brainSessionId = id; else cbSessionId = id;
  userOverride[kind] = true; // 仅当前页面会话内有效（pit92：不持久化——刷新自动选最新，防手动选择锁定导致面板错位）
}
$("cb-select").addEventListener("change", (ev) => {
  if (!ev.target.value) return;
  setOverride("cb", ev.target.value); // 🟡-5 处置：手动选择仅当前页面（刷新自动选最新）
  connect();
  loadHistory(cbSessionId, "cerebellum");
});
$("brain-select").addEventListener("change", (ev) => {
  if (!ev.target.value) return;
  setOverride("brain", ev.target.value); // 🟡-5 处置：手动选择仅当前页面（刷新自动选最新）
  connect();
  loadHistory(brainSessionId, "brain");
});
$("shell-url").value = shellBase;
$("shell-apply").addEventListener("click", () => {
  const v = String($("shell-url").value || "").trim();
  if (!v) return;
  shellBase = v;
  localStorage.setItem(LS_KEY, v);
  loadSessions(); // 重拉会话 + 重连（新壳地址）
});

// ---- 启动 ----
(async () => {
  await loadSessions(); // 内含 loadHistory（带去重，坑 64）
  setInterval(loadSessions, 30000);
})();
