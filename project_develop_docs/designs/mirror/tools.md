# Mirror: src/tools/ — 工具系统
> 创建日期: 2026-07-27 00:00
> 场景: 设计工具系统模块镜像文档

> 状态：稳定（v2 已重构）
> 架构角色：Agent 的"手脚"——LLM 通过 function calling 调用的可执行操作

---

## 架构角色

`src/tools/` 是所有工具的定义和注册中心，承担三个职责：

1. **工具定义** — 每个工具声明名称、描述、参数 Schema、能力标签，供 LLM 决策是否调用
2. **注册与分发** — `ToolRegistry` 持有一个工具名到实现的映射，收到 LLM tool_call 后查找并执行对应工具
3. **类型擦除桥接** — 工具作者用类型安全的 `Tool<A,O>` 接口开发，注册时通过 `toToolDyn()` 自动抹平为 JSON-in/JSON-out 的 `ToolDyn`，Agent 运行时不需要知道具体类型

---

## 内部约定

### 文件组织

```
src/tools/
├── types/              ← v2 新增。核心类型定义，与工具逻辑分离
│   ├── schema.ts       参数 Schema 类型
│   ├── capabilities.ts 能力声明标签
│   ├── context.ts      调用上下文
│   ├── output.ts       输出和流式类型
│   └── tool.ts         核心接口 Tool<A,O> + ToolDyn + toToolDyn()
├── stream/             ← v2 新增。流式辅助函数（预留，未启用）
├── registry.ts          ← ToolRegistry 注册表
├── index.ts            barrel export（v1 工具 + v2 类型统一导出）
└── *.ts                每个工具一个独立文件
```

为什么这样组织：
- **types/ 单独成目录** — 类型定义稳定且跨工具复用，与工具逻辑解耦
- **每个工具一个文件** — 保持内聚，新增/删除/测试一个工具不影响其他
- **index.ts 统一导出** — 外部只需要 `import { readTool, ToolRegistry } from "./tools/index.ts"`

### 命名约定

| 项目 | 格式 | 示例 |
|------|------|------|
| 工具文件 | 小写 + `.ts` | `read.ts`, `bash.ts` |
| 工具变量 | 工具名 + `Tool` 后缀 | `readTool`, `bashTool` |
| 参数接口 | 工具名 + `Args` 前缀 | `ReadArgs`, `BashArgs` |
| 类型文件 | kebab-case | `schema.ts`, `capabilities.ts` |

### 工具编写规范

每个工具必须包含：

1. **明确的 `capabilities`** — 即使是保守的默认值也要声明
   - 纯读操作标记 `readOnly: true`
   - 文件/网络/计算操作标记正确的 `scope`
   - 长任务标记 `latency: "slow"`
   - 有副作用的工具标记 `requiresConfirmation: true`
2. **使用 `ctx.cwd` 解析路径** — 不再直接调用 `process.cwd()`
3. **返回有意义的错误信息** — `{ isError: true, data: "...", errorMessage: "..." }`
4. **无状态优先** — 除 todo（内存存储）外，所有工具不应持有可变状态

### 为什么用 `toToolDyn()` 而不是直接传 `Tool`

直接传 `Tool<A,O>` 到 Registry 需要 Registry 理解泛型，增加复杂度。`toToolDyn()` 在注册时做一次抹平，Registry 内部只处理 `ToolDyn`，保持简单。

---

## 外部关系

| 消费者 | 关系 | 说明 |
|--------|------|------|
| `index.ts`（入口） | 注册所有工具 | 调用 `ToolRegistry.register(toToolDyn(tool))` |
| `agent.ts` | 调用工具执行 | 调用 `ToolRegistry.execute(name, args)`，消费 `ToolOutput` |
| `llm.ts` | 获取工具定义 | 通过 `getOpenAITools()` 获取 OpenAI function calling 格式 |
| `parser.ts` | 间接 | 只解析 LLM 返回的 tool_call JSON，不直接引用 tool 类型 |
| TUI | 间接 | 监听 `tool_execution_start/end` 事件展示状态 |
| `session.ts` | 间接 | 记录 tool_call/tool_result 日志 |

**设计约束**：工具不直接依赖 Agent、LLM、TUI 等上层模块。每个工具只依赖 Node.js 内置 API 和 `types/` 下的类型定义。

---

## 关键文件

| 文件 | 重要性 | 用途 |
|------|--------|------|
| `types/tool.ts` | ⭐⭐⭐ | `Tool<A,O>` + `ToolDyn` + `toToolDyn()` 核心接口 |
| `types/output.ts` | ⭐⭐⭐ | `ToolOutput<T>` + `ContentBlock` + `ToolStream` 输出类型 |
| `registry.ts` | ⭐⭐⭐ | `ToolRegistry` 注册表实现 |
| `types/schema.ts` | ⭐⭐ | `ToolSchema` + `PropertyDef` 参数 Schema 定义 |
| `types/capabilities.ts` | ⭐⭐ | `ToolCapabilities` 能力声明标签 |
| `types/context.ts` | ⭐⭐ | `ToolCallContext` 调用上下文 |
| `read.ts` | ⭐⭐ | 最常用的文件读取工具，可作为新工具的编写参考 |
| `bash.ts` | ⭐⭐ | 最复杂的内置工具（进程管理、超时、流式预留） |
| `index.ts` | ⭐⭐ | barrel export，外部模块的唯一入口 |
| `stream/helpers.ts` | ⭐ | 流式辅助函数（预留，当前所有工具未使用流式） |

---

## 版本历史

| 版本 | 日期 | 变更 |
|------|------|------|
| v1 | - | 初始实现：`Tool` 接口 + `ToolRegistry` class，参数无类型约束 |
| v2 | 当前 | 重构为泛型 `Tool<A,O>` + 类型擦除 `ToolDyn` + 能力声明 + 上下文注入 |
