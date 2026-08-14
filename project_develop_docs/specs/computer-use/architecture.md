# Spec: computer-use 模块架构

> 创建日期: 2026-08-04 04:13
> 场景: 2026-08-04 架构讨论定稿（全面接入 OpenHands agent-server + 兼容 kimi 生态）——从原 workflow 编写规格的 §0 拆出为独立架构规格（原文件已并入同目录 `workflow.md`）；workflow 编写规范见同目录 `workflow.md`（引用本规格）

## 0. 核心架构决策

> 本模块的架构路线由以下决策锚定，**后续任何改动不得与这些决策冲突**（改动需先经讨论推翻决策本身）。完整决策记录见 `.mypi/temp/decision-2026-08-04-computer-use-harness-route.md`。

| # | 决策 | 内容 | 理由（用户） | 落点 |
|---|------|------|-------------|------|
| D1 | **消费agent-server状态 + 自研控制面语义**（2026-08-04 修订：不照搬） | computer-use agent-server采用 OpenHands 机制（ACP client + 状态机参考，agent-server = OpenHands，openhands-client 消费层封装其接口）；**OpenHands 8 态 = agent-server的观测信号**（对接时按agent-server 实际行为消费，不承诺契约）；**mypi 控制面语义自研**（§3.6，按需求定义，不照抄 8 态——OpenHands 官方无状态语义文档，仅一行枚举注释 + `is_terminal()`，不能照搬） | 对被管 agent 更强的控制力与可观测性；接agent-server零映射/少映射，agent-server 能看到被管会话完整生命周期；**不把官方不重视的定义当契约**（语义漂移风险实证：v1 STUCK 硬停 → v2 暂停+重提示） | §3 agent-server状态取证（§3.1/§3.2）+ mypi 控制面语义（§3.6） |
| D2 | **兼容 kimi 生态** | 先对表 kimi code 做好 computer-use 工具生态兼容（hook 事件集 16 种、agents/mcpServers/skills/hooks 四件套） | **完整目的（用户，2026-08-04 补全登记）**：① **mypi 是 Agent 本身（自研 agent），不是框架**——终态完全自洽（不依赖 kimi -p 作为运行时，见 D3）；② **工具生态兼容 = 双端复用**——screen_* 工具按 kimi 生态标准定义，同一套定义阶段 1 由 kimi（kimi acp 小脑）直接消费、阶段 2 mypi hook 可阻断化后 harness 内迁 mypi 复用，**不重写**；③ 阶段 1 快速验证 harness 语义是**手段**（在外壳验证、再内迁），不是目的；④ 对齐生态 = 对齐**行业事实标准**（hook 事件集 16 种 OpenHands 也完整实现），未来接其他生态零映射 | 本规格 + specs/modules/hooks.md §待办 |
| D3 | **两阶段 harness 路线** | 阶段 1 = **openhands-client 消费层（src/openhands-client/：OpenHands 接口代码 + ACP 事件解析层代码 + 业务逻辑）+ OpenHands agent-server**（agent-server = OpenHands 管理被管会话，经 ACP 控制小脑 = kimi agent runtime；engine 仅作 screen_* 工具业务参考，不做集成）；阶段 2 = mypi hook 可阻断化（harness 内迁 mypi 完全自洽，终态） | 先在外agent-server验证 harness 语义、再内迁；终态完全自洽（mypi 是 Agent 本身，不依赖 kimi 运行时）；兼容 kimi 生态 = 工具生态双端复用（D2）。2026-08-04 修正：**agent-server = OpenHands**（修正旧表述："agent-server = mypi 自研 runtime"）；原"kimi 插件 harness"路线被 ACP 路线替代（ACP 在agent-server的每个维度强于插件 hooks：审批/流式工具事件/cancel/resume 协议级） | specs/modules/hooks.md §待办 + terminology.md hook 语义组 |
| D4 | **hook 可阻断化（待办，远期）** | mypi hook 升级为可阻断（PreToolUse/Stop 等，`allow/block` 契约） | 兼容生态：双端兼容 hook 两端语义一致；harness 可在 mypi 内复用 | specs/modules/hooks.md §待办 |
| D5 | **卡住 = 自动化打断决策** | STUCK 保留，语义 = 大脑接管点（主 agent 经状态/事件自动感知"该打断了"） | 替代人工轮询"问状态 + 判断是否打断"（之前端到端测试每次手动打断） | §3 STUCK 语义 |
| D6 | **策略迭代闭环（大脑自主优化 workflow，2026-08-05）** | 大脑自主跑"e2e → trace 分析 → 修订 workflow → 再跑"循环，**只有优化不动才升级用户**（C1 收益递减 / C2 卡点不可突破 / C3 回归 / C4 预算上限 3 轮）；大脑感知 = 混合触发（事件驱动主通道 + cron 30s 看门狗兜底，事件唤醒后 cron 重置）；**版本管理**：e2e 完成后立即复盘，workflow 头部维护版本块（变更历史 + trace 数据依据），跑前向用户确认"跑的是 vN" | 系统性问题系统性解（用户 2026-08-05）：点状修 workflow 是开环，闭环反馈才是 loop engineering；小脑层升级（执行卡住）与策略层升级（优化卡住）同构；复盘无版本 = 无记忆闭环（用户 2026-08-05：提醒用户优化了什么、下次跑前确认版本） | designs/computer-use/openhands-shell.md §8.6 + §8.7 |

