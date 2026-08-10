// =============================================================================
// src/openhands-mcp/http-server.ts — service 模式端点（--http --port 长驻）
// 形态（plan 27 / design v2，用户拍板）：openhands-mcp 是 service 级，
//   HTTP JSON API：POST /api/command {name, args} → {status:"ok",data} /
//   {status:"error",code,message}——**包 runCommand 纯函数**（与 CLI 共享注册表 +
//   handler + client 生命周期，零逻辑分叉）。help 是 CLI 专属（顶层契约），HTTP 不暴露。
// 实现：node:http 原生 createServer（对齐 openhands-tools/http-mcp.ts，不引 Express）。
// 日志：console.error 到 stderr（service 日志经 service manager 管理，不硬编码路径）。
// 契约：HTTP 一律 200 + 业务 status 字段（未知名/缺参/非法 body → status:"error"）。
// =============================================================================

import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";

import { runCommand } from "./cli.ts";
import type { CliOptions } from "./types.ts";

export interface HttpApiServerOptions {
  /** 监听端口（长驻，service 分配；测试传 0 = 自动分配） */
  port: number;
  stateDir: string;
  projectRoot?: string;
  /** 测试注入：client 工厂（默认 createOpenHandsClient） */
  clientFactory?: CliOptions["clientFactory"];
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface HttpApiServer {
  /** 实际监听端口（0 = 自动分配时读取） */
  port: number;
  close(): Promise<void>;
}

/** 读取请求 body（JSON）——流式收集，非法 JSON 返回 null */
function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      if (raw.trim().length === 0) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** 启动 HTTP JSON API 长驻 server（service 模式；--http --port 由 main.ts 分支进入） */
export async function startHttpApiServer(options: HttpApiServerOptions): Promise<HttpApiServer> {
  const { port, log: logFn } = options;
  const log = logFn ?? ((msg: string) => process.stderr.write(msg + "\n"));
  const cliOptions: CliOptions = {
    stateDir: options.stateDir,
    ...(options.projectRoot !== undefined ? { projectRoot: options.projectRoot } : {}),
    ...(options.clientFactory !== undefined ? { clientFactory: options.clientFactory } : {}),
  };

  const server: HttpServer = createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/api/command") {
      const body = await readJsonBody(req);
      let name: unknown;
      let args: unknown;
      if (body === null || typeof body !== "object") {
        name = undefined;
        args = undefined;
      } else {
        name = (body as { name?: unknown }).name;
        args = (body as { args?: unknown }).args;
      }
      if (typeof name !== "string" || name.length === 0) {
        sendJson(res, 200, { status: "error", code: "ERR_OPENHANDS_MCP_INVALID_PARAMS", message: "body 需 {name, args}（name 必填字符串）" });
        return;
      }
      if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) {
        sendJson(res, 200, { status: "error", code: "ERR_OPENHANDS_MCP_INVALID_PARAMS", message: "args 须为对象（Record<string,string>）" });
        return;
      }
      // args（Record<string, unknown>）→ flags（Record<string, string|undefined>——值与 CLI parseArgs 同语义）
      const flags: Record<string, string | undefined> = {};
      if (args !== undefined) {
        for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
          if (v !== undefined && typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") {
            sendJson(res, 200, { status: "error", code: "ERR_OPENHANDS_MCP_INVALID_PARAMS", message: `args.${k} 须为 string/number/boolean（契约 Record<string,string>）` });
            return;
          }
          flags[k] = v === undefined ? undefined : String(v);
        }
      }
      try {
        // 请求级超时（对齐旧 openhands-tools http-mcp 的 30s 包装，审查 🟡-1）：
        // 防 OPENHANDS_BASE_URL 指向宕机/无响应壳时 handler 无限挂起（client.close() 永不执行）
        const timeoutMs = 30_000;
        const result = await Promise.race([
          runCommand(name, flags, [], cliOptions),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`命令 ${name} 执行超时（${timeoutMs}ms）`)), timeoutMs),
          ),
        ]);
        sendJson(res, 200, result);
      } catch (e) {
        // runCommand 兜底（超时/异常——HTTP 边界不裸抛）
        sendJson(res, 200, {
          status: "error",
          code: "ERR_OPENHANDS_MCP",
          message: e instanceof Error ? e.message : String(e),
        });
      }
      return;
    }
    sendJson(res, 404, { status: "error", code: "ERR_OPENHANDS_MCP_UNKNOWN_CMD", message: `未知端点: ${req.method} ${req.url ?? ""}（仅 POST /api/command）` });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (e: Error) => {
      if (server.listening) {
        // listen 成功后：错误记日志，不 reject（已 settle 的 promise reject 是 no-op）
        log(`[openhands-mcp] http server 错误: ${e.message}`);
      } else {
        reject(e);
      }
    });
    server.listen(port, "127.0.0.1", () => resolve());
  });
  log(`[openhands-mcp] HTTP service 监听 http://127.0.0.1:${(server.address() as { port: number }).port}（POST /api/command）`);

  return {
    port: (server.address() as { port: number }).port,
    async close() {
      // closeAllConnections：断开 keep-alive 连接（fetch 默认复用连接，否则 close 回调等连接自然超时挂起）
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
