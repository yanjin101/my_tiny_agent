// =============================================================================
// built-in-cli/service/brain-dashboard-server.ts — 观测页静态托管 + 消费层端点
// 形态：service manager 拉起的 node:http 长驻服务（端口 8124，plan 28）——
//   - 静态托管 src/openhands-client/brain-dashboard/（观测页资产，openhands-client 模块）
//   - GET /api/sessions           薄转发壳 /api/conversations/search（投影观测页字段）
//   - GET /api/sessions/{id}/events  薄转发壳 /api/conversations/{id}/events/search
//   - POST /api/events/{sessionId}   记录端 C（plan 30）：原始事件原样落盘 .mypi/traces/events/（浏览器转发）
//   - 记录端 C 服务端直连（plan 32）：轮询壳 REST /api/sessions → 对 active 会话
//     Node 24 全局 WebSocket 直连壳 /sockets/events/{id} → onmessage 原始事件 append 落盘
//     .mypi/traces/events/{id}.jsonl（不依赖浏览器观测页；幂等不重连 + 断开自动重连）
//   - 壳不可达/非 2xx → 结构化错误 JSON（5xx + error 字段，可查，不崩）
// 边界：built-in-cli 独立包，严禁 import src/openhands-client（module-boundaries 红线）——
//   薄转发壳 REST + 全局 WebSocket 即可（零外部依赖，node:http + undici 同源）。
// 零外部依赖：node:http + 全局 fetch/WebSocket。测试友好：port 0 + fetchImpl/WebSocketImpl 注入。
// 用法：node tsx <本文件> --port 8124（service manager 拉起）
// =============================================================================

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

// ---- 路径（去盘符硬编码，no-user-path 硬规则：SERVICE_PROJECT_ROOT ?? 本文件上溯 2 级）----
function detectProjectRoot(fromUrl: string): string {
  // 本文件位于 <项目根>/built-in-cli/service/ → 文件所在目录上溯 2 级 = 项目根
  return join(dirname(fileURLToPath(fromUrl)), "..", "..");
}

const PROJECT_ROOT = process.env.SERVICE_PROJECT_ROOT ?? detectProjectRoot(import.meta.url);
// 静态目录可注入（测试/自定义）；默认 = openhands-client 模块观测页资产（随仓库版本化）
const STATIC_DIR = process.env.BRAIN_DASHBOARD_STATIC_DIR ?? join(PROJECT_ROOT, "src", "openhands-client", "brain-dashboard");
// 原始事件落盘目录可注入（测试）；默认 <projectRoot>/.mypi/traces/events/（记录端 C，trace plan 30 目录分层）
const EVENTS_DIR = process.env.BRAIN_DASHBOARD_EVENTS_DIR ?? join(PROJECT_ROOT, ".mypi", "traces", "events");

/** 静态文件 MIME（纯静态，无新依赖） */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export interface BrainDashboardOptions {
  port?: number;
  host?: string;
  /** 静态目录（测试注入；默认 <projectRoot>/src/openhands-client/brain-dashboard） */
  staticDir?: string;
  /** 原始事件落盘目录（测试注入；默认 <projectRoot>/.mypi/traces/events） */
  eventsDir?: string;
  /** 壳 REST 地址（SHELL_API_BASE；默认 http://127.0.0.1:8000） */
  shellApiBase?: string;
  /** 壳地址（SHELL_BASE_URL；注入页面 window.SHELL_BASE_URL，观测页 WS 直连目标） */
  shellBaseUrl?: string;
  /** 壳 WS 基址（记录端 C 服务端直连；默认 ws://127.0.0.1:8000） */
  shellWsBase?: string;
  /** 测试注入：fetch（默认全局） */
  fetchImpl?: typeof fetch;
  /** 测试注入：WebSocket（默认全局 undici） */
  WebSocketImpl?: typeof WebSocket;
  /** 记录端 C 轮询间隔 ms（测试注入；默认 10000） */
  pollIntervalMs?: number;
}

