# dsh-anchored-standard 调研（deepseek-harness 社区 preset——两阶段锚定机制）

> 创建日期: 2026-08-15 16:40
> 场景: 大脑工具面极简重构（plan 66 已完成，兼容 dsh 极简模式）后，调研 dsh 社区的"两阶段锚定"变体——首请求极简工具面引导轨迹、首个工具调用后扩展完整工具。评估本项目"永远极简"方案是否有更优替代（锚定后扩展）。
> 来源: GitHub `xiaobright/dsh-anchored-standard`（MIT，社区项目非官方）+ `xiaobright/modeltest`（实测数据）。本地克隆仓库（git remote 如上），配套 dsh 源码 = deepseek-harness 仓库（本地克隆）。

## 核心发现（一句话）

**dsh-anchored-standard = 首请求用官方 Minimal preset 的真实工具 schema（bash + str_replace_editor 双工具，字节一致）并剥离自动注入上下文，引导模型进入 Minimal 轨迹；会话产出第一个持久信号（首个 tool/call 或 assistant/message）后暴露完整工具目录**——核心动机是 V4 Pro 对 API 可见工具目录强条件化（Minimal schema 锚定 5/5，Standard 系 schema 11/11 落回标准行为）。

## 为什么做这个（背景）

DeepSeek V4 Pro 的 Project2 评测：Standard preset 91/92 分，官方 Minimal preset 99/96 分。但永久留在 Minimal 会放弃 Standard 的更广工具集。**Anchored Standard 分离"初始轨迹选择"与"后续工具使用"**：首轮用 Minimal 的真实 schema 引导轨迹，之后恢复完整工具。

关键实验证据（issue #11，256000 maxTokens 下只改首请求工具目录）：

| 首请求工具 | n | 首行风格 | we | let me |
|---|---|---|---|---|
| bash(persistent) + str_replace_editor（官方 Minimal） | 5 | 5/5 "We need modify…" | 1.4 | **0.0** |
| pwsh + read | 8 | 8/8 "The user wants / Let me…" | ~0 | 2.0-2.6 |
| pwsh only | 3 | 3/3 "The user wants…" | 0.0 | 3.0 |
| bash(standard) + read | 5 | 5/5 "The user wants…" | 0.0 | 1.0 |

叠加证据：skill-catalog 注入 present → 锚定 0/9；absent → ~81%。

**结论**：模型对工具目录强条件化（schema 匹配 RL 训练分布 → 轨迹锚定）；首轮注入剥离同样关键。

## 两阶段机制（know-how）

### 阶段一（bootstrap）：首请求 = Minimal 真实 schema + 零自动注入

- 工具目录在 `system-prompt/assemble` 阶段裁剪到 `bootstrapTools`（默认 `['bash', 'str_replace_editor']`）——bash 配置与官方 minimal preset 的 persistent-shell 组**逐字节一致**，str_replace_editor 与 bootstrap-filesystem 组字节一致
- `agent/pre-step` 过滤器剥离 `skill-catalog`（available-skills 提醒）+ `agent-instructions`（AGENTS.md/CLAUDE.md 摘要）两类自动注入——true Minimal 从不挂载这两者
- **注册顺序技巧**：tool-bootstrap 行在 agent.cordis.yml 第一行 + `prepend: true`——逆注册序应用，先注册 = 最外层 = 最后应用 = 剥掉后面注入的消息
- Windows 例外：DSH PTY 后端 linux/darwin-only，Windows 用 custom-bash.mjs 注册同名 `bash`（`bash -c` 普通 subprocess）

### 阶段二（promote）：首个持久信号 → 恢复目录

- `promoteOn: either`（默认）= 首个 durable `tool/call` **或** 首个 `assistant/message` 谁先到谁触发——纯文本首回复也会在 request #2 晋升（不困死 bootstrap）；失败的 tool execution 也晋升
- 提升后恢复**minimal resident set 而非完整 dump**：bash + str_replace_editor + 3 个发现工具（dev_tool_search/skill_search/skill_load）+ 模型经 dev_tool_search 显式解锁的工具——read/write/edit/grep/todo 刻意不 resident（bash + str_replace_editor cover file work；全量 dump 会把轨迹拉回 standard-like）
- promote 从**持久会话事件**推导（冷扫描 + 增量观察），resume/reload 相位保持；compaction 压缩后回退 controlled 相位（"second first request"），直到新信号再晋升；子代理恒 promoted

### 零锚定 / whoami 变体

