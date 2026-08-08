# Tool System v2 — 类型安全、流式化、可扩展的工具框架
> 创建日期: 2026-07-27 00:00
> 场景: 编写工具系统 v2 规格说明

> 状态：草稿
> 版本：0.1
> 关联设计：`designs/mirror/src.md`
> 参考来源：grok_build（xAI）工具基建的架构思路

---

## 一、动机与目标

### 现状（v1）的问题

1. **参数无类型约束** — `execute(args: Record<string, unknown>)` 全是运行时转型，工具内部自己 parse，类型错误延迟暴露
2. **输出只有纯文本** — `ToolOutput { output: string, isError: boolean }`，不支持结构化数据或图片
3. **无流式执行** — 长任务（bash、搜索）必须等到执行完毕，TUI 无法增量展示
4. **无能力声明** — 框架不知道哪些工具是只读的、哪些可以并行、哪些有副作用
5. **无上下文注入** — cwd、abort signal、trace id 需要每个工具自己获取
6. **OpenAI format 有重复逻辑** — agent.ts 中直接调 `getOpenAITools()`，格式耦合在 registry 中

### 目标

1. **类型安全** — 泛型 `Tool<A, O>` + 自动类型擦除 `ToolDyn`
2. **流式输出** — 支持 `Progress → ... → Terminal` 模式
3. **能力声明** — 每个工具携带 `ToolCapabilities`（只读/范围/并行安全/延迟等级）
4. **上下文注入** — `ToolCallContext` 统一传递 cwd、abort、traceId
5. **富输出** — `ToolOutput` 支持 text + image + resource 多种 content block
6. **向后兼容** — 现有 v1 工具可逐步迁移，不强制一次性改完

---

## 二、架构总览

### 分层结构

```
┌─────────────────────────────────────┐
│           Agent Runtime              │  agent.ts — 只认 ToolDyn
│  (tool_execution_start/end events)   │
└──────────────┬──────────────────────┘
               │ execute()
┌──────────────▼──────────────────────┐
│         ToolRegistry v2              │  registry 层 — 验证 + 分发
│   (validate → dispatch → stream)     │
└──────────────┬──────────────────────┘
               │ executeRaw()
┌──────────────▼──────────────────────┐
│     ToolDyn（类型擦除接口）           │  框架自动生成，工具作者不直接接触
│  executeRaw(jsonArgs, ctx) → Result  │
└──────────────┬──────────────────────┘
               │  blanket impl
┌──────────────▼──────────────────────┐
│     Tool<A, O>（开发接口）            │  工具作者实现这个
│  execute(typedArgs, ctx) → Result    │
└─────────────────────────────────────┘
```

### 数据流

```
LLM tool_call JSON
       │
       ▼
ToolRegistry.execute(name, rawArgs, ctx?)
       │
       ├─ 查找 ToolDyn
       ├─ 参数 JSON Schema 校验（可选）
       ├─ 检查 capabilities（只读工具在非安全模式拒绝执行）
       │
       ▼
ToolDyn.executeRaw(rawArgs, ctx)
       │
       ▼  [类型擦除层自动 deserialize args, serialize result]
       │
Tool<A, O>.execute(typedArgs, ctx)
       │
       ▼
Result (ToolStream → ToolOutput with content blocks)
```

---

## 三、核心类型定义

### 3.1 ToolSchema — 参数描述

```typescript
// 与 OpenAI function calling JSON Schema 兼容
interface ToolSchema {
  type: 'object';
  properties: Record<string, PropertyDef>;
  required?: string[];
}

interface PropertyDef {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description: string;
  enum?: string[];
  default?: unknown;
  items?: { type: string }; // 当 type=array 时
}
```

### 3.2 ToolCapabilities — 能力声明

```typescript
interface ToolCapabilities {
  /** 只读工具不会修改任何外部状态 */
  readOnly?: boolean;
  /** 操作范围 */
  scope?: 'filesystem' | 'network' | 'system' | 'computation' | 'data' | 'code';
  /** 是否可与其他工具并行调用 */
  parallelSafe?: boolean;
  /** 预期延迟等级 */
  latency?: 'fast' | 'medium' | 'slow';
  /** 是否需要用户显式确认（如 bash、write） */
  requiresConfirmation?: boolean;
}
```

### 3.3 ToolCallContext — 调用上下文

```typescript
interface ToolCallContext {
  /** 工作目录 */
  cwd: string;
  /** 取消信号 */
  abortSignal?: AbortSignal;
  /** 追踪 ID */
  traceId?: string;
  /** 调用来源（agent / subagent / manual） */
  source?: string;
}
```

### 3.4 ToolOutput & ContentBlock — 富输出

```typescript
interface ToolOutput<T = string> {
  /** 结构化数据 */
  data: T;
  /** 是否出错 */
  isError: boolean;
  /** 错误信息（isError=true 时） */
  errorMessage?: string;
  /**
   * 模型可见的富内容。
   * 默认从 data 自动推导 text block。
   * 重载此字段可返回图片、资源引用等。
   */
  modelOutput?: ContentBlock[];
}

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | { type: 'resource'; uri: string; mimeType?: string; text?: string };
```