export interface BrainDashboardServer {
  baseUrl: string;
  port: number;
  close(): Promise<void>;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

/** limit 查询参数：非正整数/NaN → null（调用方返回 400，不静默降级） */
function parseLimit(raw: string | null, fallback: number): number | null {
  const n = Number(raw ?? fallback);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, 100) : null;
}

/** 读请求体（node:http 流式；限 1MB 防滥用）——返回 utf-8 文本 */
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

/** sessionId 文件名安全校验（防路径穿越：禁止 /、\、..、空、控制字符、首字符点——events/<id>.jsonl 落盘用） */
function safeSessionId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
}

// ---------------------------------------------------------------------------
// 记录端 C 服务端直连（plan 32）：轮询壳 REST 取 active 会话 → WS 直连 → 原始事件落盘
// 不依赖浏览器观测页（观测页没开即无数据——e2e 实证）；Node 24 全局 WebSocket（undici 内置，
// 零外部依赖，module-boundaries 合规——不 import src/openhands-client，参考 transport-openhands.ts
// connectEventsWs 思路：URL 拼法 + 首消息 auth（可选）+ onclose 按引用清理）。
// ---------------------------------------------------------------------------

export interface EventCollectorOptions {
  /** 壳 REST 基址（http://127.0.0.1:8000） */
  shellApiBase: string;
  /** 壳 WS 基址（ws://127.0.0.1:8000） */
  shellWsBase: string;
  /** 原始事件落盘目录（.mypi/traces/events） */
  eventsDir: string;
  fetchImpl: typeof fetch;
  WebSocketImpl: typeof WebSocket;
  /** 轮询间隔 ms（默认 10000） */
  pollIntervalMs?: number;
  /** 日志（默认 console.warn） */
  log?: (msg: string) => void;
}

export interface EventCollector {
  /** 启动轮询（首轮立即执行，之后按 interval；幂等） */
  start(): void;
  /** 停止轮询 + 关闭全部 WS 连接（server close 时调用） */
  stop(): void;
}

