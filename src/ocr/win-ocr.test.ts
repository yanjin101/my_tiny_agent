// =============================================================================
// 测试：openhands-ocr win 通道（WinOcrServer mock + win-ocr.py 真实冒烟）
// 覆盖（plan 验收标准）：
//   1 WinOcrServer 队列串行（两次 ocr 依次响应，协议 P:/F: 断言）
//   2 崩溃自愈（exit 后再次 ocr 自动重启）
//   3 协议：Buffer → P:base64 / string → F:path
//   4 win-ocr.py 真实 OCR 冒烟（生成测试图 → 识别 → 断言文本；venv 不可用则跳过）
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";

import { WinOcrServer, resolveVenvPy, winOcrImage } from "./win-ocr.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 openhands-ocr（win 通道）");

  // ---- mock ChildProcess（WinOcrServer spawnImpl 注入；真实 stream 让 readline 正常工作）----
  function makeMockProc() {
    const calls: string[] = [];
    const listeners: Record<string, Array<() => void>> = {};
    const stdout = new Readable({ read() {} });
    const stdin = new Writable({
      write(chunk: Buffer, _enc: unknown, cb: () => void) {
        calls.push(chunk.toString().trim());
        // 模拟子进程响应（收到行后回 JSON）
        const line = chunk.toString().trim();
        if (line.startsWith("P:") || line.startsWith("F:")) {
          setTimeout(() => {
            stdout.push(JSON.stringify({ ok: true, lines: [{ text: "mock-ocr", x: 0, y: 0, w: 10, h: 10 }], lang: "zh-Hans-CN", ms: 5 }) + "\n");
          }, 5);
        }
        cb();
      },
    });
    const stderr = new Writable({ write(_c: Buffer, _e: unknown, cb: () => void) { cb(); } });
    const proc = {
      stdin,
      stdout,
      stderr,
      kill: () => { proc.emit("exit"); },
      on: (ev: string, h: () => void) => {
        (listeners[ev] ??= []).push(h);
      },
      emit: (ev: string) => {
        for (const h of listeners[ev] ?? []) h();
      },
      calls,
    };
    return proc;
  }

  test("WinOcrServer：Buffer → P:base64 / string → F:path（协议断言）", async () => {
    const mock = makeMockProc();
    const server = new WinOcrServer({
      projectRoot: process.cwd(),
      venvPy: "mock-python",
      spawnImpl: (() => mock) as never,
    });
    const r1 = await server.ocr(Buffer.from("png-bytes"));
    assert.equal(r1.ok, true);
    assert.equal(mock.calls[0]!.startsWith("P:"), true, "Buffer 走 P:base64");
    const r2 = await server.ocr("test.png");
    assert.equal(r2.ok, true);
    assert.equal(mock.calls[1]!.startsWith("F:"), true, "string 走 F:path");
    server.close();
  });

  test("WinOcrServer：队列串行（两次请求依次响应）", async () => {
    const mock = makeMockProc();
    const server = new WinOcrServer({
      projectRoot: process.cwd(),
      venvPy: "mock-python",
      spawnImpl: (() => mock) as never,
    });
    const p1 = server.ocr(Buffer.from("a"));
    const p2 = server.ocr(Buffer.from("b"));
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(mock.calls.length, 2, "两次请求入队");
    server.close();
  });

  test("WinOcrServer：崩溃自愈（exit 后再次 ocr 自动重启）", async () => {
    let spawnCount = 0;
    const procs: Array<ReturnType<typeof makeMockProc>> = [];
    const server = new WinOcrServer({
      projectRoot: process.cwd(),
      venvPy: "mock-python",
      spawnImpl: (() => {
        spawnCount++;
        const p = makeMockProc();
        procs.push(p);
        return p;
      }) as never,
    });
    const r1 = await server.ocr(Buffer.from("x"));
    assert.equal(r1.ok, true);
    // 模拟崩溃（exit）→ 清引用
    procs[0]!.emit("exit");
    // 再次 ocr → 应重启（spawn 第二次）并成功
    const r2 = await server.ocr(Buffer.from("y"));
    assert.equal(r2.ok, true);
    assert.equal(spawnCount, 2, "崩溃后自动重启");
    server.close();
  });

  test("win-ocr.py 真实 OCR 冒烟（venv 可用才跑；生成测试图 → 识别 → 断言）", async () => {
    const projectRoot = process.cwd();
    const venvPy = resolveVenvPy(projectRoot);
    if (!existsSync(venvPy)) {
      console.log("  ⏭️  venv 不可用，跳过真实冒烟");
      return;
    }
    // 生成测试图（PIL）
    const { execFileSync } = await import("node:child_process");
    const imgPath = join(projectRoot, "src", "ocr", "test-ocr.png");
    execFileSync(venvPy, ["-c", `
from PIL import Image, ImageDraw, ImageFont
img = Image.new('RGB', (400, 100), 'white')
d = ImageDraw.Draw(img)
font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 32)
d.text((20, 30), 'OCR smoke test 123', fill='black', font=font)
img.save(${JSON.stringify(imgPath)})
`], { encoding: "utf-8", windowsHide: true });
    try {
      const result = winOcrImage(imgPath, { projectRoot, venvPy });
      assert.equal(result.ok, true, `win-ocr.py 应成功（${result.error ?? ""}）`);
      const text = result.lines.map((l) => l.text).join(" ");
      assert.ok(text.includes("OCR"), `识别含 OCR（实测 ${text}）`);
      assert.ok(text.includes("123"), `识别含数字（实测 ${text}）`);
    } finally {
      const { rmSync } = await import("node:fs");
      rmSync(imgPath, { force: true });
    }
  });

  // 顺序执行（真正串行——沿用 computer-use 修复判定）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`openhands-ocr win 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