| D7 | **L1 手眼替换：nuphus → screen-mcp**（2026-08-05 拍板） | 消费层（`src/openhands-client/tools/`）从 nuphus（Rust MCP）切到自研 screen-mcp（TS，v6 双通道 + 自动放大 + low_conf）：**薄 bridge 替换**（`NuphusBridge` → `ScreenMcpBridge`，内部维护 `desktop_*` → `screen_*` 工具名/参数/返回值映射，消费层 dispatch/layout 编排**零改动**）；screen-mcp 补 3 个工具（`screen_windows_list`/`screen_screen_size`/`screen_window_move`，对齐 nuphus `desktop_*` 语义）；`digestPerceive` 从"截图落盘→perceive→双通道→digest"分步 API 改为一**体化** `screen_perceive`/`screen_perceive_region`（screen-mcp 已内置双通道+digest，消除重复截图/双通道/digest） | 用户拍板："1 C（薄 bridge）2 补（windows_list）3 尽可能不修改架构 替换nuphus"（2026-08-05）。收益：弃 nuphus 依赖（少一个 MCP 进程 + 平台包）；感知走 screen-mcp 全部准确率工作（v6 双通道/择优/放大/low_conf）；消费层编排（cmdAct 点击 fallback/滚动等待）保留 | 本规格 + screen-mcp.md S11 |
| D8 | **大脑走 ACP 解耦（2026-08-06 拍板：从 kimi 子 agent → agent-server 内被管会话）** | 大脑从"主 agent spawn 的 kimi 子 agent（进程内，不可观测）"改为**agent-server 内第二个被管 ACP 会话**（kimi acp 独立进程，与 mcpServers 小脑并列）：① **统一调度**——agent-server（agent-server）统一管理大脑+小脑两个被管会话（生命周期/状态机/事件流/审批）；② **统一可观测**——大脑思维链/消息/工具调用经agent-server WS 事件流流出（`agent_thought_chunk`/`agent_message_chunk`），brain-closure 日志机制退役；③ **两级交互都走消费层**——主 agent 经消费层（openhands-client）与大脑交互（spawn/观察/介入），大脑经消费层（MCP 工具面形态）与小脑交互（run/abort/指令）；④ **消费层 → brain-control MCP 工具面**：消费层 9 命令（run/resume/pause/interrupt/abort/confirm/finish/cleanup/status）+ 事件长轮询包装成 MCP 工具（`brain_run`/`brain_get_events`…），挂大脑会话 `agent_settings.mcp_config`（已验证与 screen-tools 同构：`_mcp_config_to_acp_servers` McpServerStdio 无条件转发，conversation_service resolve_agent_profile → acp_agent new_session）；⑤ **事件观察 = MCP 长轮询**（`brain_get_events?after=cursor` 阻塞 30s，有事件即返/超时兜底——serve.ts `/api/events` 已有同逻辑，watchdog 判停滞保留，信号进事件流；**2026-08-06 A1 修订：watchdog 独立进程已删**，判停滞 = 主 agent cron + `check-stall` CLI——"只有调用方知道具体业务才能设定时机制"用户拍板，见 designs/module-lifecycle.md §2.3）；⑥ **消费层同构 + 业务工具面分语义（2026-08-06 细化）**——主 agent 与大脑两级交互**底层共享同一个消费层原语**（9 命令 + 事件长轮询，对agent-server的会话控制，不做业务判断），但**业务层暴露的工具面不同**：主 agent 侧工具面向"管理大脑"（spawn 大脑/注入任务/观察思考/介入，载荷 = instruction），大脑侧工具面向"驱动小脑"（run 注入 workflow/观察执行/abort+新 run，载荷 = workflow）——工具按 `target` 会话分区（brain vs cerebellum），消费层原语不感知业务语义，语义全在工具面 | **解耦 kimi code（用户 2026-08-06 拍板）**："和 kimi code 解耦 之前只是为了 mvp 架构验证 现在是时候解耦了 通过 agent-server 统一调度"——大脑不再依赖 kimi 子 agent spawn 机制；**统一可观测**：ACP 通道天然带思维链（kimi `thinking.delta → agent_thought_chunk`，acp-adapter events-map.ts:349），agent-server bridge 已接收 AgentThoughtChunk（acp_agent.py 累积）——缺agent-server 侧 reasoning 透传（小改）；**对齐 OpenHands 生态优势**（research/2026-08-06-0445）：agent-server = 统一 agent 抽象层，消费层 = 行业 consumer/client | designs/computer-use/openhands-shell.md + brain-dashboard.md（观测面板统一消费agent-server API） |
| D9 | **主 agent 监督入口统一 e2e，brain_* 退役（2026-08-07）** | D8 ⑥ 的"主 agent 侧工具面（brain_* 管理大脑）"退役——主 agent 监督大脑统一经 e2e-mcp（`e2e_spawn`/`e2e_observe`/`e2e_intervene`/`e2e_result`，`.kimi-code/mcp.json` 只注册 e2e），**不再挂 brain-control**（看不到 cu_*/screen_*，约束工具面）；`brain_spawn`/`brain_observe`/`brain_intervene`/`brain_get_events` 4 工具已删（与 e2e-mcp 职责重复 + 大脑不该有"再 spawn 大脑"权限）；**brain-control 保留大脑专属工具面**（cu_* 控制小脑 + cu_review 复盘）；**监督起点改官方 goal 接口**：e2e_spawn 内部 = `client.goalStart({objective})`（官方 POST /conversations/{id}/goal 后台自治循环，start/stop/resume 官方管理），不再自造 run+instruction 注入的 goal 模拟；结论读取改官方 `GET /conversations/{id}/agent_final_response`（结构化，不靠解析 observation 文本） | 2026-08-07 调研 openhands-sdk 发现官方已提供完整会话控制面 API（conversation_router 全部端点：goal start/stop/resume + final_response + search 列表），自研 e2e-mcp 在重复官方已实现的控制面——**确定性控制面（官方 REST）不重复造轮子，Agent 只做事件流判断**（用户 2026-08-07 拍板方案 B）；消费层补 goal/list/result 三个命令（官方端点薄封装） | designs/computer-use/openhands-shell.md §4 + designs/computer-use/e2e-supervision.md + control-panel.html（统一控制面前端） |

**决策之间关系**：D1（消费agent-server状态 + 自研控制面语义）+ D2（兼容生态）是**纲**——决定agent-server状态消费方式（观测信号，不照搬）与术语/事件对齐；D3/D4 是**路径**——阶段 1 openhands-client 消费层（src/openhands-client/）+ OpenHands agent-server经 ACP 控制小脑（kimi agent runtime，借 kimi 生态验证 harness 语义）、阶段 2 mypi hook 可阻断化（终态自洽）；D5 是控制面语义的 computer-use 化；D6 是**控制论的闭环化**——执行层（小脑循环）+ 策略层（大脑循环）两层闭环同构，优化 workflow 从开环手工变为闭环自主；D7 是**L1 引擎替换**——nuphus（MVP 时代手眼）换自研 screen-mcp（准确率/性能双优化后），消费层编排不动（薄 bridge）；**D8 是大脑解耦**——大脑从 kimi 子 agent 改为agent-server 内被管会话，消费层成为两级交互（主 agent↔大脑、大脑↔小脑）的公共通道（主 agent 进程内直接调用，大脑经 brain-control MCP 工具面），对齐 OpenHands 生态"统一 agent 抽象层 + consumer/client"定位（research/2026-08-06-0445）。

## 1. 层模型

### 1.1 四层架构（反射弧身份迁移）