- **zero-anchored-standard**：首请求零工具 + 固定 anchor turn（"This round is a test. Tools are not open yet…"）——纯对比实验（零工具首轮是否值得额外一次模型调用）
- **whoami-standard**：anchor 换成自然自我介绍轮（默认"你是谁"）——真实消息明确延后一轮，每会话一次额外调用，可用性设计

```mermaid
sequenceDiagram
    participant U as 用户
    participant H as Harness(pre-step)
    participant B as tool-bootstrap 过滤器
    participant P as 持久会话事件
    participant M as 模型
    U->>H: 首条用户消息
    H->>B: 组装首请求
    B->>B: 剥离 skill-catalog/agent-instructions 注入
    B->>B: 目录裁剪 → bootstrapTools [bash, str_replace_editor]
    Note over M: 首请求 = Minimal schema + 零注入
    M-->>B: 首个持久信号（tool/call 或 assistant/message）
    B->>P: promotion 置位（durable events 推导）
    B->>B: 后续组装 → resident set（双工具+发现工具+已解锁）
    B-->>H: request#2+ 扩展目录，注入恢复
```

## 轨迹指纹分析方法论（modeltest docs/v4.1——we/let me 统计的精确口径）

> 数据/方法论来源：`xiaobright/modeltest` 仓库 `docs/v4.1/DEEPSEEK_V4_TRAJECTORY_ANALYSIS_20260814.md`（本地克隆）——README 中 we/let me 数字的真正出处。dsh-anchored-standard 仓库本身只有采集器（`verify/verify-runner.mjs` 输出首条 assistant 消息的 text/reasoning 原始块 + request/header 工具目录快照 + 注入来源核对），**无统计逻辑**——统计在配套 modeltest 仓库。

**统计口径（精确规则，本报告与指纹分析实现共用）**：

1. **解析对象**：只统计**完成态 assistant 消息**的 `reasoning` / `text` / `tool` parts——排除 DSH 流式 chunk（防重复计数）
2. **词频 = 大小写不敏感边界匹配**（`\bwe\b` 风格）：`we`、`let me`、`let's` 独立计数；`I` 含 `I'm`/`I'll` 等第一人称形式
3. **p50 字符**：reasoning 块中位字符数（块长分布的稳健中心——minimal 235 vs standard 437 vs formal worst 973）
4. **首行风格**：单独统计以 `Good.`/`Great.`/`Excellent.` 开头的块数（minimal 的 scaffold 话语策略——Web UI 只见 "Good." 但原始 JSONL 证明其只是完整 reasoning 块第一行，后有诊断/操作计划，非推理截断）
5. **阶段回复数**：可见 text 回复数（minimal 全程 1 次 vs standard 55 次——过程推进留在 reasoning 与工具调用，不刷可见回复）
6. **粒度**：按 assistant 消息块统计（每块出现次数），非全会话拼接后的全局词频

**minimal 轨迹指纹（稳定特征）**：

| 配置 | 分数 | reasoning 块 | p50 字符 | we | let me | let's | 阶段回复 |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Pro minimal 1 | 99 | 177 | 235 | 272 | **0** | 101 | 1 |
| Pro minimal 2 | 96 | 150 | 239 | 231 | **0** | 117 | 1 |
| Pro standard | 91 | 99 | 437 | 11 | **208** | 2 | 55 |
| Pro PTC | 92 | 94 | 550 | 16 | **194** | 0 | 33 |
| Pro anchored-standard r1 | 98 | 193 | 111 | 179 | **1** | 88 | 1 |
| Pro anchored-standard r2 | 99 | 162 | 144 | 165 | **0** | 98 | 1 |
| Flash minimal | 92 | 173 | 128 | 209 | **0** | 163 | 1 |

**指纹含义**（轨迹画像，非 token 效率评价——不同 harness 消息切分不完全一致）：
- **minimal/anchored 指纹** = let me≈0 + 高 we + 短 reasoning 块（p50 111-239）+ 全程仅 1 次可见回复 + `Good.`/`Great.` 首行
- **standard/PTC 指纹** = 高 let me（194-208）+ 低 we + 长 reasoning 块（p50 437-550）+ 多阶段回复（33-55）
- 关键对照：anchored-standard 与 minimal 同指纹（98/99 分）——两阶段锚定成功复制 minimal 轨迹，未因工具扩展落回 standard 行为

