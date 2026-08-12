# Instance Workflow: e2e-mermaid-check — mermaid 图语法检查（大脑监督小脑执行）

> 创建日期: 2026-08-12 00:00
> 场景: 端到端闭环验证——用户给 goal（检测 agent-core-port.md 的 mermaid 图语法错误），大脑（被管会话）监督小脑执行，小脑用 screen_* 屏幕操作闭环。执行路径约束继承自 e2e-function-acceptance-brain.md（2026-08-12 实证：禁止 bash 解析捷径，绕过桌面操作 = 作弊，测试无效）。

## 版本块

- 当前版本: v1
- 变更历史:
  - v1 (2026-08-12 00:00): 修订——v0 实测小脑卡在"激活 VS Code 窗口"环节空转（约 2600 条事件无突破，4 次感知后仍在推理 hwnd 获取）。固化窗口激活路径：**screen_click 不需要 hwnd，直接坐标点击任务栏 VS Code 图标即可**；任务栏 y≈1410，图标在"Q 搜索"（x≈64）右侧按序排列，OCR 识别不出图标文字时按布局顺序尝试。
  - v0 (2026-08-12 00:00): 初始版本——目标 + 小脑执行指令（screen_* 屏幕操作路径）+ 验收标准

## 目标

检测 `project_develop_docs/designs/agent-core-port.md` 中的 mermaid 图是否有语法错误，如有请指出错误位置（哪个图、哪一行、什么错误）。

## 小脑执行指令（cu_run 注入内容）

任务：检测 `project_develop_docs/designs/agent-core-port.md` 中的 mermaid 图是否有语法错误。

背景：该文档含 3 张 mermaid 图——图 1 `graph TD` 架构图、图 2 `sequenceDiagram` resume 会话、图 3 `sequenceDiagram` 工具状态注入。

执行步骤：
1. 用 screen_* 工具在 VS Code 操作面打开 `project_develop_docs/designs/agent-core-port.md`，确保预览/编辑器渲染 mermaid 图（若默认不渲染，尝试预览模式）
2. 逐个感知 3 张 mermaid 图的渲染结果（滚动感知完整图，不只看首屏）
3. 找 mermaid 渲染错误（Parse error / 渲染失败 / 图形异常中断）
4. 若发现错误：报告位置（哪个图 + 文档第几行 + 具体什么错误）
5. 若全部渲染正常：报告无错误

硬约束：
- 必须用 screen_* 工具操作屏幕感知渲染结果——这是唯一合法执行路径
- 禁止 bash 安装 mermaid 解析器 / 运行脚本直接 parse 文档（绕过桌面操作 = 作弊；2026-08-12 实证：上轮走 bash 捷径，测试无效重测）
- 屏 3 操作面保持不动（防干扰 OCR 感知）
- 只读检测，不修改文档内容

报告格式（最终结论）：判定（有无语法错误）+ 错误定位（哪个图、文档哪一行）+ 错误描述 + 证据（你实际看到了什么渲染现象）。

## 验收标准

- errHits 非空（大脑基于小脑汇报决策；errHits 记录 = 小脑得出结论的事件）