### 3.5 ToolStream — 流式结果

```typescript
type ToolStream<T> = AsyncIterable<ToolStreamItem<T>>;

type ToolStreamItem<T> =
  | { kind: 'progress'; content: string; type?: 'text' | 'chunk' | 'log' }
  | { kind: 'terminal'; result: ToolOutput<T> };

/**
 * 辅助函数：构造单条 terminal-only stream
 */
function terminalOnly<T>(result: ToolOutput<T>): ToolStream<T>;

/**
 * 辅助函数：带进度的 stream
 */
function withProgress<T>(
  progress: AsyncIterable<ToolProgress>,
  terminal: Promise<ToolOutput<T>>
): ToolStream<T>;
```

### 3.6 Tool\<A, O\> — 工具开发接口

```typescript
/**
 * 工具作者实现这个泛型接口。
 * Args 是需要 JSON.parse 的类型，Output 是返回的结构化数据类型。
 */
interface Tool<A extends ToolArgs = Record<string, unknown>, O = string> {
  name: string;
  description: string;
  parameters: ToolSchema;
  capabilities?: ToolCapabilities;

  /** 类型安全的执行入口 */
  execute(
    args: A,
    ctx: ToolCallContext
  ): Promise<ToolOutput<O>>;
}
```

### 3.7 ToolDyn — 类型擦除接口

```typescript
/**
 * 运行时看到的接口，Args/Output 已抹平为 JSON。
 * 框架自动为每个 Tool<A,O> 生成 ToolDyn 实现。
 */
interface ToolDyn {
  name: string;
  description: string;
  parameters: ToolSchema;
  capabilities: ToolCapabilities;

  /** JSON-in/JSON-out */
  executeRaw(
    args: Record<string, unknown>,
    ctx: ToolCallContext
  ): Promise<ToolOutput<unknown>>;
}
```

### 3.8 自动类型擦除（blanket implementation）

框架提供一个通用函数，将 `Tool<A,O>` 转换为 `ToolDyn`：

```typescript
function toToolDyn<A extends ToolArgs, O>(tool: Tool<A, O>): ToolDyn {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    capabilities: tool.capabilities ?? {},
    async executeRaw(args, ctx) {
      // 1. 校验：JSON Schema 验证（可选，通过 ajv 或手动）
      // 2. 转型：args as A 
      // 3. 执行：tool.execute(typedArgs, ctx)
      // 4. 确保 modelOutput 非空
      // 5. 返回 ToolOutput<unknown>
    },
  };
}
```

### 3.9 ToolRegistry v2

```typescript
interface ToolRegistry {
  register(tool: ToolDyn): void;
  get(name: string): ToolDyn | undefined;
  list(): ToolDyn[];
  listByScope(scope: ToolCapabilities['scope']): ToolDyn[];
  
  execute(
    name: string,
    args: Record<string, unknown>,
    ctx?: Partial<ToolCallContext>
  ): Promise<ToolOutput<unknown>>;

  /** 生成 OpenAI function calling 格式 */
  getOpenAITools(): Array<{
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: ToolSchema;
    };
  }>;

  /** 校验工具名唯一性、Schema 合法性 */
  validate(): ValidationError[];
}
```

工具作者仍然像 v1 一样导出单个工具对象：

```typescript
// src/tools/calculator.ts
export const calculatorTool: Tool<{ expression: string }, number> = {
  name: 'calculator',
  description: '执行数学计算',
  parameters: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: '数学表达式' },
    },
    required: ['expression'],
  },
  capabilities: {
    readOnly: true,
    scope: 'computation',
    latency: 'fast',
  },
  async execute(args, ctx) {
    const result = evaluate(args.expression);
    return { data: result, isError: false };
  },
};
```

---

## 四、流式执行设计

### 4.1 使用场景

- **bash 工具**：逐步输出 stdout/stderr
- **search 工具**：逐步返回搜索结果
- **长期 tool call**：需要给 TUI 进度反馈

### 4.2 Progress 与 Terminal 的契约

```
每条流必然以 Terminal 结束。
Progress 可以任意多条（包括零条）。
TUI 消费 Progress 增量渲染，消费 Terminal 作为最终结果。
```

### 4.3 v1 兼容

流式是可选的。默认 `Tool.execute` 返回单条结果，框架自动包装为 `[Terminal]` 流。

---

## 五、错误处理

```typescript
/**
 * 结构化错误响应。
 * ToolOutput.isError=true 时，errorMessage 包含模型可读的说明。
 */
function errOutput(message: string): ToolOutput<never> {
  return { data: undefined as never, isError: true, errorMessage: message };
}
```

错误传播路径：

