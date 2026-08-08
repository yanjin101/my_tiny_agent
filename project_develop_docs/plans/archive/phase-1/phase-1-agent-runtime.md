# Plan: Phase 1 — Step 7-8: Agent Loop + CLI 入口
> 创建日期: 2026-07-23 00:00
> 场景: 制定 Phase 1 Agent Loop 与 CLI 入口实现计划

> 关联主索引: `phase-1-index.md`
> 前置依赖: `phase-1-llm-layer.md`（LLM 客户端 + 解析器已就绪）

---

## Step 7: Agent Loop 核心（`src/agent.ts` ~140 行）

- **文件**：`src/agent.ts`
- **改动**：事件系统 + React Loop 核心（参考 pi agent 的 runLoop 设计）

```typescript
import type { AgentConfig, AgentEvent, AgentEventListener, LLMConfig, Message, ToolCall, ToolResult } from "./types.ts";
import { ToolRegistry } from "./tool-registry.ts";
import { callLLM } from "./llm.ts";
import { parseLLMResponse, buildToolResultMessage } from "./parser.ts";

export class Agent {
  private tools: ToolRegistry;
  private config: AgentConfig;
  private listeners: AgentEventListener[] = [];
  private messages: Message[] = [];

  constructor(config: AgentConfig, tools: ToolRegistry) {
    this.config = config;
    this.tools = tools;
  }

  /** 订阅 Agent 事件（日志/UI/调试） */
  subscribe(listener: AgentEventListener): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  private emit(event: AgentEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  /** 运行一轮用户输入 */
  async run(userInput: string): Promise<string> {
    this.messages = [
      { role: "system", content: this.buildSystemPrompt() },
    ];

    this.emit({ type: "agent_start" });

    let finalAnswer = "";

    // === 内层 loop（类似 pi agent 的 runLoop）===
    for (let round = 0; round < this.config.maxRounds; round++) {
      this.emit({ type: "turn_start" });

      if (round === 0) {
        this.messages.push({ role: "user", content: userInput });
      }

      // Step A: 调 LLM（流式）
      let streamedContent = "";
      const response = await callLLM(this.config.llm, {
        messages: this.messages,
        tools: this.tools.getOpenAITools(),
        onToken: (token) => {
          streamedContent += token;
          this.emit({ type: "message_stream", content: token });
        },
      });

      // Step B: 解析 LLM 响应
      const parsed = parseLLMResponse(response);

      // Step C: 处理 tool calls
      const toolResults: ToolResult[] = [];

      if (parsed.toolCalls.length > 0) {
        this.messages.push({
          role: "assistant",
          content: parsed.content || null,
        } as any);

        for (const tc of parsed.toolCalls) {
          this.emit({ type: "tool_execution_start", toolName: tc.name, args: tc.arguments });

          let argsObj: Record<string, unknown>;
          try { argsObj = JSON.parse(tc.arguments); } catch { argsObj = {}; }

          try {
            const result = await this.tools.execute(tc.name, argsObj);
            this.emit({ type: "tool_execution_end", toolName: tc.name, result, isError: false });
            this.messages.push(buildToolResultMessage(tc.id, tc.name, result));
            toolResults.push({ toolCallId: tc.id, toolName: tc.name, content: result, isError: false });
          } catch (err) {
            const errMsg = `工具执行失败: ${err}`;
            this.emit({ type: "tool_execution_end", toolName: tc.name, result: errMsg, isError: true });
            this.messages.push(buildToolResultMessage(tc.id, tc.name, errMsg));
            toolResults.push({ toolCallId: tc.id, toolName: tc.name, content: errMsg, isError: true });
          }
        }

        this.emit({ type: "turn_end", content: streamedContent, toolResults });
        continue; // 有 tool call → 继续下一轮
      }

      // Step D: 无 tool call → 最终回复
      const answer = parsed.content || streamedContent;
      finalAnswer = answer;
      this.emit({ type: "turn_end", content: answer, toolResults });
      this.emit({ type: "agent_end", messages: this.messages });
      return finalAnswer;
    }

    const timeoutMsg = `[到达最大轮次 ${this.config.maxRounds}] 请简化请求或重新开始`;
    this.emit({ type: "error", message: timeoutMsg });
    this.emit({ type: "agent_end", messages: this.messages });
    return timeoutMsg;
  }

  private buildSystemPrompt(): string {
    const toolDescs = this.tools.getToolDescriptions();
    return this.config.systemPrompt.replace("{tool_descriptions}", toolDescs);
  }
}
```

