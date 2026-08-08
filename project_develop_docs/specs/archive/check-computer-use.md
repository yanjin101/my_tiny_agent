# Check computer_use 通用检测子功能规格

> 创建日期: 2026-08-03 10:30
> 场景: check 需要 computer_use 通用检测能力——用户决策：**不做 mermaid 解析器**（①引入依赖 ②流程图不只有 mermaid 语法 ③computer_use 能力更通用 ④VS Code 自带渲染可复用），做概率性检测提示（info 级，agent 可忽略）。实验已证明：UIA 文本通道无需多模态模型即可读到 VS Code 预览的 mermaid 报错（`experimental/computer-use/README.md` v2 结论）。
> 状态: 草稿

## 业务场景

check 在确定性校验（如 doc-flow-diagram 检查"有流程必有图"）之外，需要一种**通用视觉/界面检测**能力：当文档含**无法确定性验证的渲染内容**（mermaid 图、渲染图表、界面截图等）时，提示 agent 可用 computer_use（UIA 文本通道）打开编辑器预览验证——概率性检测，检测出来最好，检测不出来无妨，**不阻断、可忽略**。

## 核心决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 是否做语法解析 | **不做**（不引入 mermaid parser） | ①引入依赖 ②不只 mermaid ③VS Code 自带渲染可复用——UIA 读渲染结果即可 |
| 检测语义 | **概率性提示**（info 级） | 不是确定性校验——检测到"有渲染内容"时给提示，agent 决定是否用 computer_use 验证 |
| 通用性 | **不绑定 mermaid**——任何渲染内容（图/表/截图）都可提示 | computer_use 是通用能力，检测目标是"需要视觉验证的内容"而非特定语法 |
| 消费方式 | 输出 info 级诊断 + hint（含 `mcp_call` 调用示例） | agent 读到提示后自行决定调不调 computer_use |
| 与 mcp_call 关系 | **消费 mcp_call**（已实现） | check 不直接调 MCP，只输出"待验证清单 + 调用方法"（用户决策 B） |

## 输入/输出契约

| 输入 | 来源 | 说明 |
|------|------|------|
| 扫描文档 | config 指定（如 `project_develop_docs/**`） | 检测含渲染内容的文档 |
| 渲染内容信号 | 文档内 mermaid 代码块 / 图片引用 / 复杂表格 | 判定"需要视觉验证" |

| 输出 | 去向 | 说明 |
|------|------|------|
| info 级诊断 | check 输出 | 提示"文档含 N 处渲染内容，可用 computer_use 验证" |
| hint | 诊断附 hint | `mcp_call({server:"windows", tool:"Snapshot", ...})` 调用示例 + 说明概率性可忽略 |

## 功能范围

- **Phase 1（MVP）**：检测文档中的 mermaid 代码块 → 输出 info 级提示 + hint（含 mcp_call 示例）；可配置扫描目录
- **Phase 2（完善）**：检测图片引用/复杂表格等更多渲染内容；提供一键打开预览的辅助
- **NOT in scope**：语法解析（不做 parser）、自动调用 computer_use（check 只提示，agent 决定）、截图视觉检测（需多模态模型，超出本功能）

## 成功标准

1. 文档含 mermaid 代码块时，check 输出 info 级诊断（不阻断、不累计 warning）
2. hint 含 `mcp_call` 调用示例（agent 可照抄调 computer_use）
3. 无渲染内容的文档不产生诊断
4. `npm run check` + `npm test` 通过
5. 不引入任何新依赖（零依赖原则，与 check 一致）