| 层 | 组件 | 职责 | 约束 |
|----|------|------|------|
| L1 手眼 | **screen-mcp**（自研 TS，2026-08-05 D7 替换 nuphus） | 原子屏幕操作（perceive/click/input/window_activate/windows_list）+ v6 双通道 OCR + 自动放大 + low_conf | 只执行不决策；消费层经 ScreenMcpBridge 调用（`desktop_*` 名兼容） |
| L2 agent-server | **OpenHands**（software-agent-sdk）+ openhands-client 消费层（src/openhands-client/） | **agent-server = 被管会话管理**：会话生命周期 + 8 状态机 + 工具审批 + 事件流（OpenHands 原生提供）；openhands-client 消费层封装 OpenHands 接口 + ACP 事件解析层 + 业务逻辑；确定性信号判断（`no_progress`/`content_changed`/`errHits`，取自 engine 业务参考） | 给可决策信号，不做语义判断 |
| L3 小脑 | **kimi agent runtime**（kimi acp = ACP server 形态，被管 agent） | **语义判断 + 执行上下文记忆**（长时间低功耗自动执行，IO 强约束固定） | 只做语义状态判断，不做目标级推理 |
| L4 大脑 | 主 agent + 用户 | 写 workflow、启动 run/resume、观察输出、转达确认、收尾汇报 | **前台控制面**（升级才介入）；零 screen_* 调用 |

> **engine 定位（2026-08-04 修正）**：`built-in-cli/computer-use/src/engine.ts` 是 MVP 验证产物，其agent-server逻辑（run/resume 驱动、MCP server 生命周期）被 **OpenHands agent-server + openhands-client 消费层**全面替代；**仅提取其业务封装作参考**——screen_* 工具定义、确定性信号（digestPerceive）、节流、window-facts、布局原语（提取清单见 `designs/computer-use/openhands-shell.md` §10）。

**为什么 L3 叫小脑（不叫反射弧）**：认知科学里反射弧（reflex arc）是**绕过意识中枢的固定刺激-反应绑定**（膝跳反射，一次性的）——引擎的确定性机制才是严格意义的反射；L3 的「感知→判断→动作」经过 LLM 语义理解，不属于反射。且反射弧是一次性通路，L3 是**长时间低功耗自动执行**——对应小脑的「习得运动程序持续执行」（骑自行车学会后不用想）。

### 1.2 判断拆两级

「判断当前是什么状态」拆为两级：

| 级别 | 内容 | 归属 | 性质 |
|------|------|------|------|
| **确定性信号判断** | `content_changed`（动作是否生效）、`no_progress`（是否停滞）、`errHits`（是否报错） | **引擎**（真反射） | 程序化、零功耗、固定绑定 |
| **语义状态判断** | 「当前 UI 是什么、滚动到哪、这个报错意味着什么」 | **小脑**（知觉-行动循环） | 需理解 OCR 内容，LLM 语义推断 |

### 1.3 小脑的成立前提 = workflow 约束强度

「低功耗小脑」不是口号：workflow 必须把决策空间压到极小——输入 = 固定信号集（content_changed/no_progress/errHits），输出 = 白名单工具，判断岔路被 workflow 规定死。约束越强越像小脑；约束一松就退回高功耗意识加工。workflow 编写规范（`workflow.md`）与程序化校验（check-workflow）的目标就是保证约束强度（决策空间小、分支可控）。

## 2. 升级机制（前台控制面）

大脑（主 agent + 人）平时**后台不参与**，只有被升级才出现在前台（控制面）。升级判定三层，**优先级从高到低**：

1. **程序化兜底（引擎，最高）**：`no_progress` / 超时 / 连续 `errHits` → 强制升级，LLM 无法绕过（对齐现有 no_progress 直接阶段 E）
2. **声明式升级（workflow 显式动作）**：workflow 里显式声明升级条件（「遇到 X 状态 → 升级」），升级 = 状态机里的显式终态动作（与 task_done 平级，不由 LLM 自由发挥）
3. **小脑主动求助（最后手段）**：LLM 自觉搞不定 → 升级，但必须留下「为什么求助」的结构化理由给大脑

> 升级通道的落地形态（非阻塞事件 vs 阻塞确认）见 §5 待办/开放问题。

## 3. agent-server状态机（OpenHands 8 态 = 观测信号；mypi 控制面语义自研）

### 3.0 定位：openhands-client 消费层状态机是干什么的（先读这个，trivial）

> 本节用大白话解释"为什么 openhands-client 要维护自己的状态机"——新手先读本节，再看 §3.1-§3.6 细节。

**一句话**：openhands-client 的状态机 = 消费层自己的**任务状态表**——记着小脑会话现在处于哪一步，是大脑决策的**信号源** + 命令执行的**合法性闸门**。

**三个作用**：

| 作用 | 大白话 | 对应章节 |
|------|--------|---------|
| ① **记忆** | 消费层必须知道小脑在哪：RUNNING 就别重复 run、STUCK 该介入、FINISHED 可拿结论。没有这张表，大脑说"run"时消费层不知道小脑是不是已经在跑，会乱套 | §3.6 状态图 |
| ② **闸门** | 命令不是随时能发：`confirm` 只在 WAITING 有效、`resume` 只在 PAUSED/STUCK/WAITING/ERROR 有效、`run` 只在 IDLE 有效——规则拦死非法操作，**不靠 LLM 判断"现在能不能 resume"**（确定性工程，见 §1.2） | §5 命令表 |
| ③ **信号** | 小脑状态转换时自动发 `engine.state` 事件通知大脑"该介入了"——这就是 spec D5 的"自动化打断决策"：替代人工轮询"问一句状态再判断要不要打断" | §3.5 STUCK |

**为什么不用agent-server（agent-server）的 8 态直接用**（三理由）：

1. **agent-server语义模糊**：OpenHands 官方对 8 态只有一行枚举注释，没有严格语义文档（§3.1 事实登记）——直接当契约用会踩坑（语义漂移实证：v1 STUCK 硬停 → v2 暂停+重提示）
2. **缺 mypi 需要的语义**：`STUCK→FINISHED`、`WAITING→FINISHED`（大脑决策中止收尾）这些边agent-server根本没有——是 mypi 控制面自研的（§3.6 拍板）
3. **位置不同**：agent-server的状态是"agent-server看小脑的角度"（观测信号）；消费层的状态是"大脑决策需要的角度"——消费层把agent-server观测信号**翻译**成大脑能直接决策的语义

**调度链（谁指挥谁，决策不出错靠这张表）**：

