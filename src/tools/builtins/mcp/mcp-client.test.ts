// =============================================================================
// 测试：MCP 客户端模块（types/JSON-RPC 收发/配置解析/错误分支）
// 用假 MCP server 脚本（node 子进程）验证协议链路，不依赖真实 MCP 安装。
// =============================================================================

import { strict as assert } from "node:assert";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { McpClient, McpClientError } from "./mcp-client.ts";
import { parseMcpConfig } from "./config.ts";

let passed = 0;
let failed = 0;

function doTest(name: string, fn: () => void | Promise<void>) {
  try {
    const r = fn();
    if (r && typeof (r as Promise<void>).then === "function") {
      (r as Promise<void>)
        .then(() => { passed++; console.log(`  ✅ ${name}`); })
        .catch((e) => { failed++; console.error(`  ❌ ${name}: ${e.message}`); });
    } else {
      passed++; console.log(`  ✅ ${name}`);
    }
  } catch (e) {
    failed++; console.error(`  ❌ ${name}: ${(e as Error).message}`);
  }
}

/** 假 MCP server 脚本：读 JSON 行，对 initialize/tools/list/tools/call 返回固定响应 */
function fakeServerScript(script: string): string {
  const file = join(tmpdir(), `fake-mcp-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, script, "utf-8");
  return file;
}

const FAKE_SERVER_OK = `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1.0" } } }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "echo back", inputSchema: { type: "object" } }] } }) + "\\n");
  } else if (msg.method === "tools/call") {
    const args = msg.params.arguments || {};
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "echo:" + JSON.stringify(args) }] } }) + "\\n");
  }
});
`;

const FAKE_SERVER_ERROR = `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "boom" } }) + "\\n");
  }
});
`;

async function run() {
  console.log("\n=== MCP Client ===\n");

  // ---------- 配置解析 ----------
  doTest("parseMcpConfig：无 mcp 节 → 默认禁用", () => {
    const cfg = parseMcpConfig({});
    assert.equal(cfg.enabled, false);
    assert.deepEqual(Object.keys(cfg.servers), []);
  });

  doTest("parseMcpConfig：完整配置", () => {
    const cfg = parseMcpConfig({
      mcp: {
        enabled: true,
        servers: {
          windows: { command: "python.exe", args: ["-m", "windows_mcp", "serve"], enabled: true },
          browser: { command: "browser-use.exe", args: ["--mcp"], enabled: false },
        },
      },
    });
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.servers.windows.command, "python.exe");
    assert.equal(cfg.servers.browser.enabled, false);
  });

  doTest("parseMcpConfig：server 缺 enabled 默认 true", () => {
    const cfg = parseMcpConfig({ mcp: { enabled: true, servers: { s: { command: "x", args: [] } } } });
    assert.equal(cfg.servers.s.enabled, true);
  });

  doTest("parseMcpConfig：非法 server（无 command）跳过", () => {
    const cfg = parseMcpConfig({ mcp: { enabled: true, servers: { bad: { args: [] }, good: { command: "ok" } } } });
    assert.ok(!cfg.servers.bad);
    assert.ok(cfg.servers.good);
  });

  // ---------- JSON-RPC 收发（假 server） ----------
  doTest("initialize + callTool：协议链路", async () => {
    const script = fakeServerScript(FAKE_SERVER_OK);
    const client = new McpClient({ command: process.execPath, args: [script], enabled: true });
    try {
      const init = await client.initialize();
      assert.equal(init.serverInfo.name, "fake");
      const tools = await client.listTools();
      assert.equal(tools.length, 1);
      assert.equal(tools[0].name, "echo");
      const result = await client.callTool("echo", { x: 1 });
      const text = result.content?.[0]?.text ?? "";
      assert.ok(text.includes("echo:"));
      assert.ok(text.includes('"x":1'));
    } finally {
      client.close();
    }
  });

  doTest("server 返回错误 → McpClientError", async () => {
    const script = fakeServerScript(FAKE_SERVER_ERROR);
    const client = new McpClient({ command: process.execPath, args: [script], enabled: true });
    try {
      await assert.rejects(client.initialize(), (e: unknown) => {
        assert.ok(e instanceof McpClientError);
        assert.equal((e as McpClientError).code, "ERR_MCP_SERVER_ERROR");
        return true;
      });
    } finally {
      client.close();
    }
  });

  doTest("spawn 失败（命令不存在）→ McpClientError ERR_MCP_SPAWN_FAILED", async () => {
    const client = new McpClient({ command: "nonexistent-cmd-xyz", args: [], enabled: true });
    try {
      await assert.rejects(client.initialize(), (e: unknown) => {
        assert.ok(e instanceof McpClientError);
        assert.equal((e as McpClientError).code, "ERR_MCP_SPAWN_FAILED");
        return true;
      });
    } finally {
      client.close();
    }
  });

  doTest("未初始化直接 callTool → ERR_MCP_NOT_INIT", async () => {
    const script = fakeServerScript(FAKE_SERVER_OK);
    const client = new McpClient({ command: process.execPath, args: [script], enabled: true });
    try {
      await assert.rejects(client.callTool("echo", {}), (e: unknown) => {
        assert.ok(e instanceof McpClientError);
        assert.equal((e as McpClientError).code, "ERR_MCP_NOT_INIT");
        return true;
      });
    } finally {
      client.close();
    }
  });

  console.log(`\nMCP Client: ${passed} 通过, ${failed} 失败\n`);
  if (failed > 0) process.exitCode = 1;
}

export async function runMcpClientTests(): Promise<void> {
  await run();
}
