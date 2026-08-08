---
name: skill-solidify
description: skill 固化（skill → code）——把 skill 文档中可代码化的约束转换为 check 规则 / CLI 子命令（程序强制），skill 只留不可代码化的语义判断。当评估 skill 约束可代码化程度、固化 skill 内容为 check/CLI、给 skill 减负（可自动化部分下沉为代码）时使用。对应人脑：熟能生巧 → 思维定势 → 路径依赖 → 把简单任务固化为固定模式，节省大脑能耗。
type: prompt
whenToUse: 评估某个 skill 的约束哪些能固化为代码（check/CLI）、把 skill 内容"vibe → code"、减少 LLM 自觉执行的负担（固化后可自动化的部分不再靠 LLM 记得）时。
---

用户要求把 skill 中的约束固化为代码（vibe coding → 程序强制）。

---

# skill 固化（skill → code）

> 创建日期: 2026-08-05 22:10
> 场景: computer-use 闭环机制反复暴露"LLM 软指令不可靠"（workflow 写"Ctrl+P 优先"小脑不走、prompt 写"必须落盘"子 agent 不执行）——根因是约束靠 LLM 自觉执行。本 skill 定义"固化"机制：把 skill 中可代码化的约束转换为 check/CLI（程序强制），LLM 不再需要"记得"，节省推理能耗。

## 心智模型（为什么固化）

**人脑**：熟能生巧 → 大脑把反复验证有效的简单任务固化为思维定势/路径依赖 → 执行时走固定模式（反射弧），不重新推理 → 节省大脑能耗。

**AI**：skill 文档（vibe，靠 LLM 自觉执行）→ 固化 → check/CLI 代码（程序强制，失败即阻断）→ LLM 不参与约束执行 → 节省推理能耗 + 消除"自觉失效"。

**复利**：每固化一条约束，该约束永久生效（不依赖任何 LLM 记得），且成为可移植资产（check 可在任意项目用）。

## 约束分类（固化判定）

### ✅ 可代码化（该固化）

| 类别 | 判定 | 示例 |
|------|------|------|
| 确定性校验 | 格式/结构/命名/契约可机检 | workflow 结构章节、工具白名单、阶段汇报 JSON 形态、文档头部日期格式 |
| 程序可算信号 | 工具/服务能算出的信号，驱动层可强制 | `content_changed`（工具服务算）→ 触底判据程序化；`no_progress` → 驱动层强制 STUCK |
| 固定动作序列 | 每次必做且不依赖语义判断 | "启动 run 后建 cron" → 驱动脚本自动做；"spawn 后 60s 心跳检查" → 脚本自动查 |
| 可机检验收 | 能用 check/测试断言验收 | "结论必须含 errHits 字段" → e2e 验收逻辑断言 |

### ❌ 不可代码化（留在 skill）

- 语义判断：如"感知到的是渲染内容还是源码"（OCR 概率性，需 LLM 结合上下文）
- 策略选择：如"滚动扫不到报错时向上回溯还是换聚焦点"（需推理）
- 需要 LLM 上下文推理的决策（如 blocked 缺口分析、workflow 修订方向）

> **判定原则**：能写出确定性断言/状态机/正则的 → 可代码化；需要理解语义、概率判断、多因素权衡的 → 留 skill。

## 固化流程（对目标 skill 执行）

1. **审计**：读目标 SKILL.md，逐条列约束，标注【可代码化】/【不可代码化】+ 理由
2. **实现**：可代码化的 → 写 check 规则（引擎 `built-in-cli/check/`；规则进项目规范声明 `project_develop_docs/specs/project/check.config.json`）或 CLI 子命令（`built-in-cli/`，CLI Harness 标准）
3. **减负**：目标 SKILL.md 中对应文本**改为指引**（"由 check 强制：`node ...check-workflow`"），删掉可自动化细节——skill 只留不可代码化部分 + 指引
4. **验证**：① check 全绿（新增规则生效）② skill 自包含（读者按指引能跑）③ 闭环验证（真实场景确认固化生效，如 e2e 跑一遍确认触底判据被程序强制而非靠小脑自觉）
5. **记录**：坑记录（固化过程中的发现，如"X 看似可代码化但 Y 场景失效"）+ 审计

## computer-use skill 固化现状（2026-08-05 示例）

### 已代码化（vibe → code 完成）

| 约束 | 代码位置 | 说明 |
|------|---------|------|
| workflow 结构章节 / 工具白名单 | `built-in-cli/computer-use` check-workflow（历史参考，参考源 = MYPI_REF） | 结构合规 + 工具名校验，LLM 写错即拦截 |
| 阶段汇报/结论 JSON 验收 | e2e 驱动脚本（`.mypi/temp/e2e-brain-driver.mts`） | observation 事件监听，验收自动化（坑 44） |
| 心跳验证（spawn 后 60s 查落盘） | SKILL 已定义，待驱动脚本固化 | 坑 47，主 agent 兜底已实证 |

### 可固化候选（下一步）

- **阶段 D 触底判据**：工具服务已算 `content_changed`——驱动层强制"连续 2 次 false 才停滚动"，不靠小脑自觉（第五轮实证：小脑自己定 3 屏，v3 触底判据未执行）
- **阶段 B 强制 Ctrl+P**：驱动层校验执行顺序（先 hotkey ctrl,p 再 type）或在工具服务加"阶段门"
- **大脑驱动 cron 自动建**：启动 run 的 CLI/脚本自动建 cron，不靠大脑记得

### 不可代码化（留 skill）

- 感知判断（渲染内容 vs 源码）
- 滚动回溯策略（何时 up 何时聚焦）
- blocked 缺口分析 + workflow 修订方向（LLM 语义推理）

## 与既有机制的关系

| 机制 | 定位 | 本 skill 的视角 |
|------|------|----------------|
| skill | 告诉 AI 怎么做（知道，靠自觉） | **固化的对象**（可代码化部分下沉） |
| hook | observe-only 事件订阅（观察） | 不固化（观察不拦截） |
| CLI/check | 程序强制（执行，失败阻断） | **固化的目标**（vibe → code 的产物） |