export function createEventCollector(options: EventCollectorOptions): EventCollector {
  const log = options.log ?? ((msg: string) => console.warn(msg));
  const intervalMs = options.pollIntervalMs ?? 10_000;
  /** sessionId → WS（幂等：已连同一会话不重连；onclose 按引用清理） */
  const connections = new Map<string, WebSocket>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  let polling = false;

  const wsUrl = (sessionId: string): string => `${options.shellWsBase}/sockets/events/${sessionId}`;

  const appendEvent = (sessionId: string, text: string): void => {
    mkdirSync(options.eventsDir, { recursive: true });
    // 原样 append（不加工、不删除字段——event 语义忠实记录）；每行一个原始事件（JSONL，幂等追加）
    appendFileSync(join(options.eventsDir, `${sessionId}.jsonl`), text + "\n", "utf-8");
  };

  function connectSession(sessionId: string): void {
    let ws: WebSocket;
    try {
      ws = new options.WebSocketImpl(wsUrl(sessionId));
    } catch (e) {
      log(`[brain-dashboard] WS 连接失败（记录端 C）: ${String(e)}`);
      return;
    }
    connections.set(sessionId, ws);
    ws.onopen = () => {
      // 首消息 auth（对齐 transport-openhands connectEventsWs）：本地 agent-server 可能不需要，
      // 留 env 注入（SHELL_WS_API_KEY）——有 key 才发，无 key 不发
      const apiKey = process.env.SHELL_WS_API_KEY;
      if (apiKey !== undefined && apiKey.length > 0) {
        try {
          ws.send(JSON.stringify({ type: "auth", session_api_key: apiKey }));
        } catch {
          // 发送失败不掩盖（onerror/onclose 清理 → 下轮重连）
        }
      }
    };
    ws.onmessage = (ev: MessageEvent) => {
      // 壳事件为文本 JSON（sockets.py model_dump → 每事件一条 WS 消息）；非文本/空不落（JSONL 只收文本行）
      if (typeof ev.data !== "string") return;
      if (ev.data.length === 0) return;
      const text = ev.data; // 原样（不 trim——与 POST 路由 body 原样契约一致；空消息已跳过）
      try {
        // 🟡-B3：append 前 JSON 校验——壳 WS 消息若含内嵌换行/非 JSON，一行拆多行破坏 JSONL
        // （JSON 合法值不含字面换行，JSON.parse 失败即丢弃 + log，保证一行一事件）
        JSON.parse(text);
      } catch (e) {
        log(`[brain-dashboard] WS 消息非 JSON 丢弃: ${String(e)}`);
        return;
      }
      try {
        appendEvent(sessionId, text);
      } catch (e) {
        log(`[brain-dashboard] 原始事件落盘失败: ${String(e)}`);
      }
    };
    ws.onclose = () => {
      // 按引用判断——旧 WS 被 close() 时不得清掉新连接引用（防重连竞态丢事件流）
      if (connections.get(sessionId) === ws) connections.delete(sessionId);
    };
    ws.onerror = () => {
      // 观察侧：错误不崩；undici WS 错误后自行 close（onclose 清理 → 下轮轮询自动重连）
    };
  }

  /** 一轮轮询：取 active 会话 → 未连接则 WS 直连；轮询成功且会话不再 active → 断开清理 */
  async function poll(): Promise<void> {
    if (stopped || polling) return;
    polling = true;
    let data: unknown = null;
    try {
      const r = await options.fetchImpl(`${options.shellApiBase}/api/conversations/search?limit=100`, {
        // 壳响应超时 10s 兜底（对齐 shellFetch 🟡-7）：防轮询永久挂起
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) return; // 壳错误：保留现有连接（防误断），下轮重试
      const text = await r.text();
      if (text.length > 0) data = JSON.parse(text);
    } catch (e) {
      log(`[brain-dashboard] 轮询壳会话失败: ${String(e)}`);
      return; // 壳不可达：保留现有连接（防重连风暴/误断）
    } finally {
      polling = false;
    }
    // 🔴-B1：stop()（server close）发生在 poll await fetch 期间时，stop 已清 timer/connections——
    // 此处单点守卫：poll 完成 fetch 后不再 connectSession 重建连接（否则新 WS 永不被关 → 挂住进程）
    if (stopped) return;
    const items = (data as { items?: unknown } | null)?.items;
    // 🟡-B2：响应缺 items 数组（壳异常返回）→ 视为壳错误，保留连接下轮重试（与 :205/:210 语义统一）
    if (!Array.isArray(items)) return;
    const active: string[] = [];
    for (const c of items) {
      const rec = c as Record<string, unknown>;
      const id = rec?.id ?? rec?.conversation_id;
      const status = String(rec?.execution_status ?? "idle");
      if (id === undefined || id === null) continue;
      // active（running/paused——goal loop 运行中 / 刚停可 resume）会话才记录；finished/idle 不连
      if (status !== "running" && status !== "paused") continue;
      const sid = String(id);
      if (!safeSessionId(sid)) continue; // 防路径穿越（events/<id>.jsonl 落盘）
      active.push(sid);
      if (!connections.has(sid)) connectSession(sid); // 幂等：已连同一会话不重连
    }
    // 清理：轮询成功且会话不再 active → 断开（会话结束/非活动）。轮询失败不清理（防误断）。
    for (const [sid, ws] of connections) {
      if (!active.includes(sid)) {
        try {
          ws.close();
        } catch {
          // 关闭失败不掩盖
        }
        if (connections.get(sid) === ws) connections.delete(sid);
      }
    }
  }

  return {
    start: () => {
      if (timer !== null) return; // 幂等
      void poll(); // 首轮立即（start 后不等第一个 interval）
      timer = setInterval(() => void poll(), intervalMs);
    },
    stop: () => {
      stopped = true;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      for (const ws of connections.values()) {
        try {
          ws.close();
        } catch {
          // 关闭失败不掩盖
        }
      }
      connections.clear();
    },
  };
}

export async function startBrainDashboardServer(options: BrainDashboardOptions = {}): Promise<BrainDashboardServer> {
  const staticDir = normalize(options.staticDir ?? STATIC_DIR);
  const eventsDir = normalize(options.eventsDir ?? EVENTS_DIR);
  const shellApiBase = (options.shellApiBase ?? process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const shellBaseUrl = (options.shellBaseUrl ?? process.env.SHELL_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const shellWsBase = (options.shellWsBase ?? process.env.SHELL_WS_BASE ?? "ws://127.0.0.1:8000").replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
  const WebSocketImpl = options.WebSocketImpl ?? WebSocket;
  const pollIntervalMs = options.pollIntervalMs ?? 10_000;

  /**
   * 壳转发：fetch 壳端点 → JSON。失败/非 2xx/非 JSON → 结构化错误响应（5xx，可查，不崩），
   * 返回 null 表示错误已写响应（调用方直接 return）。
   */
  async function shellFetch(res: ServerResponse, shellPath: string): Promise<unknown | null> {
    let r: Response;
    try {
      // 🟡-7 处置（对抗式审查 agent-98）：壳响应超时 10s 兜底（AbortSignal.timeout），防转发永久挂起泄漏连接
      r = await fetchImpl(`${shellApiBase}${shellPath}`, { signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      json(res, 502, {
        ok: false,
        code: "ERR_BRAIN_DASHBOARD_SHELL_UNREACHABLE",
        message: `壳不可达（${shellApiBase}）: ${message}`,
      });
      return null;
    }
    if (!r.ok) {
      json(res, 502, {
        ok: false,
        code: "ERR_BRAIN_DASHBOARD_SHELL_ERROR",
        message: `壳返回 ${r.status} ${shellPath}`,
      });
      return null;
    }
    const text = await r.text();
    if (text.length === 0) return {};
    try {
      return JSON.parse(text);
    } catch {
      json(res, 502, { ok: false, code: "ERR_BRAIN_DASHBOARD_SHELL_BAD_RESPONSE", message: `壳响应非 JSON（${shellPath}）` });
      return null;
    }
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const path = url.pathname;
    const method = req.method ?? "GET";

    // ---- GET /api/sessions — 会话列表（薄转发壳 conversations/search，投影观测页依赖字段）----
    if (method === "GET" && path === "/api/sessions") {
      const limit = parseLimit(url.searchParams.get("limit"), 20);
      if (limit === null) {
        json(res, 400, { ok: false, code: "ERR_BRAIN_DASHBOARD_PARAM", message: "limit 必须是正整数" });
        return;
      }
      const data = await shellFetch(res, `/api/conversations/search?limit=${limit}`);
      if (data === null) return;
      const items = (data as Record<string, unknown>)?.items;
      const sessions = Array.isArray(items)
        ? items
            .map((c) => {
              const rec = c as Record<string, unknown>;
              const id = rec?.id ?? rec?.conversation_id;
              if (id === undefined || id === null) return null;
              return {
                id: String(id),
                execution_status: String(rec?.execution_status ?? "idle"),
                title: typeof rec?.title === "string" ? rec.title : null,
                created_at: typeof rec?.created_at === "string" ? rec.created_at : undefined,
                updated_at: typeof rec?.updated_at === "string" ? rec.updated_at : undefined,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : [];
      json(res, 200, { ok: true, sessions });
      return;
    }

    // ---- GET /api/sessions/{id}/events — 会话历史（薄转发壳 events/search，透传 items）----
    if (method === "GET" && path.startsWith("/api/sessions/") && path.endsWith("/events")) {
      // 🟡-10 处置（对抗式审查 agent-98）：pathname 保留 %XX 不解码，先 decode 再 encode 防双重编码（含 % 的 id）
      let id;
      try { id = decodeURIComponent(path.slice("/api/sessions/".length, -"/events".length)); }
      catch { id = ""; } // 非法 %XX → 404
      if (id.length === 0) {
        json(res, 404, { ok: false, code: "ERR_BRAIN_DASHBOARD_NOT_FOUND", message: `no route: ${method} ${path}` });
        return;
      }
      const limit = parseLimit(url.searchParams.get("limit"), 100);
      if (limit === null) {
        json(res, 400, { ok: false, code: "ERR_BRAIN_DASHBOARD_PARAM", message: "limit 必须是正整数" });
        return;
      }
      const data = await shellFetch(res, `/api/conversations/${encodeURIComponent(id)}/events/search?limit=${limit}`);
      if (data === null) return;
      const items = (data as Record<string, unknown>)?.items;
      json(res, 200, { ok: true, items: Array.isArray(items) ? items : [] });
      return;
    }

    // ---- GET /api/sessions/{id}/final — 大脑最终结论（转发壳 agent_final_response——结论区权威来源，pit94：
    //     壳 events/search 缺流式文本、本地 events 是碎片——final_response 是完整结论 JSON）----
    if (method === "GET" && path.startsWith("/api/sessions/") && path.endsWith("/final")) {
      let id;
      try { id = decodeURIComponent(path.slice("/api/sessions/".length, -"/final".length)); }
      catch { id = ""; }
      if (id.length === 0) {
        json(res, 404, { ok: false, code: "ERR_BRAIN_DASHBOARD_NOT_FOUND", message: `no route: ${method} ${path}` });
        return;
      }
      const data = await shellFetch(res, `/api/conversations/${encodeURIComponent(id)}/agent_final_response`);
      if (data === null) return;
      json(res, 200, { ok: true, final_response: data });
      return;
    }

    // ---- GET /api/events/{sessionId} — 本地历史回退（读记录端 C 落盘 traces/events/，壳挂时观测页仍可看历史）----
    if (method === "GET" && path.startsWith("/api/events/")) {
      let id: string;
      try { id = decodeURIComponent(path.slice("/api/events/".length)); }
      catch { id = ""; } // 非法 %XX → 400
      if (!safeSessionId(id)) {
        json(res, 400, { ok: false, code: "ERR_BRAIN_DASHBOARD_PARAM", message: "sessionId 非法（文件名安全校验失败）" });
        return;
      }
      const limit = parseLimit(url.searchParams.get("limit"), 200) ?? 200;
      try {
        const file = join(eventsDir, `${id}.jsonl`);
        if (!existsSync(file)) { json(res, 200, { ok: true, events: [], total: 0 }); return; }
        const raw = readFileSync(file, "utf-8");
        const lines = raw.split("\n").filter((l) => l.trim().length > 0);
        const tail = lines.slice(-limit);
        const events = tail.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x !== null);
        json(res, 200, { ok: true, events, total: lines.length });
      } catch (e) {
        json(res, 500, { ok: false, code: "ERR_BRAIN_DASHBOARD_EVENTS_READ", message: `本地事件读取失败: ${e instanceof Error ? e.message : String(e)}` });
      }
      return;
    }

    // ---- POST /api/events/{sessionId} — 记录端 C：原始事件原样落盘（trace plan 30，浏览器转发）----
    if (method === "POST" && path.startsWith("/api/events/")) {
      let id: string;
      try { id = decodeURIComponent(path.slice("/api/events/".length)); }
      catch { id = ""; } // 非法 %XX → 400
      if (!safeSessionId(id)) {
        json(res, 400, { ok: false, code: "ERR_BRAIN_DASHBOARD_PARAM", message: "sessionId 非法（文件名安全校验失败）" });
        return;
      }
      let body: string;
      try { body = await readBody(req); }
      catch (e) {
        json(res, 400, { ok: false, code: "ERR_BRAIN_DASHBOARD_PARAM", message: `请求体读取失败: ${e instanceof Error ? e.message : String(e)}` });
        return;
      }
      try {
        mkdirSync(eventsDir, { recursive: true });
        // 原样 append（不加工、不删除字段——event 语义忠实记录）；每行一个原始事件（JSONL）
        appendFileSync(join(eventsDir, `${id}.jsonl`), body + "\n", "utf-8");
        json(res, 200, { ok: true });
      } catch (e) {
        // 记录端失败隔离：只 warn 不崩（服务继续），返回 5xx 可查
        console.warn(`[brain-dashboard] 原始事件落盘失败: ${String(e)}`);
        json(res, 500, { ok: false, code: "ERR_BRAIN_DASHBOARD_EVENTS_WRITE", message: "原始事件落盘失败" });
      }
      return;
    }

    // ---- 静态托管（观测页资产；HTML 注入壳地址 window.SHELL_BASE_URL）----
    if (method === "GET" && !path.startsWith("/api/")) {
      const rel = path === "/" ? "brain-dashboard.html" : path.replace(/^\/+/, "");
      // 路径穿越防护：normalize 后必须落在 staticDir 子树内（带分隔符边界——防同前缀兄弟目录命中）
      const root = staticDir + sep;
      const file = normalize(join(staticDir, rel));
      try {
        // stat().isFile() 防目录（readFileSync 目录抛 EISDIR → async handler 内 unhandled rejection 崩进程）
        if (rel.length === 0 || (file !== normalize(staticDir) && !file.startsWith(root)) || !statSync(file).isFile()) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("not found");
          return;
        }
        const body = readFileSync(file);
        res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
        // 注入壳地址（页面 WS 直连目标 + 配置项默认值）——转义 < >：JSON.stringify 不转义，
        // shellBaseUrl 含 </script> 会逃逸出 script 块（同源 XSS）
        if (extname(file) === ".html" && body.toString("utf-8").includes("</head>")) {
          const safe = JSON.stringify(shellBaseUrl).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
          const injected = body
            .toString("utf-8")
            .replace("</head>", `<script>window.SHELL_BASE_URL = ${safe};</script></head>`);
          res.end(injected);
          return;
        }
        res.end(body);
      } catch {
        // 任何 I/O 异常（文件被删/权限/符号链接）→ 404，不崩进程
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found");
      }
      return;
    }

    json(res, 404, { ok: false, code: "ERR_BRAIN_DASHBOARD_NOT_FOUND", message: `no route: ${method} ${path}` });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8124, options.host ?? "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : options.port ?? 8124;
  const baseUrl = `http://127.0.0.1:${port}`;

  // 记录端 C 服务端直连（plan 32）：轮询壳 REST → WS 直连 → 原始事件落盘（不依赖浏览器观测页）
  const collector = createEventCollector({
    shellApiBase,
    shellWsBase,
    eventsDir,
    fetchImpl,
    WebSocketImpl,
    pollIntervalMs,
    log: (msg) => console.warn(msg),
  });
  collector.start();

  return {
    baseUrl,
    port,
    close: async () => {
      // 停止轮询 + 关闭全部 WS 连接（否则 undici WS 是活跃 handle 挂住进程）
      collector.stop();
      await new Promise<void>((done) => {
        server.close(() => done());
      });
    },
  };
}

// ---- CLI 入口（被 service manager 拉起：node tsx <本文件> --port 8124）----
if (import.meta.main) {
  const args = process.argv.slice(2);
  const argVal = (n: string, d: string): string => {
    const i = args.indexOf(n);
    return i !== -1 && args[i + 1] ? args[i + 1] : d;
  };
  const port = Number(argVal("--port", "8124"));
  const s = await startBrainDashboardServer({ port });
  process.stderr.write(
    `[brain-dashboard] 启动 OK ${s.baseUrl}（静态 ${STATIC_DIR}，壳 API ${process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000"}）\n`,
  );
  // 信号兜底（防孤儿，坑 51）：service stop 的 taskkill /T 是主路径，此处兜底
  process.on("SIGINT", async () => {
    await s.close();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    await s.close();
    process.exit(0);
  });
  process.on("uncaughtException", (e) => {
    process.stderr.write(`[brain-dashboard] uncaught: ${e?.stack ?? String(e)}\n`);
  });
}
