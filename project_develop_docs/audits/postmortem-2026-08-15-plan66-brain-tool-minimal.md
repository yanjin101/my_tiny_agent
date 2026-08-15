# Postmortem：plan 66 大脑工具面极简重构（兼容 dsh 极简模式）

> 创建日期: 2026-08-15 16:30
> 场景: plan 66 实施复盘——工具面 7→3 + cu_memory 4 command + 扁平输入/纯文本输出 + phase 惰性验证 + 去 step + 描述自包含（坑预防分流）。审查报告：`audits/review-2026-08-15-plan66-brain-tool-minimal.md`（先审查后复盘）。

## 复盘（做什么 + 结果）

1. **工具面极简重构落地**：brain-link 7→3 工具（cu_act/cu_observe/cu_status）+ brain-save 4 工具→cu_memory 单工具 4 command——输入 `{command, ...扁平参数}`（SWE-bench 风格），输出纯文本 body + 行尾 `[error: ...]`（数据非 isError）。一次性替换（迁移策略 C），无双轨。
2. **command 分发器**：ACT_COMMAND_MAP（8 动作）+ OBSERVE_COMMAND_MAP（7 观察）把简短 command 重组为 screen-tools 引擎 tool + args——引擎（screen-tools/screen-mcp）零改动（git diff 核对 plan 66 无引擎改动）。
3. **cu_status.status 任务状态**：phase（环境准备|执行|复盘）+ ready + last_action + stalled，**无 step**（小脑无状态）；phase 由确定性工程惰性验证维护——cu_status 调用时 screen_screen_size（实际屏宽）× 归一化换算期望几何 → windows_list 标题 + 几何匹配 → 就位自动写 phase=执行（非大脑自报，根治"大脑老是认为可观测面搭好了"坑）。
4. **去 step**：cu_status/返回/注入消息/BrainInjectionMessage 全部无 step；stalled 检测基于注入摘要 noProgress 保持。
5. **描述自包含 + 坑预防分流（逆向工程）**：A 类工具通用语义坑（click 绝对像素/region 相对/hotkey 主键/zh 切英/layout mid_hwnd/OCR 盲区）直接写进 cu_act/cu_observe 描述——模型第一次就用对，不靠失败反馈试错；B 类应用域坑（VS Code 助记键/标签切换/对话框流程/句柄失效重枚举）进 computer-use 注入模板。**实证：坑记录"layout 只有 2col"实为描述缺失——引擎支持 3col（mid_hwnd），大脑因描述没写而用 2col 近似。**

## 报错/卡点 + 根因

1. **workflow implement 超时**（600s）：coder 主体实现已完成（代码+测试+typecheck 通过），但 workflow CLI delegate 步骤收尾超时。处置：不重跑——主体完成度已由 git diff + npm test 确认，缺的描述校准（design v1→v2）主 agent 直接补（工具描述承载设计定稿文本，属文档同步职责）。
2. **输入法指令矛盾（审查 🟡-1）**：工具描述"zh 不阻塞不必强切" vs 注入模板"zh 必须 shift 切英文"——三处指令冲突。实测定夺以 pit84 实机证据为准（中文输入法拦截 SendInput 吞字符），收敛为"zh 态先 shift 切英文"。
3. **phase 硬编码像素（审查 🟡-3）**：THREE_SCREEN_STANDARD 赌 2560 屏 640/640/1280，非 2560 屏或 norm 覆盖时 phase 永停环境准备（死循环态）。修复：screen_screen_size 实际屏宽 × 归一化动态换算。

## 决策记录（plan 66 变更 vs 原讨论）

- 4 工具命名（cu_act/cu_observe/cu_memory/cu_status）——用户认可
- cu_schema 移除（自包含描述替代独立查询工具）——用户认可
- "扁平 JSON 比嵌套更熟"为推断——待 A/B 实测验证（未做，标记后续）
- 输入法切英结论以 pit84 实机证据为准（zh 拦截吞字符）——非"zh 不阻塞"（design v1 误判，审查纠正）

## 坑预防分流

| 坑 | 预防 | 去向 |
|----|------|------|
| 工具描述与注入模板指令冲突（三处不一致） | 描述/模板同源收敛——输入法行为以实机证据定夺，单点事实源 | 🔒 描述定稿后逐字固定（prompt 一致性）——后续改行为需三处同改 |
| phase 硬编码像素赌屏宽 | screen_screen_size 实际宽度 × 归一化动态换算（与搭屏同源） | 🔒 代码已修（checkThreeScreenReady 动态几何） |
| workflow delegate 超时误判"未完成" | 主体完成度以 git diff + test 确认，不盲目重跑 | 📖 案例（本文档） |
| 大脑踩"layout 只有 2col"（描述缺失） | 工具描述写全能力（三列传 mid_hwnd）——坑是描述没写清，不是能力缺 | 🔒 描述自包含 + A 类坑预防进描述 |

## 验证

- npm test 全绿（核心完成 69.1s）+ npm run check --strict 25 项全过 + npm run verify 全绿（typecheck/test/check/解耦断言/存储断言）
- 端到端未实测（新工具面待 e2e 验证——phase 惰性验证/纯文本返回/command 分发需真机大脑会话确认）