**与本项目 trace 分析的对应**：本项目大脑思考文本 `reasoning_content` 已落盘 `.mypi/traces/events/*.jsonl`（流式碎片需按轮拼接）——复刻此口径需：① 按轮/按消息块粒度拼接 reasoning；② 边界匹配词频（英文 we/let's/let me + 中文"让我/我们"）；③ p50 字符（块长中位数）；④ 阶段回复计数（text 完成态消息）；⑤ Good./Great./Excellent. 首行计数。落地见 plan 67（`built-in-cli/trace` review 思考指纹分析）。

## 深度逆向（2026-08-15 补充——机制设计意图 + 大脑工具面映射改造）

> 初次调研停留在"dsh 做了什么"描述层。深入源码（preset/tool-bootstrap.mjs + agent.cordis.yml）逆向**设计意图**——每个机制"为什么这样设计"，并映射大脑工具面的**具体改造方案**。

### 逆向一：bootstrap 不是"少工具"，是"训练面精确复刻"——**plan 66 已落地，非新发现**

**设计意图**（tool-bootstrap.mjs 头注 + issue #11）：首请求工具目录**必须与 RL 训练分布精确匹配**——不是"少几个工具就行"，而是 bash/str_replace_editor 的 **schema 逐字节一致**（配置与官方 minimal preset 的 persistent-shell/filesystem 组字节一致）。Standard 系 schema（pwsh/read）即使也"少工具"（pwsh only = 1 个）仍 11/11 落回标准行为。

**与本项目的关系**：**这就是 plan 66 的出发点**（spec `brain-tool-minimal.md:4`："deepseek-v4-flash 对 dsh harness 工具大量训练（过拟合）——模型最熟悉'bash + str_replace_editor 双工具极简面'。复用 dsh 极简模式理念重构大脑工具面，使工具输入输出向模型训练面收敛"）——plan 66 已把 cu_* 工具面形状收敛为 SWE-bench 风格（扁平 command + 纯文本输出）。**这里的新信息**：dsh 强调"训练面精确复刻"（schema 逐字节）——本项目 cu_* 没有官方训练版本，但验证了方向（第 3 轮实测观察/动作占比翻转）。真正的**增量**在逆向二~五。

### 逆向二+三（合并）：phase 门控大脑面——工具可见性 + 注入内容按 phase 同步切换

**设计意图（逆向二，post-promotion resident set）**：提升后**不 dump 完整 Standard 目录**（25 工具）——那会把轨迹拉回 standard-like（zero 变体实测 post-promotion regression 根因）。改为**常驻** = bootstrap 双工具 + 3 发现工具；**刻意不常驻** = read/write/edit/glob/grep/todo/ask（"bash + str_replace_editor cover file work"）——重型工具一个 dev_tool_search 调用解锁。

**设计意图（逆向三，suppressedContextSources）**：true Minimal 从不挂载 skill-catalog + agent-instructions 两类自动注入——**首轮注入内容与工具目录同等重要**（skill-catalog present → 锚定 0/9；absent → ~81%）。注入按 `message.source.kind` 过滤剥离。

**两者是同一机制的两面**：**"可见面"（工具目录 + 注入内容）按阶段门控**——dsh 用 promote 状态门控（未晋升 = bootstrap 对 + 零注入；晋升后 = resident set + 注入恢复）。**大脑映射（核心改造点，二和三一起做）**：

| phase | 工具可见性 | 注入内容 |
|-------|-----------|---------|
| 环境准备 | cu_act/cu_observe/cu_status + cu_memory recall（读） | 任务目标 + 搭屏步骤 + phase 门（轻负载） |
| 执行 | 同上（**cu_memory save_* 不可见**——执行阶段不诱惑大脑写记忆） | 完整闭环协议 + 纪律（输入法/焦点/收尾）按需后置 |
| 复盘 | **解锁 cu_memory save_***（写命令） | 复盘沉淀语义（save_pitfall/audit/workflow） |

**核心洞察**：不是"删工具/删指令"，是**可见性按 phase 门控**——工具和协议都在，只是当前阶段不可见/不注入。phase 门（plan 66 决策 3 已存在）天然是"可见面门控"的载体，零新增状态。

### 逆向四：promoteOn 的"不困死"设计 → 大脑防"搭屏死循环"

**设计意图**：`promoteOn: either` = 首个 tool/call **或** assistant/message 谁先到谁触发——**纯文本首回复也能晋升**（原 tool-call 模式会困死无工具调用的会话）。这是"防陷阱"设计：任何持久信号都能出 bootstrap。