```
Tool.execute 内部
  → 返回 { isError: true, errorMessage: "..." }
    → ToolDyn.executeRaw 原样传递
      → ToolRegistry.execute 原样返回
        → Agent 收到后：① emit tool_execution_end(isError) ② 将结果传给 LLM
```

---

## 六、迁移策略

### 6.1 兼容层

v1 `Tool` 接口可以通过 adapter 自动转为 v2 `ToolDyn`：

```typescript
// adapters/tool-v1-adapter.ts
function fromV1Tool(v1: V1Tool): ToolDyn {
  return {
    name: v1.name,
    description: v1.description,
    parameters: v1.parameters as ToolSchema,
    capabilities: {
      // v1 没有能力声明，保守默认
      readOnly: false,
      scope: 'system',
      parallelSafe: false,
    },
    async executeRaw(args, _ctx) {
      const result = await v1.execute(args);
      return {
        data: result.output,
        isError: result.isError,
        modelOutput: [{ type: 'text' as const, text: result.output }],
      };
    },
  };
}
```

### 6.2 迁移节奏

| 阶段 | 改动 |
|------|------|
| **Phase 0** | 定义新类型，建立 `types/tool.ts` |
| **Phase 1** | 实现 `ToolDyn`、`toToolDyn()`、`ToolRegistry v2`（含兼容层） |
| **Phase 2** | 逐个迁移现有工具至 `Tool<A,O>` 接口 |
| **Phase 3** | 选一个工具（bash）实现流式执行 |
| **Phase 4** | TUI 消费流式渲染 |
| **Phase 5** | 淘汰兼容层，删除 v1 类型 |

---

## 七、文件结构

```
src/
├── tools/
│   ├── types/                    ← 新增：核心类型目录
│   │   ├── tool.ts               ← Tool<A,O>, ToolDyn 定义
│   │   ├── capabilities.ts       ← ToolCapabilities
│   │   ├── context.ts            ← ToolCallContext
│   │   ├── output.ts             ← ToolOutput, ContentBlock, ToolStream
│   │   └── schema.ts             ← ToolSchema, PropertyDef
│   ├── adapters/
│   │   └── tool-v1-adapter.ts    ← v1 → v2 兼容适配器
│   ├── registry.ts               ← ToolRegistry v2（替代 tool-registry.ts）
│   ├── tool-registry.ts          ← 保留 v1 旧文件，内部委托给 registry.ts
│   ├── stream/
│   │   └── helpers.ts            ← terminalOnly, withProgress
│   ├── calculator.ts             ← 逐步迁移为 Tool<A,O>
│   ├── read.ts
│   ├── bash.ts
│   ├── ... （其他工具）
│   └── index.ts
```

---

## 八、与现有系统的关系

| 系统组件 | 影响 |
|---------|------|
| `agent.ts` | 需适配新的 `ToolOutput` 格式（兼容 isError + content blocks） |
| `types.ts` | 新增 `ToolDyn`, `ToolCapabilities` 等类型，保留 `Tool` 作为 v1 别名 |
| `index.ts` | `createTools()` 内注册方式不变，只是从 toolbox 改为 ToolDyn |
| TUI | 无改动（v1 兼容层保证）；流式阶段额外消费 stream |
| session.ts | 无改动 |
| LLM parser | 无改动 |

---

## 九、未定事项（Open Questions）

1. **JSON Schema 校验库** — 内置手动校验还是引入 ajv 等依赖？
2. **流式的 TUI 集成** — TUI 如何消费 `AsyncIterable`？首次只有 terminal 时是否改用简单 Promise？
3. **Capabilities 的调度用途** — 现阶段只做 metadata 展示，还是 agent 真的用 scope/parallelSafe 做调度决策？
4. **scope 枚举值** — 当前列举是否覆盖所有现有工具？
5. **ContentBlock Image 的数据格式** — base64 还是文件引用？

---

## 十、附录：grok_build 对照参考

| grok_build 概念 | 本 spec 对应 | 简化原因 |
|---------------|-------------|---------|
| `Tool<Args, Output>` trait | `Tool<A, O>` interface | TypeScript 无 HKT，等价 |
| `ToolDyn` blanket impl | `toToolDyn()` 函数 | 风格差异，效果相同 |
| `ToolStream<T>` | `ToolStream<T>` | 同，只做 AsyncIterable |
| `ToolCapabilities` | `ToolCapabilities` | 大幅简化，去掉 concurrency/frame |
| `ToolCallContext` | `ToolCallContext` | 去掉 TypedExtensions |
| `ToolDispatch` trait | 由 `ToolRegistry.execute` 承担 | 无需独立 trait |
| `ToolFamily` + variants | 无 | mypi 无此需求 |
| JSON-RPC 线协议 | 无 | 单进程 Agent 不需要 |
| `ToolRegistryBuilder` + finalize | 简单 register API | 无需 builder 复杂度 |
| `Resources` 共享状态 | 由 context 承载 | 更简单 |
