# Plan: 实现 trace 可观测性模块

> 创建日期: 2026-07-31 00:00
> 场景: 实现 specs/trace.md + designs/trace.md

## 变更范围

新增：
```
src/trace/
├── types.ts              — Span, Tracer, SpanCollector 定义
├── tracer.ts             — Tracer 实现（AsyncLocalStorage + span 树管理）
├── collector.ts          — FileSpanCollector（写入 .mypi/traces/）
└── index.ts              — 导出 createTracer, type Tracer, type Span
```

修改：
- `src/agent.ts` — 在 run() 中创建 Tracer，用 withSpan 包裹 turn/llm/tool
- `src/llm.ts` — 通过 ALS 获取 Tracer，设置 inputTokens/outputTokens 等 attrs

不改动：
- AgentEvent 系统（继续驱动 TUI）
- session.ts / WireRecord（继续保留）
- types.ts 现有 ToolResult 等类型

## 分步执行

### Step 1: src/trace/types.ts

定义：SpanKind、SpanStatus、Span（class）、SpanCollector（interface）、Tracer（interface）

Span 是 class，构造时分配 spanId（randomUUID），end() 计算 duration 并调 collector.push。

### Step 2: src/trace/collector.ts

FileSpanCollector 实现 SpanCollector。push(span) 时写入 `.mypi/traces/<traceId>/<spanId>.json`。目录不存在则创建。同步写入（不排队）。

### Step 3: src/trace/tracer.ts

Tracer 实现：
- 构造函数 `constructor(collector: SpanCollector)`，生成 traceId（randomUUID）
- 内部 `AsyncLocalStorage<Span>` 维护当前 span 栈
- `startSpan(name, kind, parent?, attrs?)` → 创建 span，以 ALS 当前 span 或传入的 parent 为父，推入 ALS，返回 span
- `endSpan()` → 结束当前 span，pop ALS，写入 collector
- `withSpan(name, kind, fn)` → startSpan → await fn(span) → endSpan
- `getCurrentSpan()` → ALS.getStore()

用 `afterEnd` 回调机制：startSpan 时 push ALS，end 时 pop ALS。这样 span 树深度自动对齐。

### Step 4: src/trace/index.ts

导出 createTracer 工厂函数，以及 Tracer、Span 类型。

### Step 5: 集成到 agent.ts

```typescript
// agent.ts run() 开始处
import { createTracer } from "./trace/index.ts";

const collector = new FileSpanCollector(process.cwd());
const tracer = createTracer(collector);

// 在 ALS 上下文中运行
// 每轮循环用 tracer.withSpan("turn", "turn", ...) 包裹
for (let round = 0; round < maxRounds; round++) {
  await tracer.withSpan("turn", "turn", async (turnSpan) => {
    // ...
    await tracer.withSpan("llm.call", "llm", async (llmSpan) => {
      const response = await callLLM(...);
    });
    for (const tc of parsed.toolCalls) {
      await tracer.withSpan("tool.exec", "tool", async (toolSpan) => {
        const result = await this.tools.execute(tc.name, args);
      });
    }
  });
}
```

### Step 6: 集成到 llm.ts

llm.ts 通过 ALS 获取当前 Tracer，设置 LLM 相关的 attrs：

```typescript
import { AsyncLocalStorage } from "node:async_hooks";
const tracerAls = new AsyncLocalStorage<Tracer>();

// 在 callLLM 结束时
const currentSpan = tracer?.getCurrentSpan();
if (currentSpan && currentSpan.kind === "llm") {
  currentSpan.setAttr("model", config.model);
  currentSpan.setAttr("inputTokens", usage?.inputTokens);
  currentSpan.setAttr("outputTokens", usage?.outputTokens);
  currentSpan.setAttr("reasoningTokens", usage?.reasoningTokens);
  currentSpan.setAttr("finishReason", finishReason);
}
```

但 llm.ts 需要访问 Tracer 的 ALS。有两种方式：
1. llm.ts 自己 import ALS 实例（需要从 tracer.ts 导出）
2. 通过 agent.ts 传入 ALS 实例

用方式 1（导出 ALS 实例，llm.ts import 同一实例）。

### Step 7: 验证

- 运行 mypi，触发工具调用
- 检查 `.mypi/traces/` 下是否生成了 span 文件
- 验证 span 树结构（parentSpanId 连线正确）
- 验证耗时、tokens 等 attrs