**逆向结论**：**阶段门不能依赖单一信号**（会困死）。**大脑映射**：phase 门当前"环境准备→执行"靠三分屏 win API 验证（确定性好）；但"执行→复盘"靠大脑输出结论 JSON（e2e_result 检测）——若大脑不输出结论就永远困在执行阶段（第 3 轮实测：大脑找到了证据却不收尾）。**改造方向**：复盘阶段解锁除"结论 JSON"外，增加**降级信号**（如 stop_goal 收尾指令、或 stall 熔断）→ 也触发复盘工具解锁——防"困死执行阶段"。

### 逆向五：compaction epoch → 大脑上下文压缩后的工具面重置

**设计意图**：压缩重写整个模型可见面 = "second first request"——compaction/end 后**回退受控相位**（bootstrap 对 + compactionTools），直到边界后出现**新**晋升信号。旧信号不复活（epoch-aware）。

**逆向结论**：**上下文压缩后工具面应重置为"受控小集"**（防压缩后轨迹漂移）。**大脑映射**：大脑会话上下文压缩（compaction）后，brain-link 工具面应回到"核心子集"（如 cu_act/cu_observe/cu_status 三件套，save_* 重新锁）——直到压缩后有新信号再解锁。当前无此机制（4 工具恒常驻）。

### 逆向小结：大脑工具面改造路线图（按价值排序——逆向一是 plan 66 已落地，以下是真正的增量）

1. **🔴 phase 门控大脑面（逆向二+三合并）**：工具可见性 + 注入内容按 phase 同步切换——执行阶段 cu_memory save_* 不可见（只 recall 读）+ GOAL 注入按 phase 分段（环境准备轻负载/执行完整协议/复盘 save_* 语义）。**一个机制两面，一起做**
2. **🟡 复盘解锁降级信号**（逆向四）：除结论 JSON 外，stop_goal/熔断也触发 save_* 解锁——防"困死执行"
3. **🟡 compaction 后工具面重置**（逆向五）：大脑压缩后回退核心子集，防轨迹漂移
4. **🟢 A/B 实测**：以上改造后，用 weRatio/p50/观察动作比测轨迹是否向 minimal 收敛（第 3 轮基线：weRatio 0.3%、观察 414>动作 294——机制目标已达成，轨迹风格未翻转，下一步测改造 1 是否翻转）

## 与本项目（大脑工具面）的相关性

### 现状对照

| 维度 | dsh-anchored-standard | 本项目大脑工具面 |
|---|---|---|
| 工具面 | bootstrap 双工具 → promoted resident set | **4 工具全生命周期固定**（cu_act/cu_observe/cu_status + cu_memory，plan 66） |
| 首轮注入 | 首请求零自动注入（AGENTS.md 摘要/技能提醒被剥） | 首轮注入 goal 指令（工具面已全量可见） |
| 阶段状态 | 持久会话事件推导（durable + epoch） | phase（环境准备/执行/复盘）由 brain-session.json 确定性工程维护 |
| 前提 | V4 Pro conditions strongly on tool catalog | 本项目 spec 已采纳"flash 对 dsh 双工具过拟合"（同源第一性前提） |

### 三条可借鉴结论（分析，非事实）

1. **本项目与 dsh 在"工具面是否允许演进"上分叉**：本项目"收敛后永远极简"（plan 66 一次性替换 7→3 固定）；dsh"极简锚定后扩展"。两者前提同源（工具面 = 训练面），但 dsh 多了一层"何时全量"的确定性阶段门（promoteOn + 持久事件推导）。

2. **"环境准备只暴露观察类、执行阶段扩展动作类"的朴素映射不成立**（两条硬约束）：
   - 大脑首轮任务 = 搭屏（三分屏），搭屏本身就要 `cu_act layout/click/act`——只给观察类大脑无法搭屏
   - 大脑闭环 start 阶段就要 `cu_memory recall` 读坑记录——记忆工具不能延后解锁
   
   **真正可借鉴的是"分离首轮引导与全周期能力"的思想**：注入模板按 phase 分段注入（搭屏段只给 cu_act/cu_observe 语义，复盘段才给 cu_memory save_* 语义）等效 dsh 的"首轮轻负载"——与 plan 66 决策 3 的 phase 惰性验证同思路（phase 已由确定性工程维护），只是注入粒度不同。

