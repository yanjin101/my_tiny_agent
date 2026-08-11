// =============================================================================
// built-in-cli/service/brain-dashboard-server.ts — 观测页静态托管 + 消费层端点
// 形态：service manager 拉起的 node:http 长驻服务（端口 8124，plan 28）——
//   - 静态托管 src/openhands-client/brain-dashboard/（观测页资产，openhands-client 模块）
//   - GET /api/sessions           薄转发壳 /api/conversations/search（投影观测页字段）
//   - GET /api/sessions/{id}/events  薄转发壳 /api/conversations/{id}/events/search
//   - POST /api/events/{sessionId}   记录端 C（plan 30）：原始事件原样落盘 .mypi/traces/events/（浏览器转发）
//   - 壳不可达/非 2xx → 结构化错误 JSON（5xx + error 字段，可查，不崩）
// 边界：built-in-cli 独立包，严禁 import src/openhands-client（module-boundaries 红线）——
//   薄转发壳 REST 即可（浏览器经本服务同源访问，无 CORS）。
// 零外部依赖：node:http + 全局 fetch。测试友好：port 0 + fetchImpl 注入。
// 用法：node tsx <本文件> --port 8124（service manager 拉起）
// =============================================================================

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { appendFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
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
  /** 测试注入：fetch（默认全局） */
  fetchImpl?: typeof fetch;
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

export async function startBrainDashboardServer(options: BrainDashboardOptions = {}): Promise<BrainDashboardServer> {
  const staticDir = normalize(options.staticDir ?? STATIC_DIR);
  const eventsDir = normalize(options.eventsDir ?? EVENTS_DIR);
  const shellApiBase = (options.shellApiBase ?? process.env.SHELL_API_BASE ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const shellBaseUrl = (options.shellBaseUrl ?? process.env.SHELL_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);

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

  return {
    baseUrl,
    port,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
      }),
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
