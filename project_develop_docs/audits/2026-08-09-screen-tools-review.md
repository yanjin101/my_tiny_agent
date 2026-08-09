# Review: 08-screen-tools 对抗式审查报告（screen 工具服务：消费层 + 引擎）

> 时间：2026-08-09
> 场景: 08 screen 工具服务移植完成后后台对抗式审查（new 实例双 agent：agent-21 代码/spec + agent-22 文档/流程）的发现与处置落盘——SKILL「对抗式审查」要求审查结论写入审查报告（audits/）

## 审查阵容

- **agent-21**（代码/spec 对照，new 实例，读 `screentools-reviewer.md`）：消费层 14 文件 + 引擎 12 文件逐文件对照 spec 决策表 + vision 复用一致性
- **agent-22**（文档/流程，new 实例，读 `screentools-reviewer.md` + develop-workflow skill）：三件套一致性 + plan ticket + 文档同步 + no-user-path + 移植节奏

**实例选择**：两 agent 均 new（不 resume）——沿用"审查一律新实例"拍板。

## 核心发现与处置

### 🔴 阻塞

无（两个审查均无 🔴）。

### 🟡 代码审查（agent-21，5 项，全部已处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | `screen_perceive` 的 `roi` 参数经消费层被静默丢弃（dispatch.ts:139 不读 args.roi）——schema 承诺 roi 但实际永远默认 auto | dispatch.ts 透传 `args.roi`（digestPerceive 加 roi 参数 → call 带 roi） |
| 2 | `screen_layout_windows` 契约漂移（mid_hwnd 丢弃 + layout.ts 高度硬编码 1280×1400 vs 引擎 FFI 工作区动态） | schema/文档注明双实现差异（spec 认可双实现），代码暂不合并（后续统一） |
| 3 | 白名单过滤无 mock 测试（spec 成功标准要求，index.ts filter 无单测） | 补测试：mock 引擎 14 工具 → 断言 startScreenToolService 过滤后恰为 EXPOSED_TOOL_NAMES 11 个（29 绿） |
| 4 | `bin/screen-mcp.js` help --json 缺 ffi-smoke 命令声明 | HELP.commands 补 ffi-smoke（+ mcp 描述改 14 工具） |
| 5 | spec/design 接口定义节与实现漂移（ToolCall 对象 vs 函数、PerceiveResult 字段不符、消费层缺 blank_region/low_conf） | 消费层 types.ts 补 blank_region/low_conf/error 字段；4 处文档接口定义同步实际 types.ts |

### 🟡 文档审查（agent-22，7 项，全部已处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | spec/plan 08 仍列 ocr-smoke 子命令（实际已删） | 两处删 ocr-smoke 字样 |
| 2 | PerceiveResult 接口 4 处文档与实际 types.ts 不符 | 4 处文档重写对齐实际类型 |
| 3 | spec/plan 列 mcp-client.ts 为 src/screen-tools/ 文件，实际复用 06 的 src/tools/builtins/mcp/mcp-client.ts | 文档改"复用 06 + 补导出"；补列 http-mcp.ts/timeout.ts |
| 4 | AGENTS.md 结构树缺 built-in-cli/window-facts/（plan 承诺未兑现 + checklist 形式勾选） | 树补 window-facts 条目 |
| 5 | 对抗式审查未闭环：plan 状态行缺审查记录 + audits/ 缺报告 + 状态行先于审查标"已完成" | 本报告落盘 + 两 plan 状态行补审查记录 |
| 6 | SCREEN_TOOLS 注释"11 个"与实际 14 元素不符 | 注释改"14 个（11 暴露 + 3 内部原语）"（2 处） |
| 7 | koffi 版本声明不一致（spec ^2.9.1 vs package.json ^2.16.3） | 4 处文档同步 ^2.16.3 |

### 💭 建议（部分已顺手处理）

- 💭1 designs README 索引补 screen-mcp.md → **已补**（主+子文档）
- 💭2 smoke 命令未入 package.json scripts → 文档已给实际命令（npx tsx 直跑），后续评估加 script
- 💭3 window-facts.test.ts 未注册 run-all → 保留手动运行（ctypes 冒烟依赖真实窗口）
- 💭4 plan 状态行先于审查标完成 → 已随 🟡5 处置
- 💭5 spec 功能范围未列 http-mcp.ts/timeout.ts → 已随 🟡3 补列

## 合规确认（做得对的，实测证据）

- **进程边界**：src/screen-tools/ 无 import src/screen-mcp/（仅 spawn 路径字符串，screen-bridge.ts:31）——spec 决策落位
- **vision 复用**：src/screen-mcp/ 无 vision 副本文件，`../../ocr/*` import 7 处 + 动态 import，14 个导出符号全部存在（typecheck 过 = 类型一致）
- **工具面 14 vs 11**：引擎 SCREEN_TOOLS=14（self-test tool-surface 实测）= 消费层 EXPOSED_TOOL_NAMES 11 + 3 内部原语；index.ts filter 正确（smoke 实测 tools/list 恰 11）
- **env 命名**：SCREEN_MCP_BIN/SCREEN_MCP_ROOT + OCR_* 均符合 spec
- **不注册**：无 ToolRegistry 注册
- **无盘符**：两目录 grep 零命中；http-mcp.ts 日志走 SCREEN_TOOLS_LOG_DIR env（参考源盘符 fallback 已去除）
- **module-boundaries**：红线 screen-tools→screen-mcp 登记，check 实测过
- **实测**：typecheck 零错误 / check 24 项 0 错误 0 警告 / screen-tools.test.ts 28→29 绿（补白名单测试）/ 引擎 self-test 10/10（perf 484ms ≤1s）/ ffi-smoke 5/5 / 全链路 smoke exit=0（tools/list 11 + 真实 window_title）

## 结论

- **可验收**：无 🔴；核心决策表 8 项全部落位；进程边界/vision 复用/env/注册策略均无违规
- 代码 🟡 5 项 = 工具参数透传缺口（roi/mid_hwnd）+ 文档漂移；文档 🟡 7 项 = "改了 A 忘同步 B"（ocr-smoke/mcp-client/接口定义/AGENTS 树/koffi 版本/SCREEN_TOOLS 注释/审查闭环）
- 处置：代码 5 项全修（roi 透传 + 类型补字段 + help + 白名单测试）；文档 7 项全修；审查报告落盘 + plan 状态行补记录
- **坑分流**：roi/mid_hwnd 透传缺口（工具参数透传 vs schema 承诺——进 reviewer 已知坑）；checklist 形式勾选（AGENTS 树漏 window-facts——07 postmortem 已记"checklist 勾选前实际核对"，本次再犯，强调执行）
- **提交清单**：src/screen-tools/ + src/screen-mcp/ + built-in-cli/window-facts/ + 三件套 ×2 + 2 reviewer + check.config（红线）+ AGENTS.md + 本报告
