# Plan: Tool System v2 实现计划
> 创建日期: 2026-07-27 00:00
> 场景: 制定 Tool System v2 实现计划

> 状态：已完成（2026-08-01）
> 关联 spec: `specs/tool-system-v2.md`
> 预计工作量：5 个 Phase，约 6-8 个 PR

---

## 变更范围

- **新增文件**：
  - `src/tools/types/tool.ts` — Tool\<A,O\>, ToolDyn 核心接口
  - `src/tools/types/capabilities.ts` — ToolCapabilities
  - `src/tools/types/context.ts` — ToolCallContext
  - `src/tools/types/output.ts` — ToolOutput, ContentBlock, ToolStream
  - `src/tools/types/schema.ts` — ToolSchema, PropertyDef
  - `src/tools/types/index.ts` — barrel export
  - `src/tools/adapters/tool-v1-adapter.ts` — v1 → v2 bridge
  - `src/tools/stream/helpers.ts` — terminalOnly, withProgress
  - `src/tools/registry.ts` — ToolRegistry v2
  - `src/tools/v2-index.ts` — 最终迁移完成后的 barrel export（可选）

- **修改文件**：
  - `src/tools/calculator.ts` — 迁移至 `Tool<A,O>` 格式
  - `src/tools/read.ts` — 迁移
  - `src/tools/bash.ts` — 迁移
  - `src/tools/edit.ts` — 迁移
  - `src/tools/write.ts` — 迁移
  - `src/tools/grep.ts` — 迁移
  - `src/tools/find.ts` — 迁移
  - `src/tools/ls.ts` — 迁移
  - `src/tools/search.ts` — 迁移
  - `src/tools/todo.ts` — 迁移
  - `src/types.ts` — 新增类型、保留 v1 别名
  - `src/agent.ts` — 适配新的 ToolOutput
  - `src/index.ts` — registry 使用方式微调

- **不改动**：
  - TUI 代码（流式阶段前不做改动）
  - session.ts
  - llm.ts / parser.ts
  - test 文件不改（v1 兼容层确保旧测试通过）

---

## 前置条件

- [ ] spec `tool-system-v2.md` 已确认
- [ ] 核心类型设计 review 完成

---

## 分步执行

---

### Phase 0: 核心类型定义

- 文件：
  - `src/tools/types/tool.ts`
  - `src/tools/types/capabilities.ts`
  - `src/tools/types/context.ts`
  - `src/tools/types/output.ts`
  - `src/tools/types/schema.ts`
  - `src/tools/types/index.ts`

- 改动：
  1. 按 spec 第三章定义所有新类型
  2. 导出 `Tool` 同时保留 v1 现有的 `Tool` 接口在 `src/types.ts` 中作为别名
  3. `ToolArgs` 定义为 `Record<string, unknown>` 的派生约束
  4. `ContentBlock` 使用 discriminated union

- 验证：
  - `npx tsx -e 'import { Tool } from "./src/tools/types"'` 不报错
  - 类型检查通过（`npx tsc --noEmit`）

- 回滚方式：git commit Phase0 后，git revert 该 commit

---

### Phase 1: 类型擦除层 + Registry v2 + 兼容层

- 文件：
  - `src/tools/stream/helpers.ts`
  - `src/tools/adapters/tool-v1-adapter.ts`
  - `src/tools/registry.ts`

- 改动：
  1. 实现 `toToolDyn<A,O>(tool: Tool<A,O>): ToolDyn`
     - 参数 JSON Schema 校验（手动实现简单的 required + type check，不引入 ajv）
     - 调用 tool.execute，将返回值包装为 `ToolOutput<unknown>`
     - 确保 `modelOutput` 至少有一个 text block
  2. 实现 `terminalOnly()` 和 `withProgress()` 辅助函数
  3. 实现 `ToolRegistry v2`（class）：
     - 内部 `Map<string, ToolDyn>`
     - `register(tool: ToolDyn)` — 唯一性校验
     - `execute(name, args, ctx?)` — 填充默认 ctx（cwd: process.cwd()），分发
     - `getOpenAITools()` — 从 ToolDyn 生成 OpenAI format
     - `validate()` — 检查名称冲突、Schema 完整性
  4. 实现 `fromV1Tool(v1Tool): ToolDyn` 适配器

- 验证：
  - 写一个最小测试：v1 calculator 通过 adapter 注册到 v2 registry，调用 execute 结果与 v1 一致

- 回滚方式：git revert Phase1 commit

---

### Phase 2: 逐个迁移 v1 工具至 v2 接口

- 迁移优先级：从无状态、只读工具开始，到有状态工具结束

| 顺序 | 工具 | 迁移难度 | 原因 |
|------|------|---------|------|
| 1 | `calculator` | 低 | 纯函数，无副作用 |
| 2 | `search` | 低 | 简单 query → result |
| 3 | `todo` | 低 | 简单增删查 |
| 4 | `ls` | 低 | 纯读文件系统 |
| 5 | `read` | 低 | 纯读文件系统 |
| 6 | `find` | 低 | 纯读文件系统 |
| 7 | `grep` | 低 | 纯读文件系统 |
| 8 | `write` | 中 | 有副作用，需要 readOnly=false |
| 9 | `edit` | 中 | 有副作用，需 requiresConfirmation |
| 10 | `bash` | 高 | 有副作用 + 未来流式化 |

