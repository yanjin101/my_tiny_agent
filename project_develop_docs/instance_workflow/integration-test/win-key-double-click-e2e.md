# Instance Workflow: win-key-double-click-e2e — plan 62 实机回归（双击 + Win 键修复）

> 创建日期: 2026-08-15 09:25
> 场景: 集成/端到端回归——验证 plan 62（双击原语 + Win 键修复）在真实 x64 环境生效。**核心 = 确定性工具能力验证（非大脑闭环）**：直接调 screen-tools 确认双击/Win+R/Ctrl+Shift 事件注入成功 + 系统响应。
> 模板: integration-test-workflow（contract + execute + review）

## 测试对象（被测代码）

| 对象 | 改动 | 来源 |
|------|------|------|
| `screen_click {double:true}` | 双击原语（move + down/up ×2 + 80ms） | plan 62 |
| `screen_hotkey {win}` / `{win,r}` | Win 键修饰键 SendInput 扫描码（系统快捷键识别） | plan 62 |
| `screen_hotkey {ctrl,shift}` | 输入法切换（plan 57 回归——缓冲修复后重验） | plan 57 + 62 |
| INPUT 缓冲 | x64 ABI 修复（cbSize=40/wVk@8/wScan@10） | plan 62 审查 🔴#1 |

## 预期行为 → 可验证判据表

| # | 预期行为 | 可验证判据（命令/脚本可机械判定） |
|---|---------|----------------------------------|
| 1 | screen-tools 服务加载新代码 | 8123 服务重启后 `tools/call screen_click` 返回含 double 字段支持（schema 透传） |
| 2 | 双击原语事件序列正确 | 单测已断言（ffi.test.ts INPUT_LAYOUT + mcp-server.test.ts double 分支）——集成级：dispatch 层 `double:true` → 下游收到 double（screen-tools.test.ts） |
| 3 | **Win+R 打开运行对话框（实机）** | `screen_hotkey {win,r}` 后 `screen_windows_list` 出现「运行」对话框窗口（确定性 win API 确认——非 OCR 猜） |
| 4 | **双击文件启动 VS Code（实机）** | 在资源管理器双击目标文件（`.md` 关联 VS Code）→ `screen_windows_list` 出现标题含「Visual Studio Code」窗口 |
| 5 | Ctrl+Shift 输入法切换（实机回归） | `screen_hotkey {ctrl,shift}` 前后 `cu_input_method`/`screen_input_method` 状态变化（zh↔en）——**坑 102 重估**：缓冲修复后是否恢复 |
| 6 | 无回归 | `npm run verify` 全绿（typecheck + 全量测试 + check 25 项） |

> 判据 3/4/5 是**实机验证**（依赖真实 Windows 注入）——坑 102 教训：SendInput 对系统快捷键可能仍部分无效（物理边界）；**判据 3/4/5 任一失败 → 记录"系统响应未达成"而非"事件注入失败"**（用 screen_windows_list 区分：窗口出现 = 注入成功+系统响应；窗口没出现 = 注入或系统限制）。

## 执行步骤（Step 2-4 按 integration-test-workflow）

1. 实例化确认（本文件）
2. 测试脚本（先于实现——但实现已完成，本次 = 回归验证）：**直接调 screen-tools 8123**（不建大脑会话——确定性工具验证，非 e2e 四契约）
3. 执行：重启服务（加载新代码）→ 逐条判据验证（curl/工具面调用 + screen_windows_list 确认）
4. 验证：判据表全绿 = 完成；红 → bug-fix-workflow
5. 回归：npm run verify

## 前置条件（环境事实）

- [x] plan 62 已提交（05a9fed）；服务需重启加载新代码（screen-mcp 引擎 + screen-tools 分发层）
- [ ] 实机可操作（真实桌面——双击/Win+R/Ctrl+Shift 需真实 Windows 响应）
- VS Code 当前关闭（e2e 残留）——判据 4 顺带验证启动能力
- 坑 102 归因修正：SendInput 缓冲错误已修，系统快捷键识别度待实机重验

## 熔断

- 重复踩坑 ≥10 次 或 耗时 ≥5 分钟未突破 → 退出进审计
- 判据红 → 退出测试 → bug-fix-workflow（区分：代码 bug vs 系统物理限制）
