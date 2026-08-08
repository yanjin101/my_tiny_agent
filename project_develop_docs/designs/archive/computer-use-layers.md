# computer_use 四层架构设计（子 agent / skill / mcp / mcp 执行引擎）

> 创建日期: 2026-08-03 16:15
> 场景: computer_use 端到端实践（验证 0154 文档 mermaid 渲染）反复踩坑后，梳理四个组件的职责边界与协作关系：**MCP 工具层 / MCP 执行引擎 / 子 agent / skill**。决策依据：主会话直接跑屏幕操作触发 Windows bug（窗口/输入串扰）、activate 盲信 `activated:true` 导致感知截错窗口、打字/滚动太快导致目标未被识别——逐项沉淀为分层机制。
> 状态: 已实现（2026-08-03，S0-S4 端到端验证通过：0154 mermaid 渲染验证闭环，渲染正常）。**2026-08-03 修订**：心智模型澄清（小脑 vs 反射弧）+ 引擎闭环状态机（感知状态/变化信号），见 §2c、§2d。

## 1. 四层职责（从底到顶）

| 层 | 组件 | 职责 | 关键机制 |
|----|------|------|---------|
| **L1 工具层** | MCP server（nuphus / windows） | 原子操作：感知（`desktop_perceive`）、点击/滚动/输入/激活（`desktop_mouse`/`desktop_input`/`desktop_window_activate`）、窗口截图（`desktop_window_screenshot`） | nuphus **内建**人类操作逻辑：`ensure_active`（激活→校验→AttachThreadInput 强制）、事件级节奏（点击 50ms/滚轮逐格）、`automation_lock` 跨进程互斥 |
| **L2 执行引擎** | nuphus MCP adapter（`engine.ts`，**HTTP MCP server 常驻** :17891） | 包装 nuphus 为消化版 screen_* 工具；**感知消化**（截断/去噪/报错提取，控制上下文）；**窗口级感知**（`screen_perceive {target_hwnd}` 只 OCR 目标窗口，避免全屏混入其他窗口文本）；**确定性逻辑**（遮挡清除 `screen_clear_obstacles`、放弃阈值 `no_progress`） | 7 工具：`screen_perceive`（含 `no_progress` 程序化放弃信号，连续 3 次感知相同即触发）/`screen_act`（**API 激活 + 点击 fallback 双通道**，突破 Windows 前台锁）/`screen_click`/`screen_scroll`/`screen_hotkey`/`screen_type`/`screen_back`/`screen_clear_obstacles`；每工具 ≤5s 超时；**常驻避免每次拉起 nuphus**（stdio 模式每次 kimi -p 会残留 nuphus 进程累积触发 Windows bug） |
| **L3 执行隔离 + 驱动** | kimi -p session（screen-operator agent） | **tools 白名单仅 `mcp__engine__*`**（模型看到前过滤 + 执行前强制，杜绝滑回 Read/Grep/Bash）；agent 绑定 session（resume 自动恢复）；workflow md 由引擎注入 prompt | loop：读 workflow → 执行 screen_* → 感知消化结果 → 决策 → …；放弃阈值：同一动作重试 ≤2、no_progress 立即放弃、总预算 3 分钟 → 归还前台 + blocked 汇报 |
| **L4 决策交互** | 主 agent + 用户 | **只观察 + 交互**：启动 run / resume、实时看输出、转达用户确认、收尾汇报；**不发执行指令** | 心智模型：大脑（用户+主 agent）/ 小脑（kimi -p session）/ 反射弧（kimi -p 机制）/ 手眼（nuphus） |

## 2. 协作关系

```mermaid
flowchart TB
    U["用户（kimi 终端前台）"]
    A["L4 主 agent（观察者）<br/>启动 run/resume · 查看 · 转达确认"]
    S["L3 kimi -p session（screen-operator）<br/>tools 仅 mcp__engine__* · 读 workflow 执行"]
    E["L2 引擎 adapter（HTTP 常驻 :17891）<br/>screen_* 工具 · 感知消化 · 窗口级感知 · no_progress"]
    M["L1 nuphus MCP（手眼）<br/>原子操作 + 内建人类操作逻辑"]
    U <--> A
    A --"run / resume 驱动"--> E
    E --"spawn / 续跑 session"--> S
    S --"mcp_call（mcp__engine__*）"--> E
    E --"MCP 调用"--> M
    E --"归还前台 + 里程碑状态"--> U
```

**调用链**：用户发起 → 主 agent 读 skill 决定方案 → 派子 agent（后台）→ **子 agent 驱动思考循环**（见下）→ 每轮做→确认→想→汇报主 agent → 主 agent 转达用户确认 → 确认后执行下一步。

## 2b. 子 agent 思考循环（loop，核心语义）