```mermaid
flowchart LR
    subgraph BX[大脑 决策者]
        B["老板：决策（续跑/中止/放弃）"]
    end
    subgraph OH[openhands-client 消费层]
        SM["状态机 任务状态表<br/>（记忆+闸门+信号）"]
        CM["11 命令（run/resume/confirm…）"]
    end
    subgraph SH[agent-server agent-server]
        S["被管会话（小脑）"]
    end
    B -->|"① 状态信号：知道该介入了"| SM
    B -->|"② 命令"| CM
    CM -->|"③ REST/WS"| S
    SM -->|"观测信号"| S
```

**类比**：状态机像老板（大脑）办公桌上的**任务看板**——看板更新"小脑卡住了" → 老板决定"续跑/中止" → 写下指令 → 消费层检查指令合法（状态对不对）→ 转给agent-server执行。**决策永远在老板（大脑）手里**；状态机是"让决策不出错的那套机制"（告诉你该不该介入、允许你做什么、记录进行到哪）。

**主体区分（2026-08-06 明确）**：管理被管会话的是**agent-server（agent-server，统一 agent 抽象层）**——它同时持有大脑+小脑两个被管会话；openhands-client 是 **mypi 侧消费层**（消费agent-server接口，封装 11 命令），**不是agent-server**。本节状态机是 openhands-client 消费层的（自研控制面语义），不是agent-server的（agent-server 8 态见 §3.1-§3.4）。

引擎 run/resume 的**agent-server状态观测**参考 OpenHands 的 `ConversationExecutionStatus`（OpenHands/software-agent-sdk，`openhands/sdk/conversation/state.py`）。**OpenHands 8 态 = agent-server的观测信号**（对接时按agent-server 实际行为消费，不承诺契约）；**mypi 控制面语义自研**（§3.6，按需求定义，不照抄 8 态）——OpenHands 官方无状态语义文档（§3.1 事实登记），不能照搬（D1 修订 2026-08-04）。

### 3.1 OpenHands 状态严格语义定义（agent-server行为取证，逐一以源码行为为准）

> **定位（2026-08-04）**：本节是**agent-server行为取证参考**——对接 openhands-client 时需要知道agent-server会怎么走（状态怎么变、恢复语义是什么），不是 mypi 控制面状态的严格定义。**mypi 控制面语义见 §3.6（自研，不照搬本节 8 态）**。
>
> **定义原则**：以下"严格定义/进入/退出/行为语义"全部来自源码行为证据（带行号），**不依赖注释文字**。源码注释仅作一行取证引用（读者被注释绕晕时，以行为证据为准）。
>
> **事实登记（2026-08-04 调研）**：OpenHands 官方**没有**状态语义文档——API 参考（docs.openhands.dev/sdk/api-reference/openhands.sdk.conversation/）只有枚举值列表 + `is_terminal()` docstring，源码只有一行注释。因此本定义**由源码行为推导**（非官方文档），每条带行号取证。**ACP 协议版本（2026-08-04 源码取证）**：OpenHands agent-server当前跑 **ACP v1**（`openhands-sdk/openhands/sdk/agent/acp_agent.py:2694` `conn.initialize(protocol_version=1)`，v1 是 `prompt-turn` 模型：等完整 `PromptResponse`，**无统一状态枚举**）；ACP **v2**（agentclientprotocol.com，draft）定义 Session States 3 态（`running`/`idle`/`requires_action`）+ `stopReason`（`end_turn`/`max_tokens`/`max_turn_requests`/`refusal`/`cancelled`）——**当前消费层不涉及，是未来协议标准**。OpenHands 8 态是**agent-server 内部实现细节**（本地 Conversation 执行状态机），**与 ACP 协议状态无强绑定**——agent-server把 v1 的 prompt 完成/中断翻译成自己的 8 态（这也解释了官方为何无状态机文档：非协议契约）。

**1. `IDLE`（`idle`）— 空闲/待命**
- **源码注释（原文，仅取证）**：`Conversation is ready to receive tasks`
- **严格定义**：会话**当前没有任何 run 在执行**的待命状态。它是执行状态机的"起始/空闲位"：新会话默认落在此（`execution_status` Field 默认值，state.py:120-122），也是终态被重置后回到的待命位。**不承载"上一轮结果"语义**（那是 FINISHED 的事）。
- **进入**：① 会话创建（默认值，state.py:120-122）；② `send_message` 新消息重置 **FINISHED/STUCK → IDLE**（local_conversation.py:1730-1736；**ERROR 不在此列，新消息救不了 ERROR**）；③ `reject_pending_actions` 拒绝挂起操作：**WAITING → IDLE**（:2458-2462）；④ ACP 场景用户消息超预算 → IDLE（"leaving conversation idle for a follow-up run"，:2228-2230）
- **退出**：① `run()` → RUNNING（:1819-1824）；② `pause()` → PAUSED（pause 只接受 IDLE/RUNNING，:2525-2529）
- **行为语义**：不执行 agent 逻辑；WS 订阅无会话时推 IDLE 作初始快照（event_service.py:799-801）——这就是 `is_terminal()` 注释说"IDLE 会误报"的场景（IDLE ≠ 执行终止，只是空闲）
- **区分**：≠ `FINISHED`——FINISHED 是"本轮刚完成"（终端），IDLE 是"就绪待命"（非终端）；新消息会先把 FINISHED/STUCK 重置为 IDLE 再注入。≠ `ERROR`——ERROR 是重置不了的终态

**2. `RUNNING`（`running`）— 运行中**
- **源码注释（原文，仅取证）**：`Conversation is actively processing`
- **严格定义**：agent 正在执行的**活跃状态**——run 循环内的持续处理（LLM 调用 → 工具执行 → 结果回填的迭代）。
- **进入**：`run()` 从 IDLE/PAUSED/ERROR/STUCK 任一状态恢复（:1819-1824）；WAITING 确认后（:1885-1888）；FINISHED 被 Stop hook 拒绝后（:1864-1865）
- **退出**：→ FINISHED（完成）/ WAITING_FOR_CONFIRMATION（需确认）/ STUCK（卡住）/ ERROR（异常/超限）/ PAUSED（外部暂停）
- **行为语义**：唯一"执行态"——其余状态都是"不在执行"的暂停/终止态
- **区分**：≠ `WAITING_FOR_CONFIRMATION`——RUNNING 里 agent 自由执行；WAITING 是执行被挂起等外部输入

