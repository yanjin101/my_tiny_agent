# 坑 84：mermaid 语法错误 check 拦不住（doc-flow-diagram 只查存在性）

> 创建日期: 2026-08-13 23:20
> 场景: 用户指出 deepseek-harness 研究报告中 mermaid 图 lexical error（subgraph 中文括号）——全仓扫描发现 9 个文件语法错误但 check --strict 全绿，暴露 doc-flow-diagram 只查存在性不验语法的防腐化缺口
> 时间：2026-08-13
> 模块：文档体系（doc-flow-diagram check）
> 输入/输出问题：写 mermaid 图（research/designs）→ `npm run check --strict` 全绿 → 浏览器渲染 lexical error（subgraph 中文括号 / 节点 `{id}` 花括号 / 边标签特殊字符）
> 根因：`doc-flow-diagram` 检查项只查"有流程描述必有 mermaid 图"（**存在性**），不校验 mermaid **语法**；mermaid 语法校验脚本存在（coderead-common/check-mermaid.mjs）但不在 check 引擎内，靠自觉跑
> 修复：全仓扫描 9 个文件 mermaid 语法错误全修（新写 2：deepseek-harness 报告 + cu-save design；模板 1：designs/template.md 占位符 `{...}` 非法；存量 6：workflow-refactor 报告 + serve-removed design + agent-core-port + approval-gate-sandbox + ocr + openhands-agent-sdk + nuphus）；存量清零

## 高频易错 mermaid 语法点（2026-08-13 实测，写图必查）

1. **subgraph 标题中文括号**：`subgraph 阶段（按需 Read）` → 报 Lexical error on line 2 → 必须引号包裹 `subgraph "阶段（按需 Read）"`
2. **节点文本花括号**：`[workflow-{v}.md]` / `[{id}]` → 引号包裹 `["workflow-{v}.md"]`
3. **边标签特殊字符**：`-->|GET /api/sessions/{id}/events|` / `-->|OcrBlock[] 标记|` / `-->|GET /static/*|` → 引号包裹或去特殊字符
4. **菱形节点含括号**：`B{registry.lookup(cmd)}` → 引号包裹 `B{"registry.lookup(cmd)"}`
5. **template 占位符**：`{架构图：...}` 花括号占位 → 用 `%% 注释` + 占位节点

## 预防分流（踩坑闭环）

### 🔒 可代码化 → check（待进，plan 42）

- **doc-flow-diagram 增强或新增 mermaid 语法检查项**：复用 coderead-common/check-mermaid.mjs 的解析逻辑（或自实现，把 mermaid 解析器内嵌 check 引擎），对所有 md 的 mermaid 块做语法校验——mermaid 语法错误从 📖 自觉升级为 🔒 程序强制。**登记 plan 42（skill-freshness 防腐化）待办**

### 📖 流程约束（高频，进 doc-writing.md）

- **mermaid 语法五条纪律**（上文高频易错点）写进 `develop-workflow/doc-writing.md`——写图即查：subgraph 括号引号 / 节点花括号引号 / 边标签无特殊字符 / 菱形节点引号 / 占位符用注释

### 📝 案例留档（低频）

- 本坑（现象/根因/修复）——devlogs 追溯
