# Check computer_use 通用检测子功能设计

> 创建日期: 2026-08-03 10:35
> 场景: 实现 spec `specs/modules/check-computer-use.md`——check 的 computer_use 通用检测（概率性提示，info 级，不引入 parser，复用 mcp_call + UIA）
> 前置: `specs/modules/check-computer-use.md`、`built-in-cli/check/experimental/computer-use/README.md`（实验结论：UIA 无需多模态可读 VS Code 预览 mermaid 报错）

## 1. 核心设计

**新检查器 `computer-use-hint`**（experimental 性质，注册进 check 但输出纯 info 级）：

```
扫描文档（config 指定目录）
  → 检测渲染内容信号（mermaid 代码块）
  → 命中 → info 级诊断 COMPUTER_USE_HINT
    + hint：mcp_call 调用示例 + "概率性检测，可忽略"
  → 未命中 → 静默
```

**关键语义**（设计决策，勿改）：
- **概率性提示**：info 级——"是否执行操作由 agent/人在具体业务过程中决定"（对齐 check README 的 info 语义），不阻断、不累计 warning
- **零依赖**：检测用正则（` ```mermaid ` 代码块），不引入 mermaid parser（用户决策：不引入依赖）
- **通用性**：检测目标是"渲染内容"（当前 MVP 只认 mermaid 代码块，Phase 2 扩图片/表格），不是绑定 mermaid 语法
- **消费 mcp_call**：check 只输出提示 + 调用方法，agent 决定是否调（用户决策 B）

## 2. 模块结构

```
built-in-cli/check/src/checkers/computer-use-hint.ts
```

**不做** `src/tools/builtins/mcp/` 的任何改动——check 是独立可移植 CLI，通过输出 hint 让 agent 调 mypi 的 mcp_call（两者解耦）。

### 检查器实现

```ts
export const computerUseHintChecker: Checker = {
  name: "computer-use-hint",
  async check(rootDir, config) {
    // 1. 扫描配置指定目录的 .md
    // 2. 检测 mermaid 代码块：```mermaid 围栏
    // 3. 命中 → info 诊断：
    //    code: "COMPUTER_USE_HINT"
    //    severity: "info"
    //    message: `文档含 N 处渲染内容（mermaid 图），语法未做确定性校验`
    //    hint: `可用 computer_use 验证（概率性，可忽略）：
    //           mcp_call({server:"windows", tool:"Snapshot", args:{use_vision:false}})
    //           或打开 VS Code 预览查看渲染结果`
  },
};
```

### 配置（default-config.json）

```jsonc
"computerUseHint": {
  "enabled": false,          // 默认关闭（experimental）
  "severity": "info",        // 固定 info（概率性）
  "files": ["project_develop_docs/**"]
}
```

**默认关闭**——experimental 功能不默认启用，用户/agent 需要时开启（对齐"MVP 实验"定位）。

## 3. 检测逻辑（零依赖正则）

```ts
// mermaid 代码块：```mermaid ... ```（多行）
const MERMAID_BLOCK_RE = /```mermaid\s*\n([\s\S]*?)```/g;

function countRenderableContent(content: string): number {
  let count = 0;
  const re = new RegExp(MERMAID_BLOCK_RE);
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) count++;
  return count;
}
```

- 只统计**存在的渲染内容块数**，不解析语法（零依赖、无 LLM、确定性正则）
- 未来扩展：图片 `![](...)`、mermaid 变体（mindmap/sequenceDiagram 都是 ```mermaid 围栏，已覆盖）

## 4. 注册与输出

- `runner.ts` CHECKERS 注册 + `isCheckEnabled` map 加 `"computer-use-hint": "computerUseHint"`
- `config.ts` CheckConfig 加 `computerUseHint` 字段
- `formats/text.ts`：info 级已支持（`[INFO]` + 计入 infos），无需改
- 输出示例：
  ```
  [INFO]   文档含 3 处渲染内容（mermaid 图）  [doc: check.config.json (computerUseHint)]
           💡 可用 computer_use 验证（概率性检测，可忽略）：
              mcp_call({server:"windows", tool:"Snapshot", args:{use_vision:false}})
              （mypi agent 可用；或打开 VS Code 预览查看渲染结果）
  ```

## 5. 与 experimental 目录的关系

- `built-in-cli/check/experimental/computer-use/`（实验探针：uia-probe.ts / uia-direct-probe.py）**保留**——它们是"验证 UIA 能力"的实验证据
- `computer-use-hint` 检查器是**正式 checker**（但默认关闭）——把实验结论转化为 check 的实际能力

## 6. 测试

- 单测：构造含 mermaid 块的文档 → info 诊断；无 mermaid → 静默；多块计数正确
- 不调真实 MCP（check 只输出提示，不执行 computer_use）——测试零外部依赖