**3. `PAUSED`（`paused`）— 已暂停**
- **源码注释（原文，仅取证）**：`Conversation execution is paused by user`
- **严格定义**：执行被**外部主动暂停**（不是 agent 自己决定）。两个入口行为不同：
  - `pause()`：**优雅暂停**——请求在**下一次迭代**生效，只接受 IDLE/RUNNING（:2520-2529）
  - `interrupt()`：**立即取消** in-flight run（含 mid-LLM 调用）——run 捕获 CancelledError 后置 PAUSED 并 emit `InterruptEvent`（:2408-2409）
- **进入**：REST `/pause`（→ `pause()`）或 REST `/interrupt`（→ `interrupt()`）
- **退出**：`run()` 恢复（`PAUSED → RUNNING`，:1819-1824）
- **行为语义**：执行停在断点；可恢复（run()），会话不报废。interrupt 恢复前会为 in-flight 孤儿 action 合成错误观测（:2401-2406，防止下次 LLM 调用因"有工具请求无结果"报错）
- **区分**：≠ `WAITING_FOR_CONFIRMATION`——PAUSED 是外部随时可发起的暂停（与任务进度无关）；WAITING 是 agent 执行中主动停下等确认（与任务进度绑定）。≠ 强杀进程——PAUSED 保留现场可恢复，强杀是进程级终止

**4. `WAITING_FOR_CONFIRMATION`（`waiting_for_confirmation`）— 等待确认**
- **源码注释（原文，仅取证）**：`Conversation is waiting for user confirmation`
- **严格定义**：agent 产生了需要确认的动作，执行被**挂起在确认点**等外部确认的暂停态。**确认后继续同一任务（现场不丢）**。
- **进入**：agent step 产生动作 → `confirmation_policy` 判定需确认（默认 `NeverConfirm` 从不确认）→ 置 WAITING
- **退出**：① 确认（二次 run 隐式确认）→ `RUNNING`（:1885-1888，清标志继续同一任务）；② **拒绝挂起操作 → `IDLE`**（`reject_pending_actions`，:2458-2462）
- **行为语义**：run 循环 break（:1912-1913）等确认；**恢复 = 续跑（现场不丢）**；拒绝 = 回待命
- **区分**：≠ `STUCK`（见第 7 条）。**这是"升级/前台控制面"的语义基座**：挂起等外部输入 → 外部输入 → 续跑

**5. `FINISHED`（`finished`）— 已完成**
- **源码注释（原文，仅取证）**：`Conversation has completed the current task`
- **严格定义**：本轮任务正常完成的**终端状态**。完成前有 Stop hook 闸门（可拒绝）。
- **进入**：agent 完成当前任务（task_done/正常结束 → FINISHED，ACP 完成路径 :2239-2241）
- **退出**：① Stop hook 拒绝 → `RUNNING`（:1864-1865，反馈注入 user 消息继续）；② 新消息 → `IDLE`（:1730-1736）
- **行为语义**：terminal（is_terminal）；agent 停止自主执行；外部可"否决完成"（Stop hook）或"重置接新任务"（新消息）
- **区分**：≠ `IDLE`（见第 1 条）；≠ `ERROR`——FINISHED 是任务完成，ERROR 是任务失败

**6. `ERROR`（`error`）— 错误/失败**
- **源码注释（原文，仅取证）**：`Conversation encountered an error (optional for future use)`
- **严格定义**：**运行层失败**的终端状态——异常 / 预算超限（MaxBudgetReached）/ 迭代超限（MaxIterationsReached）。带 `ConversationErrorEvent`（code + detail）审计。
- **进入**：① 异常（exception → ERROR，:646）；② 预算超限（budget_detail → ERROR，:1939 附近）；③ 迭代超限（iteration ≥ max_iteration → ERROR，:1945-1950）
- **退出**：`run()` 重试（`ERROR → RUNNING`，:1819-1824）——**ERROR 唯一出路**（send_message 不重置 ERROR，:1730-1733）
- **行为语义**：terminal；本轮失败收尾；**恢复 = run() 重试，带记忆继续**（HEAD 不动，上下文 = active_branch 全量历史；修好环境/配置后重试，不是从头重跑）
- **区分**：≠ `STUCK`——ERROR 是**运行层失败**（环境/资源/硬限制，一次事件），STUCK 是**行为层无进展**（agent 行为重复，模式检测累积）

**7. `STUCK`（`stuck`）— 卡住**
- **源码注释（原文，仅取证）**：`Conversation is stuck in a loop or unable to proceed`
- **严格定义**：检测到 agent **行为无进展**（重复/横跳/独白）的**终端状态**——"agent 自主执行终止，需外部干预才能再出发"。检测是程序化的（StuckDetector 模式匹配），不是 LLM 自述。
- **进入**：`stuck_detector.is_stuck()` 命中（`RUNNING → STUCK`，:1877-1878）；检测模式：相同动作+相同观察 ×4 / 相同动作+错误 ×3 / 独白连续 3 条 / 交替 [A,B,A,B]×3（阈值可配，扫描最近 20 事件、只看最后一条用户消息之后）
- **退出**：① `run()` 重试（`STUCK → RUNNING`，:1819-1824）——**带记忆继续**（HEAD 不动，上下文 = active_branch 全量历史含 stuck 循环；agent 看到自己卡住的轨迹，被引导换策略再试，**不是重跑**）；② 新消息（`STUCK → IDLE`，:1730-1736）——**标签重置**，事件树 append-only，**历史全保留**（丢现场唯一方式是 fork 丢弃分支/删会话）
- **行为语义**：terminal（is_terminal）。**"终端" = 自主执行终止**——agent 自己走不下去，继续自主跑只会重复无效动作（止损）；**恢复必须来自外部**（run 重试带记忆继续 / 新消息标签重置），**没有"内部续跑"语义，但也绝不丢历史**
- **区分**：≠ `ERROR`——ERROR 恢复=run 重试（环境修复后），STUCK 恢复=run 重试或新消息，两者都带记忆继续（见第 6 条）。≠ `WAITING_FOR_CONFIRMATION`——WAITING 有明确的断点动作（确认后继续执行），STUCK 无断点动作（run 重试 = 重新驱动 agent 基于全量历史决策）

**8. `DELETING`（`deleting`）— 删除中**
- **源码注释（原文，仅取证）**：`Conversation is in the process of being deleted`
- **严格定义**：会话生命周期终止的过渡状态——DELETE 操作进行中的窗口。
- **进入**：外部 REST `DELETE /{id}`（conversation_router）
- **退出**：删除完成 → 会话销毁（无后续状态）
- **行为语义**：仅存在于删除窗口；不可恢复
- **区分**：无相邻状态（生命周期终点，不属于执行状态机）