```
循环（子 agent 驱动，每轮）:
  1. 做    —— 执行一个动作（引擎四原语，目标窗口前台）
  2. 确认  —— 开始 = 原子化归还前台（back 原语：activate kimi + 校验 + 重试）；然后感知/分析结果
  3. 想    —— 子 agent（LLM）基于感知结果思考:
              · 这一步结果如何？符合预期吗？
              · 发现问题/异常了吗？（引擎超时返回 error:timeout 也在此分析，不死等）
              · 下一步做什么、为什么？
  4. 汇报  —— 向主 agent 报告【思考结果 + 将要做的事】（做之前）
  5. 等确认 —— 主 agent 转达用户，用户确认/调整
  6. 执行  —— 确认后回到 1（执行下一步）
```

**关键语义**：
- **"想"是子 agent 的 LLM 思考**（基于感知/确认结果推理），不是脚本写死的文本
- **做之前必须汇报**（思考结果 + 计划），用户确认后才执行——用户始终掌握"将要发生什么"
- **切到前台终端（kimi）只发生在确认阶段**（第 2 步），其余时间子 agent 在目标窗口前台操作
- 感知截目标窗口的前提：每轮做之前 `activateWithVerify` 确保前台是目标

## 2c. 心智模型澄清（2026-08-03 修订，用户纠正）

**同一 kimi -p 进程有两个身份，职责不可混淆**：

| 类比 | 组件 | 职责 | 约束 |
|------|------|------|------|
| **大脑** | 用户 + 主 agent | 设定目标、判断里程碑、最终决策、确认 | 不逐动作干预 |
| **小脑** | kimi -p **session**（wire 记忆） | 协调动作序列、保持执行上下文（动作怎么编排、上一步结果） | **不做高级认知决策** |
| **神经反射弧** | kimi -p **机制**（LLM 循环） | **感知刺激 → 快速判断 → 动作输出的自动环路**，不经过大脑 | 不参与目标级推理 |
| **手眼** | nuphus MCP | 原子操作（感知/鼠标/输入/激活） | 只执行不决策、不编排 |

**关键澄清**：**"判断当前是什么状态"（preview/源码、滚动位置、报错与否）是反射弧的固有职责**——发生在感知→动作的自动环路里，是低层快速判断，**不是小脑的高级认知决策**，也不是引擎的规则判断。小脑只记忆"上一步做了什么、结果如何"（wire 承载），不做判断。

**错误框架（避免）**："引擎给信号 + 让小脑做语义判断"——小脑不做判断；判断是反射弧固有部分。正确框架：**引擎给可决策信号（刺激）→ 反射弧自动消费（感知→判断→动作）→ 小脑记忆（wire）**。

## 2d. 引擎闭环状态机（2026-08-03 修订）

**问题**：引擎当前是"无状态工具投递员"——感知给摘要不给状态、动作发出去不管结果、确认全靠 LLM 拿 OCR 文本猜（坑 23/26/27 同源）。设计要求的闭环（做→确认→想→汇报→执行）在 run 模式未落地。

**闭环状态机**（引擎维护跨调用感知状态）：

```
循环（反射弧驱动）:
  1. 感知 —— 引擎返回状态快照：errHits + 相对上次的 content_changed 信号（确定性）
  2. 判断 —— 反射弧（kimi -p LLM 循环）基于状态决定下一步动作（低层快速判断）
  3. 执行 —— 引擎原子动作（screen_*）
  4. 确认 —— 引擎对比动作前后感知状态，返回"生效/无效"信号（content_changed / scroll_ineffective）
  5. 回到 1
退出: 任务完成 / 重试≤2 / 无进展（引擎程序强制）
```

**引擎职责（L2，确定性信号）**：
- **跨调用感知状态**：引擎内部维护感知指纹（按 focus 键：window hwnd / region / fullscreen），每次感知返回 `content_changed`（相对上次指纹变化）
- **滚动确认**：`screen_scroll_page`/`screen_scroll` 滚动后自动感知并对比 → 返回 `content_changed` + 无变化时 `scroll_ineffective: true`（即时信号，不等 LLM 自觉）
- **no_progress 升级**：不再只靠"连续 3 次指纹完全相同"（OCR 噪声让指纹几乎必变→永不触发）；滚动后指纹未变 = 滚动无效 → 即时返回信号

**判断职责（L3 反射弧，语义判断）**：preview/源码判定、滚动位置、报错文本识别——全部由 kimi -p LLM 循环基于引擎信号完成，引擎不做规则判断（OCR 噪声不可枚举，规则必然漏）。

**职责边界**：引擎 = 给可决策信号（确定性）；反射弧 = 消费信号做判断 + 动作（低层自动）；小脑 = 记忆（wire）；大脑 = 目标/确认。

## 3. 分层理由（踩坑 → 机制）

