# Postmortem：plan 61 感知工具选型决策

> 创建日期: 2026-08-15 08:35
> 场景: plan 61 完成复盘——从 e2e 踩坑（坑 104/105）到工具选型决策落地，记录决策/坑/预防分流

## 过程复盘

### 触发源
- e2e 回归（yolo-recall-computer-use）暴露：大脑三分屏多次误判"已搭好"（实际未就位）——坑 104（YOLO/OCR 判布局不可靠）、坑 105（layout 只当 2col 漏三列）
- 根因分析：非工具缺失、非描述缺失（plan 55 已透传描述）——**选型决策缺失**：大脑不知道 win API（确定性几何）/ YOLO（图标）/ OCR（文本）何时用哪个、怎么组合

### 方案演进（用户拍板链）
1. 初版：工具 schema 描述优化 + 选型决策表写 goal 模板
2. 用户补充：组合模式案例（"vscode关闭要打开 → 优先 win api 和 yolo 识别图标 → 鼠标移上去 OCR 看是不是 vscode"）——**多通道协同，不盲点**
3. 用户再补：**选型决策是通用认知，应进大脑 profile（env.md → AGENTS.md 大脑环境指示节）**，不只藏 goal 模板——双落点

### 实施
- 委托 coder：模板加「感知通道选型」节 + 7 工具 description 选型提示 + 测试（6 文件）
- 主 agent：大脑 profile 更新（env.md + AGENTS.md）+ spec/design/plan
- 对抗式审查（openhandstools-reviewer）发现：① 三处"17"工具数错误（实际 15）；② `<acceptance>` 占位符不匹配预存 bug——均修复 + 补测试

### 回归验证
- 端到端回归（e2e-mstlkvkt）：选型纪律 ✓（布局用 screen_windows_list 权威坐标 + 三列 cu_schema 确认）——坑 104/105 通过
- VS Code 启动仍受阻（环境限制：keybd_event Win 键系统层面无效 + 无 hover/双击工具）——独立能力缺口，不在 plan 61 范围

## 坑与决策记录

| 项 | 内容 | 预防分流 |
|----|------|---------|
| 坑 104 | YOLO/OCR 判布局不可靠 → 布局确认强制 win API | 📖 大脑 profile 选型纪律（env.md）+ 工具 description"不用于判布局"提示 |
| 坑 105 | layout 只用 2col 漏三列 → 用前 cu_schema 查详情 | 📖 选型纪律"layout 三列用 mid_hwnd + norm"（env.md）+ cu_schema 纪律 |
| 决策 | 选型决策进大脑 profile（用户拍板） | 📖 env.md → AGENTS.md 大脑环境指示节（hook 每次会话注入） |
| 审查发现 | "17"工具数错误 / 占位符不匹配 | 🔒 测试补断言（acceptance 替换生效 + 无残留）——代码化兜底 |

## 遗留（独立议题，不在 plan 61）

- **VS Code 启动能力缺口**：keybd_event Win 键系统层面无效 + screen_click 无 hover/双击 → 启动未运行应用不可靠。候选：新增 hover/双击原语 / 修复 Win 键注入 / 固定 VS Code 任务栏。待用户拍板（plan 62 候选）
- brain-link.ts:77 注释"14 暴露工具"仍过期（未改——非本次范围，随下次接触顺手修）

## 结论

plan 61 目标达成：大脑获得显式工具选型引导（win API 确定性优先 + YOLO/OCR 定位 + 组合不盲点），坑 104/105 回归通过。剩余 VS Code 启动是独立能力缺口，需独立 plan。