### 3.2 转换规则（源码取证，`impl/local_conversation.py` run 主循环）

| 规则 | 转换 | 源码位置 |
|------|------|---------|
| run() 入口恢复 | `IDLE / PAUSED / ERROR / STUCK → RUNNING` | :1819-1824 |
| 循环内暂停/卡住 | `RUNNING →（检测到 PAUSED/STUCK）→ break` | :1836-1838 |
| 新消息重置终端 | `FINISHED / STUCK → IDLE`（send_message 时） | :1730-1735 |
| Stop hook 拒绝停止 | `FINISHED → RUNNING`（反馈注入后继续） | :1864-1865 |
| 卡住检测命中 | `RUNNING → STUCK`（`stuck_detector.is_stuck()`） | :1877-1878 |
| 确认后继续 | `WAITING_FOR_CONFIRMATION → RUNNING`（清标志） | :1885-1888 |
| 预算/迭代超限 | `RUNNING → ERROR`（MaxBudgetReached / MaxIterationsReached） | :1939-1950 |
| 确认等待 | step 后仍 `WAITING_FOR_CONFIRMATION → break`（等确认） | :1912-1913 |

**终端状态**：`FINISHED / ERROR / STUCK`（`is_terminal()`）；IDLE 不是终端（待命态，不承载执行终止语义）。

**关键设计：状态转换程序化**——LLM 不参与状态转换，转换由循环代码强制（stuck_detection / budget / max_iteration 全是程序化检查）。

### 3.3 OpenHands 状态转换图（源码取证）

```mermaid
stateDiagram-v2
    state "空闲/待命 IDLE" as IDLE
    state "运行中 RUNNING" as RUNNING
    state "已暂停 PAUSED" as PAUSED
    state "等待确认 WAITING" as WAITING
    state "已完成 FINISHED" as FINISHED
    state "错误/失败 ERROR" as ERROR
    state "卡住 STUCK" as STUCK
    state "删除中 DELETING" as DELETING

    [*] --> IDLE: 创建会话
    IDLE --> RUNNING: run() 开始
    RUNNING --> FINISHED: agent 完成（task_done）
    RUNNING --> WAITING: 动作需确认（confirmation_policy）
    WAITING --> RUNNING: 确认后继续（二次 run 隐式确认）
    RUNNING --> STUCK: 卡住检测命中（StuckDetector）
    RUNNING --> ERROR: 异常 / 预算超限 / 迭代超限
    RUNNING --> PAUSED: 用户暂停（pause / interrupt）
    PAUSED --> RUNNING: run() 恢复
    FINISHED --> RUNNING: Stop hook 拒绝停止
    FINISHED --> IDLE: 新消息重置
    STUCK --> IDLE: 新消息重置
    STUCK --> RUNNING: run() 重试
    ERROR --> RUNNING: run() 重试
    IDLE --> DELETING: DELETE 会话
    note right of DELETING: 任意状态均可 DELETE → DELETING（仅删除窗口）
    DELETING --> [*]: 删除完成
```

> 图注：`[*]` 是 mermaid 的起始/终止伪节点（实心圆，无框，正常）；8 个状态均显式声明（`state "中文 枚举名" as 别名`），`WAITING` 是 `WAITING_FOR_CONFIRMATION` 的图内别名。

**读图要点**：
- **可恢复性**：`IDLE/PAUSED/ERROR/STUCK` 四条边都能进 `RUNNING`——终端/暂停状态都可以重新 run，会话不报废
- **非一次性**：`FINISHED/STUCK → IDLE`（新消息重置）——同一个会话可以接新任务
- **两个"拒绝"**：`FINISHED → RUNNING`（Stop hook 拒绝停止）+ `WAITING → RUNNING`（确认后继续）——agent 想结束/想执行，agent-server子都有否决权
- **程序化**：STUCK（检测）、ERROR（超限）、PAUSED（外部 REST）都不是 LLM 自述，是 controller 代码强制

### 3.4 OpenHands → computer-use 映射（对齐agent-server全集，不全裁剪）

> **定稿原则（用户）**：computer-use 引擎状态机**对齐 OpenHands agent-server全集（8 状态全保留）**——因为要接入 OpenHands agent-server，对被管 agent 有更强的控制力与可观测性。**DELETING 是agent-server在删除窗口的状态**（agent-server 管理被管会话的过渡态），不是引擎自身 cleanup 的业务（cleanup 是本地清残留，不属于状态机语义）。架构优势：状态机对齐 → 接agent-server零映射/少映射，agent-server 能看到被管会话完整生命周期。

| OpenHands | computer-use agent-server | 语义 |
|-----------|------------------|------|
| `IDLE` | 引擎空闲 | 可接收 run/resume |
| `RUNNING` | 小脑执行中 | 自动执行 |
| `PAUSED` | 暂停（保留） | 主 agent 可优雅暂停小脑（**替代强杀**——之前端到端测试每次强杀小脑，无 pause 机制） |
| `WAITING_FOR_CONFIRMATION` | 升级（声明式/求助） | 大脑给指令 → 续跑（现场不丢） |
| `STUCK` | 卡住（保留，语义扩展见 3.5） | **自动化打断决策** |
| `FINISHED` | 阶段 5 | 归还前台 + 输出结论 |
| `ERROR` | 失败 | 异常/超时 |
| `DELETING` | **删除窗口（保留）** | agent-server 删除被管会话的过渡态；引擎自身 `cleanup`（清残留进程/状态文件）是另一回事，不属于状态机语义 |

### 3.5 computer-use 的 STUCK 语义（OpenHands 检测机制 + 大脑接管点）

> **定稿理由（用户）**：以前端到端测试都是手动问主 agent → 主 agent 问小脑状态 → 用户判断是否打断小脑 → 手动打断 → 重新执行。有了 STUCK 状态机，**主 agent 自己就知道"该打断了"**——不需要这种频繁的手动动作，打断决策自动化。

| 维度 | OpenHands 原版 STUCK | computer-use 的 STUCK |
|------|---------------------|----------------------|
| 检测 | StuckDetector 程序化（重复模式） | 同（no_progress / 重复 action-observation / action-error 循环 / 独白 / 横跳） |
| 进入后 | 终端状态，被动等外部重置（run 重试 / 新消息） | **大脑接管点**——主 agent 经状态/事件自动感知"该介入了"，主动决策 |
| 恢复 | 只能 run 重试（带记忆继续）/ 新消息重置（标签重置，历史保留） | 大脑决定：给指令续跑 / 中止 / 问用户 |
| 设计价值 | 无人值守止损（避免空转烧 token） | **自动化打断决策**（替代人工轮询"小脑状态 + 判断要不要打断"） |

