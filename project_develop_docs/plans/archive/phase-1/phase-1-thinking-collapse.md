# Plan: 思考过程折叠展示（Thinking Collapse）
> 创建日期: 2026-07-23 00:00
> 场景: 制定思考过程折叠展示实现计划

> 状态：已完成（2026-08-01）
> 关联 spec: `specs/product.md`（第 48 行：LLM 输出解析—提取思考过程）
> 关联 design: `src/index.ts`, `src/llm.ts`, `src/agent.ts`, `src/types.ts`

---

## 问题

当前 `message_stream` 事件只输出最终答案 token，LLM 的推理过程（`reasoning_content`）被丢弃了。用户看不到模型的思考链路。

DeepSeek 流式 SSE 中，`reasoning_content` 字段携带模型的推理过程（先于 `content` 到达），但我们没有捕获和展示。

---

## 方案

**流式展示 + 最终收纳**（经 explore 分析确认，见主线程讨论）：

1. **流式阶段**：`reasoning_content` 以灰色（`\x1b[90m`）逐 token 输出到终端，让用户实时看到思考过程
2. **切换点**：当第一个 `content` token 到达时（表示思考结束）：
   - 上移 thinking 占用的行数：`\x1b[<n>A`
   - 清空 thinking 区域：`\x1b[J`
   - 输出折叠摘要行：`[推理过程 x 行 · 按 Ctrl+O 展开]`
   - 接着输出答案
3. **折叠/展开**：在 `index.ts` 中维护 `showThinking` 标志，`Ctrl+O` 切换并重绘

---

## 变更范围

- **修改文件**：
  - `src/types.ts` — `message_stream` 事件增加 `tokenType` 字段
  - `src/llm.ts` — 捕获 `reasoning_content`，传给 `onToken` 时标记类型
  - `src/agent.ts` — 透传 token 类型到 AgentEvent
  - `src/index.ts` — 灰色 thinking 输出、折叠/展开逻辑、Ctrl+O 监听
- **不改动**：工具系统、配置系统、Agent Loop 逻辑

---

## 前置条件

- [x] spec 已确认（`specs/product.md` 第 48 行要求提取思考过程）
- [ ] 方案已确认（本 plan 评审通过后执行）

---

## 详细设计

### 数据流

```
LLM SSE stream
  │
  ├── delta.reasoning_content  →  onToken(token, "thinking")
  │                                →  AgentEvent("message_stream", type="thinking")
  │                                →  index.ts: 灰色输出，计行数
  │
  └── delta.content            →  onToken(token, "answer")
                                   →  AgentEvent("message_stream", type="answer")
                                   →  index.ts:
                                       首次 answer: 上移+清屏+折叠标题
                                       后续 answer: 正常输出
```

### 行数跟踪策略

```typescript
// index.ts 中维护的状态
let thinkingLines = 0;
let thinkingBuffer = "";     // 完整的 thinking 原文
let answerStarted = false;
let showThinking = false;    // Ctrl+O 切换
```

- thinking token 到达时：追加到 `thinkingBuffer`，如果包含 `\n` 则 `thinkingLines++`
- answer token 首次到达时：执行折叠（上移 + 清屏），输出 `[推理过程 N 行]`
- Ctrl+O：切换 `showThinking`，如果展开则输出 `thinkingBuffer`，如果折叠则重新折叠

### Ctrl+O 实现

```typescript
// 在 main() 中 agent.run() 之前注册
if (process.stdin.isTTY) {
  process.stdin.setRawMode?.(true);
  process.stdin.on("data", (buf) => {
    // Ctrl+O = \x0f
    if (buf[0] === 0x0f) {
      // 切换 showThinking，触发重新输出
    }
  });
}
```

注意：`readline.createInterface` 接管 stdin 后与 `setRawMode` 冲突。解决方案：
- 在 `agent.run()` 期间临时启用 raw mode 监听 Ctrl+O
- `agent.run()` 结束后恢复 readline 模式

---

## 分步执行

### Step 1: 修改 `src/types.ts`

- **改动**：
  - `message_stream` 事件增加 `tokenType: "thinking" | "answer" | "tool_result"`
  - 新增 `stream_end` 事件（标记流式结束）
- **验证**：`npx tsc --noEmit` 无类型错误
- **回滚**：恢复原类型定义

### Step 2: 修改 `src/llm.ts`

- **改动**：
  - 在 SSE 循环中增加 `delta.reasoning_content` 检测
  - 将 `reasoning_content` 内容传给 `onToken(token, "thinking")`
  - 将 `content` 传给 `onToken(token, "answer")`
  - 修改 `LLMCallOptions.onToken` 类型签名增加第二个参数
- **验证**：编译通过
- **回滚**：恢复 `onToken` 签名和 SSE 循环

### Step 3: 修改 `src/agent.ts`

- **改动**：
  - `onToken` 回调透传 tokenType：`this.emit({ type: "message_stream", content: token, tokenType })`
- **验证**：编译通过
- **回滚**：恢复原 emit 调用

### Step 4: 修改 `src/index.ts`

- **改动**：
  - 添加运行时状态：`thinkingLines`, `thinkingBuffer`, `answerStarted`, `showThinking`
  - `message_stream` 事件处理区分 tokenType：
    - `"thinking"`：灰色输出 `\x1b[90m`，累计行数
    - `"answer"`（首次）：折叠 thinking + 输出摘要
    - `"answer"`（后续）：正常输出
  - 添加 Ctrl+O 监听（`stdin.setRawMode` + `data` 事件）
  - Ctrl+O 切换展开/折叠，展开时输出 `thinkingBuffer`，折叠时清除
- **验证**：
  1. 普通对话：无 thinking，直接输出答案
  2. 需推理的问题（如数学题）：先灰显推理过程，答案出现时折叠
  3. Ctrl+O 展开/折叠 thinking
- **回滚**：恢复原 `index.ts`

---

## 验证清单

- [ ] 编译通过（`npx tsc --noEmit`）
- [ ] 简单问题（如"你好"）：没有 thinking，直接显示答案
- [ ] 需要推理的问题（如"计算 200+31"）：灰色 thinking → 折叠 → 答案
- [ ] 推理很长时：折叠标题正确显示行数
- [ ] Ctrl+O 展开：展示完整 thinking 原文
- [ ] Ctrl+O 折叠：收回 thinking，回到摘要状态
- [ ] 管道输入模式（`printf "xxx" | mypi`）：Ctrl+O 不生效（stdin 非 TTY 时跳过 raw mode 设置）