- 每个工具迁移模式：

  ```typescript
  // 迁移前 (v1)
  export const readTool: Tool = { ... };

  // 迁移后 (v2)
  import type { Tool } from './types/tool';

  export const readTool: Tool<ReadArgs, string> = {
    name: 'read',
    description: '...',
    parameters: { ... },
    capabilities: { readOnly: true, scope: 'filesystem', latency: 'fast' },
    async execute(args, ctx) {
      // 从 ctx.cwd 取工作目录替代 process.cwd()
      // 返回 ToolOutput<T>
    },
  };
  ```

- 每个工具的验证：
  1. `tsc --noEmit` 通过
  2. 运行该工具对应的 test（已在 test/ 中）
  3. `npm start` 启动后手动测试该工具调用

- 回滚方式：每次迁移一个工具，单独 commit。问题工具 git revert 单个 commit。

---

### Phase 3: 流式执行 — 以 bash 为试点

- 文件：
  - `src/tools/bash.ts`
  - `src/tools/stream/helpers.ts`（如有遗漏）

- 改动：
  1. 将 bash 的 `execute` 改为返回 `ToolStream<ToolOutput>`（或保持 ToolOutput 但内部逐步 emit）
  2. 通过 `ctx.abortSignal` 支持 Ctrl+C 中断
  3. Agent 层适配：
     - 若 tool 返回 `AsyncIterable`，则消费 progress → emit `message_stream` → 最终拿到 terminal → emit `tool_execution_end`
     - 若 tool 返回普通 `ToolOutput`，走原路径（向后兼容）

- 验证：
  - 执行 `bash` 命令（如 `sleep 2 && echo done`），TUI 逐步看到输出
  - Ctrl+C 能中断正在执行中的 bash

- 回滚方式：git revert Phase3 commit

---

### Phase 4: TUI 流式渲染

- 文件：
  - TUI 相关文件

- 改动：
  1. TUI 新增 `onToolProgress(content: string)` 回调
  2. Toolkit progress 时实时显示（如 bash 的 stdout）
  3. 保留原有 onToolStart / onToolEnd 作为整体标记

- 验证：
  - bash 执行长命令，TUI 逐行显示输出
  - 普通工具仍然显示 onToolStart → onToolEnd

- 回滚方式：git revert Phase4 commit

---

### Phase 5: 清理 v1 遗留

- 改动：
  1. 删除 `src/tools/adapters/tool-v1-adapter.ts`
  2. 删除 `src/tools/tool-registry.ts`（旧 class）
  3. 从 `src/types.ts` 移除旧的 `Tool` 接口（或标记 deprecated）
  4. 更新 `src/tools/index.ts` 改为导出 v2 形式
  5. 更新 `src/index.ts` 中 `createTools()` 使用 v2 registry

- 验证：
  - 全量 test 通过
  - `npm start` 正常运行
  - 所有工具功能正常

- 回滚方式：git revert Phase5 commit（涉及面较大，部署前充分测试）

---

## 验证总纲

| 检查项 | 方法 | 执行时机 |
|--------|------|---------|
| TypeScript 编译 | `npx tsc --noEmit` | 每个 commit |
| 单元测试 | `npx tsx test/run-all.ts` | 每个 Phase 结束 |
| 工具功能 | 启动 mypi，逐个工具手动调用 | Phase 2 每个工具迁移后 |
| 流式渲染 | 启动 mypi，执行 bash 长命令 | Phase 4 结束后 |
| 回滚验证 | git revert 模拟 | 每个 Phase 后可逆 |

---

## 附录：典型工具迁移示例

### calculator.ts（最简单）

```typescript
// v2 版本
import type { Tool } from './types/tool';

interface CalcArgs {
  expression: string;
}

export const calculatorTool: Tool<CalcArgs, number> = {
  name: 'calculator',
  description: '执行数学计算，支持 +,-,*,/,函数等',
  parameters: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: '数学表达式' },
    },
    required: ['expression'],
  },
  capabilities: { readOnly: true, scope: 'computation', latency: 'fast' },
  async execute(args, _ctx) {
    const result = Function(`"use strict"; return (${args.expression})`)();
    return { data: result, isError: false };
  },
};
```

### read.ts（使用 ctx.cwd）

```typescript
import type { Tool } from './types/tool';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

interface ReadArgs {
  path: string;
  offset?: number;
  limit?: number;
}

export const readTool: Tool<ReadArgs, string> = {
  name: 'read',
  description: '读取文件内容',
  parameters: { ... },
  capabilities: { readOnly: true, scope: 'filesystem', latency: 'fast' },
  async execute(args, ctx) {
    const filePath = resolve(ctx.cwd, args.path);
    const content = await readFile(filePath, 'utf-8');
    // ... slice 逻辑
    return { data: sliced, isError: false };
  },
};
```
