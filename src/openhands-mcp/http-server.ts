// =============================================================================
// src/openhands-mcp/http-server.ts — service 模式端点（--http --port 长驻）
// 形态（plan 27 / design v2，用户拍板）：openhands-mcp 是 service 级，
//   HTTP JSON API：POST /api/command {name, args} → {status:"ok",data} /
//   {status:"error",code,message}——与 CLI 共享注册表 + handler（零逻辑分叉），
//   **client 生命周期例外**（plan 32 记录端 B）：goal/cleanup/finish 命令走 goal
//   会话级 client 特判（goal start/resume 保活 + TraceRecorder 挂载，stop/cleanup/
//   finish/自然完成释放）；其余命令仍 runCommand call 级（CLI 模式行为不变）。
//   help 是 CLI 专属（顶层契约），HTTP 不暴露。
// 实现：node:http 原生 createServer（对齐 openhands-tools/http-mcp.ts，不引 Express）。
// 日志：console.error 到 stderr（service 日志经 service manager 管理，不硬编码路径）。
// 契约：HTTP 一律 200 + 业务 status 字段（未知名/缺参/非法 body → status:"error"）。
// =============================================================================

import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";

import { runCommand } from "./cli.ts";
import { buildRegistry } from "./registry.ts";
import { createGoalSessionManager } from "./goal-session.ts";
import type { CliOptions, CommandResult } from "./types.ts";
import type { OpenHandsClient } from "../openhands-client/index.ts";

export interface HttpApiServerOptions {
  /** 监听端口（长驻，service 分配；测试传 0 = 自动分配） */
  port: number;
  stateDir: string;
  projectRoot?: string;
  /** TraceRecorder 落盘目录（测试注入；默认 <projectRoot>/.mypi/traces/conversations/——记录端 B，plan 32） */
  tracesDir?: string;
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
  // goal 会话级 client + TraceRecorder 生命周期（plan 32 记录端 B）——App scope 单例（整个 http-server 一个 goal 会话）
  const goalSession = createGoalSessionManager({
    ...(options.tracesDir !== undefined ? { tracesDir: options.tracesDir } : {}),
    log,
  });

  /**
   * 命令分派：goal/cleanup/finish 命令走 goal 会话级 client 生命周期特判（plan 32），
   * 其余命令走 runCommand（call 级 client——CLI 模式行为不变）。
   * goal 是后台自治 loop（agent-server 侧跑），goal start 完成即 close 会杀死 TraceRecorder
   * 事件源——goal 会话 client 保活至 stop/cleanup/finish/自然完成（recorder.dispose + client.close）。
   */
  async function dispatchCommand(name: string, flags: Record<string, string | undefined>): Promise<CommandResult> {
    const registry = buildRegistry(cliOptions);
    const entry = registry.get(name);
    const runWith = async (client: OpenHandsClient): Promise<CommandResult> => {
      if (entry === undefined) {
        return { status: "error", code: "ERR_OPENHANDS_MCP_UNKNOWN_CMD", message: `未知命令: ${name}（help 查看命令表）` };
      }
      const out = await entry.handler({ positionals: [], flags, client, log });
      return JSON.parse(out.out) as CommandResult;
    };

    if (name === "goal") {
      const action = flags["action"];
      if (action === "start" || action === "resume") {
        // 🔴-A1：已有活会话（重复 start / resume 作用于非预期状态，断言必失败）→ 走 call 级兜底
        // （独立 client 从状态文件恢复后返回对应断言错误），**不碰活会话**——绝不先释放再重建。
        if (goalSession.get() !== null) {
          return runCommand(name, flags, [], cliOptions);
        }
        // 保活：acquire（makeClient + recorder 挂载，先于 handler——recorder 收到 goalStart 的
        // RUNNING 事件即 openRun，session_id 已就绪）→ handler → 成功保持不 close / 失败释放
        const gs = await goalSession.acquire(cliOptions);
        try {
          const result = await runWith(gs.client);
          if (result.status !== "ok") await goalSession.release(); // 校验失败（缺 objective 等）→ 无 goal 会话
          return result;
        } catch (e) {
          await goalSession.release();
          throw e;
        }
      }
      if (action === "stop") {
        const gs = goalSession.get();
        if (gs !== null) {
          // 🔴-A2：仅成功（→PAUSED）释放——失败（状态断言/壳错误）不碰活会话，留给自然完成兜底
          const result = await runWith(gs.client);
          if (result.status !== "ok") return result;
          await goalSession.release();
          return result;
        }
        // 无 goal 会话（http-server 重启后）→ call 级兜底（runCommand 内 makeClient + close）
        return runCommand(name, flags, [], cliOptions);
      }
      // 其它 action（缺 action/未知 action）→ call 级
      return runCommand(name, flags, [], cliOptions);
    }

    // cleanup/finish：🔴-A2 仅成功（→IDLE/FINISHED）释放——失败不碰活会话；无 goal 会话 → call 级
    if ((name === "cleanup" || name === "finish") && goalSession.get() !== null) {
      const result = await runWith(goalSession.get()!.client);
      if (result.status !== "ok") return result;
      await goalSession.release();
      return result;
    }

    return runCommand(name, flags, [], cliOptions);
  }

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
          dispatchCommand(name, flags),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`命令 ${name} 执行超时（${timeoutMs}ms）`)), timeoutMs),
          ),
        ]);
        sendJson(res, 200, result);
      } catch (e) {
        // 命令异常/超时兜底——按命令语义释放（🔴-A2 一致性）：
        // - goal start/resume：acquire 已创建但 handler 抛错 / 30s 超时 → 释放新建的 goal 会话防泄漏
        //   （dispatch 内 catch 已处理 handler 抛错，此处兜底 acquire 抛错 + 超时路径，release 幂等）
        // - 其他命令（stop/cleanup/finish 失败）**不释放活会话**——失败留给自然完成兜底或下次命令；
        //   超时竞态注记：超时后 handler 未取消（壳侧可能仍在跑 loop），保守保留连接不误杀
        if (name === "goal" && (flags["action"] === "start" || flags["action"] === "resume")) {
          await goalSession.release();
        }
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
      // 释放 goal 会话（recorder.dispose + client.close）——server 关闭即断开 goal client WS
      await goalSession.release();
      // closeAllConnections：断开 keep-alive 连接（fetch 默认复用连接，否则 close 回调等连接自然超时挂起）
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
