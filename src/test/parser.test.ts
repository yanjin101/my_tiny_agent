// =============================================================================
// 测试：输出解析器
// =============================================================================

import { strict as assert } from "node:assert";
import { parseLLMResponse, buildToolResultMessage } from "../parser.ts";
import type { LLMResponse } from "../types.ts";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}: ${(e as Error).message}`);
  }
}

console.log("\n=== Parser ===\n");

test("原生 function calling 解析", () => {
  const mock: LLMResponse = {
    id: "",
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{
          id: "call_1",
          type: "function",
          function: { name: "calculator", arguments: '{"expression":"1+1"}' },
        }],
      },
      finish_reason: "tool_calls",
    }],
  };
  const r = parseLLMResponse(mock);
  assert.equal(r.toolCalls.length, 1);
  assert.equal(r.toolCalls[0].name, "calculator");
  assert.equal(r.toolCalls[0].arguments, '{"expression":"1+1"}');
});

test("多个 tool call 解析", () => {
  const mock: LLMResponse = {
    id: "",
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "c1", type: "function", function: { name: "search", arguments: '{"query":"test"}' } },
          { id: "c2", type: "function", function: { name: "calculator", arguments: '{"expression":"2+2"}' } },
        ],
      },
      finish_reason: "tool_calls",
    }],
  };
  const r = parseLLMResponse(mock);
  assert.equal(r.toolCalls.length, 2);
  assert.equal(r.toolCalls[0].name, "search");
  assert.equal(r.toolCalls[1].name, "calculator");
});

test("XML thinking 标签解析", () => {
  const mock: LLMResponse = {
    id: "",
    choices: [{
      index: 0,
      message: { role: "assistant", content: "<thinking>让我计算一下</thinking><answer>结果是4</answer>" },
      finish_reason: "stop",
    }],
  };
  const r = parseLLMResponse(mock);
  assert.equal(r.thinking, "让我计算一下");
  assert.equal(r.content, "结果是4");
});

test("XML tool_call 标签解析", () => {
  const mock: LLMResponse = {
    id: "",
    choices: [{
      index: 0,
      message: { role: "assistant", content: '<thinking>需要计算</thinking><tool_call>{"name":"calculator","arguments":{"expression":"3*7"}}</tool_call><answer>21</answer>' },
      finish_reason: "stop",
    }],
  };
  const r = parseLLMResponse(mock);
  assert.equal(r.toolCalls.length, 1);
  assert.equal(r.toolCalls[0].name, "calculator");
  assert.equal(r.content, "21");
});

test("纯文本回复", () => {
  const mock: LLMResponse = {
    id: "",
    choices: [{
      index: 0,
      message: { role: "assistant", content: "你好！我是助手。" },
      finish_reason: "stop",
    }],
  };
  const r = parseLLMResponse(mock);
  assert.equal(r.content, "你好！我是助手。");
  assert.equal(r.toolCalls.length, 0);
});

test("空的 choices 返回空结果", () => {
  const mock: LLMResponse = { id: "", choices: [] };
  const r = parseLLMResponse(mock);
  assert.equal(r.toolCalls.length, 0);
  assert.equal(r.content, "");
});

test("buildToolResultMessage 包含 tool_call_id", () => {
  const m = buildToolResultMessage("call_1", "calculator", "42");
  assert.equal(m.role, "tool");
  assert.equal(m.content, "42");
  assert.equal(m.tool_call_id, "call_1");
  assert.equal(m.name, "calculator");
});

console.log(`\nParser: ${passed} 通过, ${failed} 失败\n`);