**与 WAITING 的分工**（同是"大脑介入"，触发源不同）：

| | `WAITING_FOR_CONFIRMATION` | `STUCK` |
|---|---|---|
| 触发 | 工作流中的升级点（声明式升级 / 小脑主动求助） | 程序化检测命中（行为无进展，**强制**接管） |
| 大脑角色 | 给指令 → 续跑同一任务 | 感知"该打断了" → 决策（续跑/中止/问用户） |
| 是否可选 | 小脑可决定是否求助 | 不可选——检测命中即进入，LLM 无法绕过 |

### 3.6 computer-use agent-server状态图（含大脑介入的边）

> 2026-08-04 定稿的 **mypi 控制面视图**（自研语义，不照搬 OpenHands 8 态；agent-server状态只是观测信号来源，见 §3.1 定位）。两条边族：**无「大脑」标注 = 程序化**（引擎代码强制，LLM 不参与状态转换）；**标注「大脑」= 前台控制面介入**（主 agent + 人平时后台，只在 WAITING/STUCK/PAUSED 出现时出手）。`STUCK→FINISHED` 与 `WAITING→FINISHED` 是 **mypi 控制面自研决策边**（OpenHands agent-server 无此概念——中止决策不在agent-server职责范围，agent-server只有 run 重试/新消息两条路）；**区别**：STUCK 中止无挂起动作要拒绝，WAITING 中止必须**拒绝挂起确认请求**（对齐 `reject_pending_actions`），否则小脑阻塞在确认点（§5 待办 3）。注：`[*]` 是 mermaid 起始/终止伪节点（实心圆，无框，正常）；任意状态均可被agent-server DELETE → DELETING（删除窗口，非引擎自身 cleanup）。

```mermaid
%%{init: {"stateDiagram": {"nodeSpacing": 180, "rankSpacing": 300}}}%%
stateDiagram-v2
    state "引擎空闲 IDLE" as IDLE
    state "小脑执行中 RUNNING" as RUNNING
    state "暂停 PAUSED" as PAUSED
    state "升级等待 WAITING" as WAITING
    state "卡住 STUCK" as STUCK
    state "已完成 FINISHED" as FINISHED
    state "失败 ERROR" as ERROR
    state "删除中 DELETING" as DELETING

    [*] --> IDLE: 引擎启动
    IDLE --> RUNNING: run / resume（注入 workflow）
    RUNNING --> FINISHED: 阶段 5 完成（归还前台 + 输出结论）
    RUNNING --> STUCK: 卡住检测命中（no_progress / 重复模式 / errHits 循环）
    RUNNING --> ERROR: 异常 / 超时（引擎层失败）
    ERROR --> RUNNING: run 重试（带记忆继续）
    FINISHED --> IDLE: 新任务（重置）
    RUNNING --> WAITING: 升级（workflow 声明式 / 小脑求助）
    WAITING --> RUNNING: 大脑给指令（恢复续跑）
    WAITING --> FINISHED: 大脑决策中止收尾（拒绝挂起确认，mypi 控制面自研决策边）
    RUNNING --> PAUSED: 大脑暂停（pause 命令，替代强杀）
    PAUSED --> RUNNING: 大脑恢复（resume）
    STUCK --> RUNNING: 大脑决策续跑（给新指令）
    STUCK --> FINISHED: 大脑决策中止收尾（mypi 控制面自研决策边）
    STUCK --> IDLE: 大脑决策放弃重置
    IDLE --> DELETING: agent-server DELETE 会话
    DELETING --> [*]: 删除完成
```

> **映射标注（2026-08-04 修正，防再犯）**：本图每条边须对照 §3.2 转换规则表——**OpenHands 固定转换映射**（`IDLE→RUNNING`、`RUNNING→FINISHED/STUCK/ERROR`、`ERROR→RUNNING`、`FINISHED→IDLE`、`RUNNING→WAITING`、`WAITING→RUNNING`、`RUNNING→PAUSED`、`PAUSED→RUNNING`、`STUCK→RUNNING/IDLE`、`IDLE→DELETING`）；标注「大脑」= computer-use 语义化（触发者从 OpenHands 的 run/新消息/确认换成大脑指令，边本身在 §3.2 存在）；**mypi 控制面自研决策边（2026-08-04 拍板）**：`STUCK→FINISHED` + `WAITING→FINISHED`（大脑决策中止收尾，OpenHands agent-server 无此边；STUCK 无挂起动作、WAITING 需拒绝挂起确认，见 §5 待办 3）。曾误加 `ERROR→IDLE`（已改为 `ERROR→RUNNING`）；`WAITING→FINISHED` 曾删后**拍板恢复**（2026-08-04）。

**读图要点**：
- **程序化边**：`IDLE→RUNNING`、`RUNNING→STUCK/ERROR/FINISHED`、`ERROR→RUNNING`、`FINISHED→IDLE`——引擎代码强制，LLM 不参与状态转换（全部映射自 §3.2 转换规则表）
- **大脑介入边**：标注「大脑」的转换——WAITING（给指令续跑 / 中止收尾(自研)）、PAUSED（暂停/恢复）、STUCK（接管后决策：续跑/中止收尾(自研)/放弃重置）
- **STUCK = 自动化打断决策**：主 agent 经状态/事件自动感知"该介入了"，替代人工轮询；出口 RUNNING/IDLE 映射自 OpenHands agent-server观测 + **FINISHED（mypi 控制面自研决策边**：大脑决策中止收尾，2026-08-04 拍板保留，非agent-server概念）
- **WAITING vs STUCK**：WAITING = 可选升级（大脑给指令续跑同一任务 / 大脑中止收尾——**中止必须拒绝挂起确认**，见 §5 待办 3）；STUCK = 强制接管（程序化检测命中，大脑必须决策）
- **DELETING** = agent-server 删除窗口（OpenHands agent-server 管理被管会话），与引擎自身 cleanup 无关

## 4. 卡住检测（对齐 OpenHands StuckDetector）

OpenHands StuckDetector（`openhands/sdk/conversation/stuck_detector.py`）检测 5 种模式，扫描最近 20 条事件、只分析最后一条用户消息之后的部分；事件相等比较**忽略 id/metrics**（比较类型 + 内容）：

| 模式 | 检测 | 默认阈值 |
|------|------|---------|
| 重复 action-observation | 相同动作 + 相同观察连续 N 次 | 4 |
| 重复 action-error | 相同动作 + 连续错误 | 3 |
| 独白（monologue） | 连续 N 条 agent 消息无用户中断 | 3 |
| 交替模式 | [A,B,A,B,A,B] 交替循环 | 6 |