| 踩坑（实测） | 分层机制 | 归属层 |
|-------------|---------|--------|
| 主会话直接跑屏幕操作 → 窗口/输入串扰触发 Windows bug（鼠标变慢、焦点混乱） | **子 agent 后台隔离执行**（L3）；主会话只收发结果 | L3 |
| nuphus activate 返回 `activated:true` 但前台未真正切换 → 感知截到 kimi 终端 | **`activateWithVerify`**：activate → window-facts 校验 → 未切换重试 | L2 |
| `desktop_input` 一次性注入 27 字符（内部 5ms/字符）→ VS Code 过滤跟不上，enter 打开默认项 | **`typeSlow`**：逐字符 + 过滤稳定 + 单独回车 | L2 |
| 连续滚动 4 次再感知 → 渲染未稳定，报错被滚过去没识别 | **`scrollPerceive`**：滚动一次→稳定→感知一屏（滚一屏看一屏） | L2 |
| 每步之间归还太早 → 下一步感知丢窗口上下文（截错屏） | 每步 do 第一步 `activateWithVerify`；感知在归还前完成 | L2 |
| 归还状态不可信（activate 返回 ok 但前台没回 kimi） | 归还后 `window-facts` 校验（[归还] ok/FAILED） | L2 |
| 操作太快用户看不到过程 | **子 agent 思考循环**：做→确认（切前台）→想（LLM）→汇报（做之前）→等确认 | L3+L4 |
| 不知道 preview 按钮在哪（UIA 树无按钮节点，VS Code Electron 局限） | 命令面板（文本命令）替代图标按钮 | L1 选型 |
| **stdio MCP 每次 kimi -p 拉起新 nuphus，kimi 退出不回收 → 进程累积，多 nuphus 抢 automation_lock → 鼠标变慢** | **HTTP MCP server 常驻**（engine.ts http-mcp :17891，kimi code 以 url 连接），模型只加载一次、进程只有一份 | L2 |
| **全屏遮挡窗口（如另一个项目的 VS Code 全屏）盖住目标窗口 → 感知看到错误内容** | **`screen_clear_obstacles`**：确定性逻辑（列窗口→找覆盖目标中心的全屏窗口→移出屏幕），小脑零判断 | L2 |
| **Windows 前台锁拒绝 SetForegroundWindow（用户活跃操作时 act 失败）** | **act 点击 fallback**：API 激活失败 → 模拟点击目标窗口中心（注入点击被当作用户输入 → 突破锁） | L2 |
| **nuphus perceive 是全屏截图，多窗口同时在屏时 OCR 混入其他窗口文本** | **窗口级感知**：`screen_perceive {target_hwnd}` 用 `desktop_window_screenshot` 截目标窗口 + 对该图 OCR | L2 |
| **PaddleOCR 对 VS Code 编辑器小字号渲染文本识别率低（只能看到顶部 UI，看不到正文）** | 已知边界（OCR 能力）：子 agent 感知不到编辑器内容时靠 no_progress 放弃，不硬试 | L1 边界 |
| **workflow 软约束（"连续相同→放弃"）LLM 不遵守（每次换动作自认有进展）→ 无限重试** | **no_progress 程序化阈值**：引擎统计感知指纹连续相同≥3 → 返回 `no_progress:true`（程序强制，LLM 无法绕过） | L2 |

## 4. 决策边界（各层不做的事）

| 层 | 不做 |
|----|------|
| L1 MCP | 不编排（只原子操作）；不感知窗口切换状态（那是 L2 的校验职责） |
| L2 引擎 | 不决定场景（那是 L4）；不直接与用户交互（经 L4 转达） |
| L3 子 agent | 不做决策（执行引擎给的序列）；不修改代码/文件（只运行引擎） |
| L4 主 agent | 不直接跑屏幕操作（触发串扰 bug）；不绕过引擎手搓 MCP 序列 |

## 5. 风险与后续

| 风险 | 处理 |
|------|------|
| L2 引擎在子 agent 进程内运行，异常难定位（子 agent 无屏幕操作时的调试盲区） | 引擎每步输出结构化日志（[想]/[做]/[确认]/[归还]）；子 agent 汇报原文 |
| 引擎依赖硬编码 hwnd（460498/133204） | 后续：引擎启动时用 window-facts 动态解析（标题匹配），不硬编码 |
| skill 文档与引擎机制可能漂移（skill 描述闭环 vs 引擎三原语） | skill 保持"决策层"（何时用/纪律），执行细节归引擎（L2），文档引用引擎 |
| 命令面板替代图标按钮是 VS Code 场景特例 | 通用原则：优先文本/命令通道，图标定位（YOLO/UIA）降级 |

## 6. 成功标准

1. 主会话零屏幕操作（全部经 L3 子 agent 执行）
2. L2 引擎三原语在子 agent 进程跑通；子 agent 思考循环（做→确认→想→汇报→等确认→执行）每轮确认后归还 kimi 且 window-facts 校验通过
3. 端到端：0154 mermaid 渲染验证闭环（含报错检测）由子 agent 完成，结果主 agent 转达
4. 新场景（打开文件/预览/滚动/感知）无需改引擎，只改场景步骤（skill 层指引）