3. **本项目"首请求轨迹选择"风险已被模板硬编码压制**：首轮动作序列被归一化坐标模板写死（"坐标参数不临场判断"），注入模板反复强调纪律（先 cu_status 查 phase → 搭屏 → 才进任务闭环）——大脑首轮轨迹自由度远低于 dsh 场景。本项目真正的"首轮轨迹"风险是"搭屏 vs 直接干活"决策，已由确定性 phase 门解决（状态门而非工具面门）。

### 后续可选方向（待用户拍板）

- **A/B 实测**：flash 对 cu_* 面是否也有"schema 身份敏感性"（同"扁平 JSON 更熟"假设，brain-tool-minimal.md:92 已标记待实测）——4 工具全量 vs 首轮 2-3 工具比首轮轨迹/耗时
- **注入模板 phase 分段**（可映射点 B）：搭屏段只给 cu_act/cu_observe 语义、复盘段才给 cu_memory save_* ——不裁剪工具面，减首轮心智负担
- 当前方案（永远极简 4 工具）保留为保底——两阶段是可选路径，非替代

## 结论

dsh-anchored-standard 是"工具面 = 训练面"假设的**直接实验证据**（schema 身份 + 注入剥离双变量决定首轮轨迹），为大脑工具面提供了"极简锚定后扩展"的可选路径。本项目当前"永远极简 4 工具 + phase 确定性门"已覆盖其主要收益（首轮轻负载 + 防轨迹漂移），两阶段思想的价值在于**未来若实测 flash 对 cu_* 面敏感，可加"完成信号后解锁"阶段门**——但需 A/B 数据支撑，不预先引入复杂度。

## 证据索引

| 证据点 | 位置 |
|--------|------|
| 项目定位/动机（V4 Pro 对工具目录强条件化） | README.md:14-19 |
| 5 步 Why 逻辑（schema/注入剥离/promote/持久推导） | README.md:21-43 |
| bootstrap 行配置（三配置项） | preset/agent.cordis.yml:60-68 |
| 行序第一 + 逆注册序剥注入机制 | agent.cordis.yml:23-28 + tool-bootstrap.mjs:95-106,317,337 |
| PROMOTE_EVENTS / either 语义 | tool-bootstrap.mjs:9-15,109-113 |
| resident set（提升后不 dump 全目录） | tool-bootstrap.mjs:55-65,264-271 + agent.cordis.yml:50-54 |
| epoch 感知 promotion（持久推导/resume/compaction） | compaction-epoch.mjs:21-74 |
| 零锚定（零工具 + anchor turn） | zero-anchored-standard/zero-tool-bootstrap.mjs:151-153 + anchor-turn.mjs |
| whoami（next-turn 队列 + 自我介绍轮） | whoami-standard/whoami-turn.mjs |
| 实测数据 5/5 vs 11/11、0/9 vs ~81% | GitHub issue #11/#6 + README.md:66-71 |
| **轨迹指纹口径（词频/首行/p50/阶段回复/粒度）** | **modeltest `docs/v4.1/DEEPSEEK_V4_TRAJECTORY_ANALYSIS_20260814.md`（完成态消息 + 边界匹配 + p50 中位 + Good. 首行 + 阶段回复计数）** |
| **minimal/standard/anchored 指纹对照表** | 同上（Pro minimal we=272/let me=0 vs standard we=11/let me=208 vs anchored we=179/165/let me=1/0） |
| 采集器（verify-runner：首条 assistant 原始块输出，无统计） | verify/verify-runner.mjs:131-140 |
| 本项目工具面固定 3+1 | src/openhands-tools/brain-link.ts + brain-save-mcp.ts（plan 66） |
| 本项目"工具面 = 训练面"前提 | project_develop_docs/specs/modules/brain-tool-minimal.md:4,12-25 |
| **resident set（提升后不 dump 全目录——刻意不常驻 read/write/edit 等重型工具）** | **tool-bootstrap.mjs 头注（post-promotion resident set）+ :264-271（keep 集）** |
| **dev_tool_search 显式解锁（unlockedFor 从 durable tool/call 推导）** | **tool-bootstrap.mjs:230-257（unlockedFor）** |
| **compactionTools（压缩后回退受控相位 + 核心工作集）** | **tool-bootstrap.mjs:214-224 + agent.cordis.yml:60-68（compactionTools 配置）** |
| **pre-step 注入剥离（suppressedContextSources + prepend 最外层）** | **tool-bootstrap.mjs:317-337（agent/pre-step 过滤器）** |
| **promoteOn either 防困死（纯文本首回复也晋升）** | **tool-bootstrap.mjs:9-15 + :109-113（PROMOTE_EVENTS）** |