> **注意**：`messages.push({ role: "assistant", content: parsed.content || null } as any)` — DeepSeek API 要求 tool call 所在的 assistant message `content` 为 `null` 或非空 string，`as any` 简化类型兼容。

- **验证**：`npx tsc --noEmit` 无类型错误
- **回滚**：删除 `src/agent.ts`

---

## Step 8: CLI 入口（`src/index.ts` ~70 行）

- **文件**：`src/index.ts`
- **改动**：基于配置系统初始化 + readline 交互 + 日志订阅

```typescript
import * as readline from "node:readline/promises";
import { loadConfig, getActiveLLMConfig } from "./config.ts";
import { ToolRegistry } from "./tool-registry.ts";
import { calculatorTool } from "./tools/calculator.ts";
import { searchTool } from "./tools/search.ts";
import { todoTool } from "./tools/todo.ts";
import { Agent } from "./agent.ts";

function createTools(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(calculatorTool);
  registry.register(searchTool);
  registry.register(todoTool);
  return registry;
}

const SYSTEM_PROMPT = `你是一个有用的智能助手，配备以下工具：

{tool_descriptions}

你可以通过工具执行操作，也可以直接回复用户。

注意：
1. 调用工具后，请等待工具结果再决定下一步
2. 一次只调用一个工具
3. 当信息足够时，直接给用户最终答案`;

async function main() {
  // 从 config.toml + 环境变量加载配置
  const appConfig = loadConfig();
  const llmConfig = getActiveLLMConfig(appConfig);

  if (!llmConfig.apiKey) {
    console.error(
      "❌ 未配置 API Key\n" +
      "   在 config.toml 中设置 providers.deepseek.api_key，\n" +
      "   或通过环境变量 DEEPSEEK_API_KEY 设置"
    );
    process.exit(1);
  }

  const tools = createTools();
  const agent = new Agent(
    { llm: llmConfig, maxRounds: appConfig.maxRounds, systemPrompt: SYSTEM_PROMPT },
    tools
  );

  // 订阅日志事件
  agent.subscribe((event) => {
    switch (event.type) {
      case "message_stream":
        process.stdout.write(event.content);
        break;
      case "tool_execution_start":
        console.log(`\n\x1b[36m🔧 调用工具: ${event.toolName}\x1b[0m`);
        break;
      case "tool_execution_end":
        console.log(`\x1b[90m  → ${event.result.slice(0, 300)}${event.result.length > 300 ? "…" : ""}\x1b[0m\n`);
        break;
      case "error":
        console.log(`\n\x1b[31m❌ ${event.message}\x1b[0m`);
        break;
      case "agent_end":
        console.log("\n");
        break;
    }
  });

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  console.log(`\x1b[34m╔══════════════════════════════════════╗`);
  console.log(`║   mypi Agent v0.1                      ║`);
  console.log(`║   模型: ${llmConfig.model.padEnd(28)}║`);
  console.log(`║   工具: ${tools.list().map(t => t.name).join(", ").padEnd(27)}║`);
  console.log(`║   输入 exit 退出                        ║`);
  console.log(`╚══════════════════════════════════════╝\x1b[0m`);

  while (true) {
    const input = await rl.question("\x1b[33m>\x1b[0m ");
    if (input.trim().toLowerCase() === "exit") break;
    if (!input.trim()) continue;

    await agent.run(input.trim());
  }

  rl.close();
}

main().catch((err) => {
  console.error("\n\x1b[31m[Fatal] 程序异常退出:\x1b[0m", err);
  process.exit(1);
});
```

- **验证**：
  ```bash
  echo 'DEEPSEEK_API_KEY=sk-your-key' > config.toml  # 或设环境变量
  npx tsx src/index.ts
  # > 1+1 等于多少？
  # > 帮我记个待办：买牛奶
  # > 我的待办有哪些？
  ```
- **回滚**：删除 `src/index.ts`
