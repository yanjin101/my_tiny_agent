// =============================================================================
// 测试：CLI Harness 类型定义
// =============================================================================

import { strict as assert } from "node:assert";
import type { CLIHelpResponse, CLIResponse } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;

  function test(name: string, fn: () => void | Promise<void>) {
    try {
      fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${e}`);
      failed++;
    }
  }

  console.log("\n📦 cli-harness");

  test("CLIHelpResponse shape", () => {
    const help: CLIHelpResponse = {
      version: "1.0",
      cli: "teach",
      description: "test",
      base_dir: "/t",
      commands: [
        {
          name: "verify",
          description: "验证",
          params: { course: { type: "string", description: "课程", required: true } },
        },
      ],
    };
    assert.equal(help.version, "1.0");
    assert.equal(help.commands.length, 1);
    assert.equal(help.commands[0].name, "verify");
    assert.equal(help.commands[0].params!.course.required, true);
  });

  test("CLIResponse success", () => {
    const ok: CLIResponse = { status: "ok", data: { msg: "done" } };
    assert.equal(ok.status, "ok");
  });

  test("CLIResponse error", () => {
    const err: CLIResponse = {
      status: "error",
      code: "ERR_TEST",
      message: "test error",
    };
    assert.equal(err.status, "error");
    assert.equal("code" in err && err.code, "ERR_TEST");
  });

  if (failed > 0) {
    console.log(`  ${passed} passed, ${failed} failed\n`);
  } else {
    console.log(`  ${passed} passed\n`);
  }
}
