# kimi-code 工具实现参考
> 场景: 调研 kimi-code 的工具实现作为参考

> 分析日期：2026-07-23
> 用途：研究与学习，不纳入 mypi 项目规范
> 源码根目录：`~/agent/kimi-code`

## 1. Description 用独立 Markdown 文件维护

每个工具的描述写在独立的 `.md` 文件中，通过编译时 `?raw` 导入，用 `renderPrompt()` 替换模板变量。

### 关键路径

**描述文档：**
- `packages/agent-core/src/tools/builtin/shell/bash.md` — bash 工具的 description，43 行完整文档
- `packages/agent-core/src/tools/builtin/file/read.md` — read 工具的 description，17 行

**描述加载机制：**
- `packages/agent-core/src/tools/builtin/shell/bash.ts:38` — `import bashDescriptionTemplate from './bash.md?raw'`
- `packages/agent-core/src/tools/builtin/file/read.ts:14` — `import readDescriptionTemplate from './read.md?raw'`
- `packages/agent-core/src/tools/builtin/shell/bash.ts:133-134` — `renderBashDescription()` 模板渲染函数
- `packages/agent-core/src/tools/builtin/file/read.ts:228-231` — `READ_DESCRIPTION` 常量定义

### 文档风格（bash.md 示例）

```
Execute a {{ SHELL_NAME }} command. Use this for shell semantics — pipes, env, processes, 
git, package managers, build/test runners, anything genuinely interactive or multi-step.

**Translate these to a dedicated tool instead:**
- `cat` / `head` / `tail` (known path) → `Read`
- `sed` / `awk` (in-place edit) → `Edit`
- ...

**Output:**
The stdout and stderr will be combined and returned as a string. ...

**Guidelines for safety and security:**
- ...

**Guidelines for efficiency:**
- ...
```

### 特点

- 描述是一篇**结构化的完整文档**，不是一行字符串
- 用 `{{ VAR }}` 模板变量注入运行时参数（如 `MAX_LINES`、`SHELL_NAME`）
- 内容分类清晰：功能概述 → 替代工具 → 输出说明 → 安全指南 → 效率指南

---

## 2. 错误契约 — `{ isError, output }` 结构与双层保障

### 2.1 结果类型定义

**路径：** `packages/agent-core/src/loop/types.ts:64-100`

```typescript
interface ExecutableToolSuccessResult {
  readonly output: string | ContentPart[];
  readonly isError?: false;
  readonly stopTurn?: boolean;
  readonly truncated?: boolean;
}

interface ExecutableToolErrorResult {
  readonly output: string | ContentPart[];
  readonly isError: true;
  readonly stopTurn?: boolean;
  readonly truncated?: boolean;
}

type ExecutableToolResult = ExecutableToolSuccessResult | ExecutableToolErrorResult;
```

所有工具返回 `ExecutableToolResult` 结构，**禁止 throw**。

### 2.2 框架层强制兜底（coerceToolResult）

**路径：** `packages/agent-core/src/loop/tool-call.ts:613-637`

```typescript
/**
 * Validate a tool's raw return against the ExecutableToolResult contract.
 * A tool that returns undefined, a primitive, or an object without a valid
 * output field is coerced into an isError: true result so the loop can still
 * emit a paired tool.result event. This is the trust boundary between
 * arbitrary tool implementations and the rest of the loop.
 */
function coerceToolResult(value: unknown, toolName: string): ExecutableToolResult {
  if (value === null || value === undefined)
    return { output: `Tool "${toolName}" returned no result.`, isError: true };
  if (typeof value !== 'object')
    return { output: `Tool "${toolName}" returned a ${typeof value}...`, isError: true };
  // 没有 output 字段也兜底
  ...
}
```

这是一个**信任边界（trust boundary）**：框架层不信任任何工具的实现。

### 2.3 工具内部错误处理示例（ReadTool）

**路径：** `packages/agent-core/src/tools/builtin/file/read.ts:264-276`

```typescript
try { stat = await this.kaos.stat(safePath); }
catch (error) {
  if (isFileNotFoundError(error)) {
    return { isError: true, output: `"${args.path}" does not exist.` };
    //       ↑ 自然语言错误
  }
  throw error;  // 意料之外的异常才 rethrow
}
if (!isRegularFileMode(stat.stMode)) {
  return { isError: true, output: `"${args.path}" is not a file.` };
}
```

原则：
- 可预期的错误 → `return { isError: true, output: "自然语言" }`
- 不可预期的错误 → `throw`（由 coerceToolResult 兜底）

### 2.4 空输出/截断的统一常量

**路径：** `packages/agent-core/src/loop/tool-call.ts:45-47`

```typescript
const TOOL_OUTPUT_EMPTY = 'Tool output is empty.';
const TOOL_OUTPUT_NON_TEXT = 'Tool returned non-text content.';
```

**路径：** `packages/agent-core/src/loop/tool-call.ts:639-666` — `normalizeToolResult()` 处理逻辑

---

## 3. 规范执行机制

kimi-code **没有**显式的 TOOL_SPEC.md 文档。规范体现在三个层面：

### 第一层：类型系统

**路径：** `packages/agent-core/src/loop/types.ts:64-148`

- `ExecutableToolResult` 联合类型强制返回结构化输出
- `ExecutableTool` 接口的 `resolveExecution()` 返回 `ToolExecution`
- 参数校验通过 `compileToolArgsValidator` 在注册时预编译（`tool-call.ts:215-225`）

### 第二层：框架强制

- `coerceToolResult()` 强制每个返回值符合契约
- `normalizeToolResult()` 强制空输出/截断有统一表述

### 第三层：模板即规范

每个工具的 `.md` 描述文件就是写描述的标准参考。

---

## 4. Hook 体系（扩展参考）

**路径：** `packages/agent-core/src/loop/types.ts:249-256`

```
before? → prepareToolExecution? → authorizeToolExecution? → execute → finalizeToolResult?
```

**路径：**
- `packages/agent-core/src/loop/tool-call.ts:176-213` — `preflightToolCall` 前置校验
- `packages/agent-core/src/loop/tool-call.ts:349-403` — `runPrepareToolExecutionHook`

| Hook | 时机 | 能力 |
|------|------|------|
| `prepareToolExecution` | 参数校验后、执行前 | 修改参数 / 拦截 / 返回模拟结果 |
| `authorizeToolExecution` | 拿到执行体后、跑之前 | 权限检查 / 路径白名单 |
| `finalizeToolResult` | 执行完成后、写 transcript 前 | 截断 / 脱敏 / 改写输出 |