mypi 现有 `no_progress`（连续 3 次感知相同）对应「重复 observation」模式；可扩展「action-error」模式（相同动作 + 连续 errHits）。阈值可配置（`StuckDetectionThresholds`）。

## 5. 待办/开放问题（2026-08-04 登记）

> 未定稿内容集中登记于此，不散在正文。定稿后再并入正文。

1. **升级通道落地（2026-08-04 拍板 (a) 非阻塞事件）**：升级/卡住后大脑怎么接——**已拍板 (a) 非阻塞 stream-json 事件**：openhands-client 感知 WAITING/STUCK → 发 upgrade 事件（含现场 checkpoint/上下文）→ **不阻塞等待**，主 agent 在自己的循环里异步决策 → 决策后调控制命令（`resume --instruction` / `confirm` / `finish` / `abort` / `navigate`）。**两层语义分离**：agent-server 侧小脑阻塞在确认点（WAITING 等 `respond_to_confirmation`，2.5c elicitation 链路）是agent-server的语义；openhands-client → 大脑是非阻塞事件——主 agent 是 LLM 循环（事件驱动异步），阻塞等待与 agent 架构冲突。
2. **STUCK 语义张力（2026-08-04 已消解，保留依据登记）**：原张力 =「STUCK 是终端状态，没有'升级后继续'语义」（OpenHands 原版）vs computer-use STUCK 语义（大脑接管点）。**消解逻辑（D1 修订）**：OpenHands 原版 STUCK 语义是**agent-server行为**（观测信号，§3.1/§3.2 取证：run 重试带记忆继续 / 新消息标签重置，历史全保留）；mypi 控制面 STUCK（大脑接管点 + `STUCK→FINISHED` 自研决策边）是**自研语义**（§3.6）——**两层不同，不冲突**，不存在"照搬 vs 违背"问题。保留依据（agent-server行为取证）：
   - `STUCK` 源码注释：*Conversation is stuck in a loop or unable to proceed*；`is_terminal()` 明确 STUCK ∈ 终端状态。一旦进入 STUCK 本轮即终止——后续只有 `run()` 重试（**带记忆继续**，上下文 = active_branch 全量历史含 stuck 循环）或新消息重置（**标签重置，事件树历史全保留**），**不存在"挂起等外部输入后继续同一任务"**
   - **"继续同一任务"在 OpenHands 里是 WAITING_FOR_CONFIRMATION 的语义**：挂起等外部输入，确认后 `→ RUNNING` 继续同一任务（现场不丢）。STUCK 恢复 = 带记忆继续 / 标签重置，WAITING 恢复 = 续跑
   - **两个不可混淆的原则**：① 继续同一任务 = WAITING（挂起 → 外部输入 → 续跑，现场不丢）；② 重置 = IDLE（标签重置 → 大脑指令 = 新 run，事件树历史保留）
   - **注意**：原冲突点"卡住检测是程序化触发器，不是状态"——定稿保留 STUCK 状态（大脑接管点），属于自研控制面语义，不违背agent-server行为（agent-server确实在 stuck_detection 命中时置 STUCK）
3. **WAITING→FINISHED 已拍板（2026-08-04）**：大脑在升级点决策"中止收尾"→ `WAITING→FINISHED`（mypi 控制面自研决策边，与 `STUCK→FINISHED` 对称，复用 `finish` 命令，不新增 `confirm --abort`）。**关键实现约束**：WAITING 时小脑**挂起在确认点**（`request_permission` 在途，会话活着、等外部输入）——`finish` 在 WAITING 场景 = **本地状态收尾 + 拒绝挂起确认请求**（对齐 OpenHands `reject_pending_actions`：拒绝 → 解除小脑阻塞），否则小脑永远阻塞在确认点；STUCK 场景无挂起动作，`finish` 仅本地收尾。**与 STUCK 的区别**：STUCK 中止无在途动作要拒绝，WAITING 中止必须拒绝在途确认（§3.6 图注）。
4. **pause 暂不实现（2026-08-04 拍板）**：控制面 `pause`（温和暂停，下个迭代生效）**无应用场景，MVP 只实现 `interrupt`**（立即打断含 mid-LLM，computer-use 刚需；agent-server 层原生支持透传）。两者**语义区分保留不合并**（§3.6 图 `RUNNING→PAUSED` 边语义完整），`pause` 接口定义保留待将来场景（design §4 命令表）。
5. **fork/navigate 提前到 openhands-client（2026-08-04 拍板）**：STUCK 处理**第三张牌**——大脑对卡住会话可选：续跑（resume）/ 中止（finish）/ **回退换分支（navigate）+ 平行宇宙（fork）**（裁掉卡住循环，上下文干净）。agent-server 原生支持（`POST /{id}/fork` / `POST /{id}/navigate`），transport 加 `sessionFork`/`sessionNavigate` 映射 + 控制命令 `fork`/`navigate`（design §3.5.3 + §4）。**ACP 张力登记**：agent-server 侧事件树基于 ACP 转发事件重建，kimi 自身 session 历史独立——navigate 后agent-server重放给 kimi 的实际效果需agent-server对接实证（design §11 开放问题 11 / D-T-3）。
6. **大脑介入的行为约束不足（2026-08-05 e2e 实测登记，架构缺口）**：后台小脑执行期间，大脑（主 agent）缺乏程序化约束——本轮 e2e 大脑用 `sleep+tail` 阻塞轮询"旁观"，小脑 t+80s 完成输出结论（ObservationEvent finish），大脑 5 分钟后才发现（结论躺在agent-server 事件文件没人收）。**已落地**：① transport 补 `observation` 事件投影（ObservationEvent → {kind:"observation",tool_name,text}，types.ts TransportEvent 同步加类型）——小脑 finish 结论在事件面可达；② 坑 44 记录大脑纪律（禁止 sleep+tail 轮询 / 启动 run 即建大脑驱动 cron / 结论验收以agent-server 事件流为准 / 判状态以agent-server REST 为准）。**待办（架构化）**：① 大脑驱动 cron 机制进 computer-use 使用规范（skill/AGENTS，启动 run 必须建 cron）；② serve 大脑介入通道（§5 待办 1 的落地形态 + watchdog 30s 兜底）作为标准监督入口，替代临时脚本；③ 被管会话运行期间禁止阻塞式轮询的规则进 check（或至少 📖 规范）。
