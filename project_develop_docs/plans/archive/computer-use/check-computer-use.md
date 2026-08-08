# Plan: check computer-use-hint 检查器（概率性通用检测）

> 创建日期: 2026-08-03 10:40
> 场景: 实现 check 的 computer_use 通用检测子功能——不引入 mermaid parser（用户决策：不引依赖/不只 mermaid/更通用/复用 VS Code 渲染），输出 info 级概率性提示（agent 可忽略），消费 mcp_call
> 依据: `specs/modules/check-computer-use.md`、`designs/check-computer-use.md`、`built-in-cli/computer-use/computer_use_goal_runtime/docs/devlog.md`（开发记录：UIA 无需多模态可读 VS Code 预览报错 → 像素级路线演进）

> 状态：已完成（2026-08-03）
> 实现偏差说明：
> - **默认关闭**：`computerUseHint.enabled=false`（experimental 不默认启用，需用时开）
> - **info 输出已验证**：启用后输出 `[INFO] 文档含 N 处渲染内容（mermaid 图）` + hint（含 mcp_call 示例 + "概率性可忽略"标注），汇总计"1 提示"
> - **绝对路径 files 的边界**：`--root` 与绝对路径 files 拼接会错位（相对项目根路径正常）——配置用相对路径（如 `project_develop_docs/**`）
> - **README 补流程图**：按 check 开发规范（每个 checker 须画 mermaid 流程图）在"架构与流程"节加了 computer-use-hint 流程图

## 设计取舍记录（供执行者理解，design 只写终态）

- **不做语法解析**：检测只认 ` ```mermaid ` 围栏（正则计数），不解析内容——零依赖、无 LLM、确定性
- **info 级概率性**：不阻断、不累计 warning、agent 可忽略——"检测出来最好，检测不出来无妨"
- **默认关闭**：experimental 功能不默认启用，agent/人需要时开（config `computerUseHint.enabled=true`）
- **check 不直接调 MCP**：只输出 hint（含 mcp_call 调用示例），agent 决定是否执行（用户决策 B）
- **通用性**：检测目标是"渲染内容"，当前认 mermaid 围栏（mindmap/sequenceDiagram 等都在 ```mermaid 下，天然覆盖），Phase 2 扩图片/表格

## 变更范围

**新增：**
```
built-in-cli/check/src/checkers/computer-use-hint.ts      — 检查器（零依赖正则检测 mermaid 块 → info 诊断 + hint）
built-in-cli/check/src/checkers/computer-use-hint.test.ts — 单测（含 mermaid → info；无 → 静默；多块计数）
```

**修改：**
```
built-in-cli/check/src/runner.ts           — CHECKERS 注册 + isCheckEnabled map 加 computer-use-hint
built-in-cli/check/src/config.ts           — CheckConfig 加 computerUseHint 字段
built-in-cli/check/default-config.json     — 加 computerUseHint（enabled:false, severity:"info", files:["project_develop_docs/**"]）
built-in-cli/check/README.md               — 检查项表加 computer-use-hint 行 + info 语义说明
```

## 分步实施

### Step 1 — 检查器实现（computer-use-hint.ts）

- `countRenderableContent(content)`：正则 ` ```mermaid ... ``` ` 计数（零依赖）
- `computerUseHintChecker.check()`：扫 `cfg.files` 指定目录的 .md → 每文件计数 → 命中输出 info 诊断：
  - `code: "COMPUTER_USE_HINT"`
  - `severity: "info"`
  - `message: 文档含 N 处渲染内容（mermaid 图），语法未做确定性校验`
  - `hint: 可用 computer_use 验证（概率性检测，可忽略）：mcp_call({server:"windows", tool:"Snapshot", args:{use_vision:false}}) 或打开 VS Code 预览查看渲染结果`
- **验证**：单测——含 mermaid 块 → 1 条 info；无 → 0 条；3 块 → 计数 3

### Step 2 — 注册 + 配置

- `runner.ts`：CHECKERS 数组加 `computerUseHintChecker`；`isCheckEnabled` map 加 `"computer-use-hint": "computerUseHint"`
- `config.ts`：CheckConfig 加 `computerUseHint: { enabled, severity, files }`（severity 固定 info）
- `default-config.json`：加 `computerUseHint: { enabled: false, severity: "info", files: ["project_develop_docs/**"] }`
- **验证**：`npm run check` 通过（检查器注册无冲突）；`--checks computer-use-hint` 可单独跑

### Step 3 — README + 闭环

- `built-in-cli/check/README.md`：检查项表加 computer-use-hint 行（含 info 语义：概率性、可忽略）
- **闭环验证**：
  ```
  npm run check   — 18+1 项全绿（computer-use-hint 默认关闭，不产生诊断）
  npm test        — 新增 computer-use-hint 用例全过
  npm run check -- --checks computer-use-hint  — 单独跑：默认关闭 → 无输出（预期）
  ```

## 成功标准

1. 文档含 mermaid 块时（enabled=true），输出 info 级 `COMPUTER_USE_HINT` + hint（含 mcp_call 示例）
2. 无 mermaid 块 → 无诊断
3. 默认关闭（experimental），不影响现有 check 输出
4. 零新依赖；`npm run check` + `npm test` 全绿
