> 创建日期: 2026-08-07 09:20
> 场景: 研究 Agent Canvas（OpenHands）前端多 agent 编排 UI，评估"哪些成熟做法值得 mypi 自研 control-panel.html（单文件 HTML 控制台：会话列表 + 行为链观测 + goal 控制）借鉴、哪些不该照搬"
> 源码根: D:/learn/agent/openhands（React + TypeScript + Vite；src/components/sidebar|conversation|conversation-events/ 只是 re-export 壳，实体组件在 src/components/features/ 与 src/components/conversation-events/chat/ 下）
> 核心发现: ① OpenHands 会话列表行卡信息量刻意最小（状态点+标题+相对时间），复杂度全在分组/分区/筛选这类低成本数组逻辑上；② 它**没有会话树/分支树可视化**——分支 = 每条消息上的 fork 按钮派生新会话并跳转，事件本身是线性时间线；③ 事件流渲染的精髓是"两级折叠"（连续工具调用折叠成组、思考块独立折叠）+ 思考被提出组外渲染，靠折叠不靠截断；④ goal 状态条字段集与 mypi 底部 goal 控制条几乎一一对应，可整体照抄交互；⑤ Automation 是完整 CRUD 页面（重），只有"分组列表 + 开关 + Run Now + 运行历史"是轻量可抄的最小形态；⑥ ACP 相关前端只有登录探测（onboarding），无编排 UI——"多 agent 编排"在 OpenHands 里并不存在，是触发器 + 会话列表拼出来的。

## 0. 一句话结论

**Agent Canvas 没有"多 agent 编排"这个抽象——它是单会话时间线 + 会话列表 + 触发器管理三块拼起来的。对 mypi 最有价值的三件事：事件流的"两级折叠 + 思考提出组外"UX（解决行为链滚动噪音）、goal 状态条的字段与交互（与 mypi 目标逐项对应）、会话列表的状态点语义与分区逻辑。其余（React Query / zustand / react-router / 拖拽 / 弹窗体系）是重量级前端基础设施，单文件 HTML 不该照搬。**

## 1. 会话/多 agent 列表的 UI 模式

### 1.1 行卡信息量：刻意最小
conversation-card.tsx（src/components/features/conversation-panel/conversation-card/）：一行 = 状态点 + 标题 + 相对时间。repo/branch/模型/标签等元数据放 footer，由偏好开关控制显隐（conversation-panel.tsx 的 showRepoBranchMetadata / showLlmProfiles / showTagsMetadata 等，全部走一个 conversation-panel-preferences-store.ts）。标题支持内联编辑（点进输入框改名，conversation-card-header.tsx）。hover 时时间被操作按钮覆盖（pin + "更多"菜单），操作按钮悬浮显示、平时占位隐藏（conversation-card.tsx:215-306 有注释说明为何预留宽度防标题截断跳动）。
**know how**：信息分层——常驻只留"活不活 + 是谁 + 多久前"，其余 hover/开关展开。时间用相对格式（formatTimeDelta）。

### 1.2 状态可视化：6 态圆点 + sandbox 覆盖
conversation-status-dot.tsx 把执行状态映射成 6 种视觉：
- finished → 对勾图标（绿）
- running → 绿色圆点 + animate-pulse（**脉冲是"正在动"的区分**）
- idle / waiting_confirmation → 绿色静止圆点
- paused → 灰色圆点
- error / stuck → 红色圆点
- 其他 → 灰点
另有 sandbox 生命周期覆盖：MISSING → 归档图标、ERROR → 红点（优先级高于执行状态）。圆点带 tooltip 文字兜底，不依赖颜色传达唯一信息。
**对照 mypi**：mypi 会话列表已有状态徽章，若只是"运行/停止"两态，可按此扩成"运行(脉冲)/空闲/暂停/错误/未知"五态，成本一行 CSS。

### 1.3 分组/排序/筛选/分页：全是轻逻辑
conversation-panel.tsx + conversation-panel-list-helpers.ts：
- **置顶区**：pinned 会话独立 section（store 持久化，pinned-conversations-store.ts），普通列表过滤掉已置顶的
- **recent/older 分区**：按 updated_at 是否在 1 小时内切分（partitionByCutoff，conversation-panel.tsx:62），older 折叠在 "Show older" 开关后——注释明说"每次重算都相对 now"，会话自然老化进 older 桶
- **两种组织模式**：chronological（平铺，可切排序 updated/created）或 grouped（按 workspace/repo 分组文件夹，组可折叠、可拖拽排序、可"从组内启动新会话"，conversation-group-folder-list.tsx）
- **筛选**：threadScope = "relevant" 只看活跃执行中的会话（isExecutionActive）
- **分页**：limit 20 + 显式 "Load more" 按钮（conversation-panel.tsx:463 注释说明刻意不做滚动无限加载，避免底部产生幽灵滚动区）
- 轮询：React Query refetchInterval 10 秒（use-paginated-conversations.ts），分页用 cursor（UPDATED_AT_DESC），前端按 id 去重防翻页重叠
- 停止/删除前都有 confirm 弹窗（confirm-stop-modal.tsx / confirm-delete-modal.tsx）；支持批量删除全部
- compact 折叠模式：侧边栏收起后每行只剩状态点，hover 出完整卡片预览（1s 延迟 tooltip）

**know how**：列表复杂度不靠"展示更多信息"，靠"把已有信息分组/分区/筛选"，全是低成本的数组逻辑，单文件 HTML 完全能实现（setInterval 10s 轮询即可）。

### 1.4 澄清：conversation-tabs 不是多会话标签
src/components/features/conversation/conversation-tabs/ 是**会话内部**的 tab（chat / plan / tasks 等分区，带 localStorage 记忆上次选中的 tab），不是"同时打开多个会话"。OpenHands 是单会话页 + 侧栏列表的经典布局，没有多会话分屏/多标签。

## 2. 会话树/分支可视化

### 2.1 如实说明：没有树视图
搜遍 src/components/，没有"会话分支树/时间线树"组件。事件流是**线性时间线**，分支是另一条会话，前端不画 fork/navigate 关系图。

### 2.2 分支的 UX = 消息上挂 fork 按钮
user-assistant-event-message.tsx:64-113：每条用户/助手消息右侧一个 fork 图标（"Branch from here"），点击调 forkConversation（agent-server-conversation-service.api.ts:726）：
- 参数：sourceConversationId + eventId + editText(可选) + title(可选)
- 用户消息分支 = "编辑消息"（排除该消息、原文回填输入框）；助手消息分支 = 包含该消息
- 新会话标题自动加 "(branch)" 后缀，成功后**导航到新会话**（不是原地展开树）
- 防重复：forkInFlightRef 挡同帧双击
- fork 出的新会话在侧栏列表里就是普通一条（靠标题后缀区分）

**know how**：商业级对"分支"的解法是"派生新会话并跳过去"，不做树。给 mypi 的启示：**不用为没做分支树而焦虑**；若做，抄"每消息 fork 按钮 + 新会话 + (branch) 标题"即可。

### 2.3 数据层有 parent_id，但前端不画树
事件模型带 parent_id（agent-server-conversation-service.api.ts:759 注释：该字段是"分支到该事件之前"的分叉点，且 search API 不返回它，需要单独 getEvent 取）——**数据层支持溯源，但前端不消费它做可视化**。要还原"分支树"需要额外请求，OpenHands 选择不付出这个成本，进一步印证 §2.1/§2.2 的判断。

### 2.4 对 mypi"多 agent 编排"需求的再定位
mypi 与 OpenHands 的差异在：mypi 有一个**会话间因果关系**（大脑思考 → 小脑执行 → 结论回流），这才是"多 agent 编排"的真需求，而 OpenHands 的会话列表**不表达任何会话间关系**（只有平行列表 + 标题后缀暗示）。所以：
- **不要**指望从 OpenHands 抄"编排视图"——它没有；
- **要**认清 mypi 的编排信息应该挂在"行为链观测"上（跨会话的时间对齐/因果标注），而不是挂在会话列表上；
- OpenHands 唯一值得借鉴的跨会话机制是 fork 的 parent_id 溯源思路（§2.3）：数据层保留父子指针，UI 层只在需要时取。mypi 若未来要给"大脑的某条思考 → 触发小脑某条工具调用"画关联线，可以先在数据层留指针、UI 层按需查询，不要一开始就做全量关系图。

## 3. 实时事件流渲染

### 3.1 渲染前先过滤：不是所有事件都上屏
should-render-event.ts：goal 循环注入的 re-prompt 消息（文本前缀匹配，注释自嘲 "Brittle by design"）、PlanningFileEditorAction（走 PlanPreview 专门组件）、模型切换事件（走独立 ModelMessages）、无内容 streaming delta 等全部过滤。**goal 循环的轮询注入消息不进聊天流**——judge 反馈只在 goal 横幅里展示。
**对照 mypi**：行为链观测也该先定"哪些事件值得上屏"，再谈渲染。

### 3.2 核心 UX 一：连续工具调用折叠成"组"（EventGroup）
group-events.ts + event-group.tsx：**连续 ≥2 个可分组事件（action/observation）折叠成一个卡片**：
- 折叠态摘要 = 最新动作标题 + "N/M actions completed"（运行中带 spinner，完成后打勾；组不再是 live 尾部后只剩 "N actions completed" 一行）
- 展开后逐个渲染完整事件（每事件仍可单独看），组内渲染有 IsInEventGroupContext 标记（is-in-event-group-context.ts）
- **思考被提出组外**：groupEvents 扫描到带 thought 的事件就 flush 当前组，把 thought 作为独立 item 插入主消息流（messages.tsx），推理文字不埋在折叠组里
- 不可分组的类型（FinishAction / ThinkAction / HookExecution / AgentError / MessageEvent / PlanPreview / TaskTracker）自动成为组断点
- isInLast10Actions（messages.tsx:75）：最后 10 条动作的标记，供尾部"live"样式使用

**这是对 mypi 行为链观测最直接的借鉴**：现在的滚动噪音可用"同类型连续调用折叠成一行 + N/M 进度 + 展开"解决。

### 3.3 核心 UX 二：思考块独立折叠（CollapsibleThinking）
collapsible-thinking.tsx：每段思考默认折叠，一行标题（chevron + 灯泡图标 + "Thinking"），点击展开渲染 markdown。**按块折叠、不截断**——对比 mypi brain-dashboard 的"思考块累积 + 2000 字上限截断"：OpenHands 的答案是不截断、逐块折叠（折叠后高度恒为一行，上限可保留为安全阀但不是主要手段）。
思考来源三种（event-thought-helpers.ts 的 getReasoningContent）：
1. reasoning_content 字段（多数推理模型）
2. Anthropic thinking_blocks（过滤 type === "thinking"）
3. 流式消息开头剥出的 think 块（splitInlineThink：保守只剥开头第一个、未闭合时流式才算推理、非流式按字面输出）

### 3.4 工具调用卡片：统一形状 + 成功标记
generic-event-message-wrapper.tsx + generic-event-message.tsx + get-event-content.ts：Action/Observation/ACP 工具调用/错误全走同一卡片形状——标题（如 "Editing path/to/file"）+ 成功/失败状态标记（get-observation-result.ts 的 ObservationResultStatus）+ 可展开 details（markdown 渲染）。**ACP 子 agent 的工具调用事件（isACPToolCallEvent）复用同一卡片**（event-message.tsx:188 注释：卡片形状、成功指示、markdown 渲染全部一致）。
**对照 mypi**：mypi 工具调用"两行渲染"已接近；可加"成功/失败"标记（对勾/红叉），成本极低。

### 3.5 滚动与加载
- 自动滚动：use-scroll-to-bottom.ts——**只在用户位于底部时跟随**（向上滚动即暂停自动跟随），底部有 "scroll to bottom" 按钮；20px 底部阈值
- 旧事件懒加载：滚到顶部阈值 80px 触发加载更早页（useLoadOlderEvents），插入时保持视觉滚动位置（记录 scrollHeight/scrollTop 差值，chat-interface.tsx），三个触发点防漏（onScroll / onWheel / 内容不足视口时 effect 兜底）
- 事件 store：初始 REST 批量加载 + WS 增量，去重 + 按时间戳重排（use-event-store.ts 的 addEvents）；Messages 组件自定义 memo 比较（只比 length 和最后事件 id，messages.tsx 尾部），避免每次 WS 事件全量重渲染

### 3.6 与 mypi 现状的差异对照（速查）
| 维度 | OpenHands | mypi control-panel 现况 | 差距 |
|------|-----------|------------------------|------|
| 会话列表数据 | GET /api/conversations/search + 10s 轮询 + cursor 分页 + id 去重（use-paginated-conversations.ts） | 同端点轮询 | 方向一致；缺 cursor 分页（会话多时补） |
| 列表行卡 | 状态点 + 标题 + 相对时间 + hover 操作 | 状态徽章 + 关闭/暂停/恢复按钮 | 操作常驻 vs hover；建议改 hover + confirm |
| 状态语义 | 6 态（含 running 脉冲 / paused / error） | 未详 | 按 §1.2 扩展 |
| 工具调用渲染 | 卡片 + 成功/失败标记 + 可展开详情 | 两行渲染 | 加成功/失败标记 |
| 思考渲染 | 逐块折叠 + 提出组外 | 累积 + 2000 字上限截断 | 改逐块折叠（§3.3） |
| 连续调用 | EventGroup 折叠成组 + N/M 进度 | 逐条铺开 | 最大差距，优先做（§3.2） |
| goal 控制 | 底部横幅 + 终态内联 + 评分/轮次 | objective + start/stop/resume | 补字段与双形态（§4.3） |
| 自动滚动 | 仅底部跟随 + 向上即停 + 按钮 | 未详 | 按 §3.5 |

## 4. 多 agent 编排

### 4.1 多后端切换（backend-registry）
backend-selector.tsx：侧边栏底部一个下拉，每个后端带**连通性状态点**（backend-status-dot.tsx，绿=连接/红=断连/灰=探测中，10s 健康探测 use-backends-health）。下拉底部是 Add / Manage 两个入口（弹窗，add-backend-modal.tsx / manage-backends-modal.tsx）。切换时：触发"环境切换"遮罩动画（environment-switch-overlay.tsx）→ 若在会话页则导航回列表 → 换 active 后端。注册表实现见 src/api/backend-registry/（active-store / health-store / last-conversation-store，按 backendId 隔离缓存）。
**注意**：这是"后端"不是"agent"——OpenHands 没有"一个界面管多个 agent 会话互相协调"的编排层。

### 4.2 Automation 前端形态
src/components/features/automations/ + src/routes/automations-list.tsx：
- 列表 = **Active / Inactive 两组**（automation-group.tsx，组头带 count badge），卡片/表格双视图切换（automation-view-mode.ts）
- 卡片（automation-card.tsx）：触发器类型图标（schedule=时钟 / event=地球）+ 名称 + prompt 两行摘要（line-clamp-2）+ **Run Now 按钮**（disabled 当未启用/运行中）+ kebab 菜单（导出/编辑/删除）+ 元数据 pills（含 schedule_human 人类可读调度描述，build-automation-pills.ts）
- 详情页（automations/detail/）：配置区（configuration-section.tsx）+ **活动日志**（activity-log-section.tsx：运行历史分页 20 条 + Load more）+ run-status-badge.tsx（COMPLETED 绿 / FAILED 红 / 其余灰）+ run-logs-modal 看单次运行日志（run-logs-modal.tsx）
- API/类型：automation-service.api.ts + src/types/automation.ts（trigger: "cron"/"schedule" 或 "event"，event 带 source/on/filter JMESPath；type 刻意保留为 string 而非闭枚举，注释说明后端可能新增别名——前端只判断 type === "event"）

**对照 mypi**：cron + check-stall 兜底目前无 UI；若要做调度管理，**只抄最小形态**：分组列表 + enabled 开关 + Run Now + 最近运行记录（badge 着色），CRUD 弹窗/导入导出/权限/详情配置区都不必。

### 4.3 Goal 控制（与 mypi 直接对应）
goal-status-banner.tsx + goal-status-content.tsx：活动循环时底部实时横幅，字段 = **objective + 轮次(iteration/max) + 状态词 + judge 评分(%) + 展开的 missing 备注 + 动作按钮**（active → Stop；interrupted → Resume；STATUS_LABEL_KEY 四态：running/complete/capped/interrupted，配 spinner/绿勾/灰叉）。**终态内联**：循环结束后横幅消失，最终状态作为一条普通消息渲染进时间线（event-message.tsx:168 注释：should-render-event 只放终态 goal 事件通过），后续消息自然排在下面。
两个值得抄的细节：
- goal-status-content.tsx:89 的 handleStop = stopGoal + pauseConversation 两步（后端 stop 不打断进行中的 turn，必须再 interrupt 会话）
- goal re-prompt 消息不进聊天流（§3.1），judge 反馈只在横幅展示，避免刷屏

**对照 mypi**：mypi 底部 goal 控制条字段集几乎一一对应（objective 输入 + start/stop/resume）；可抄的是"活动=底部横幅 / 结束=内联成一条消息"的双形态。

### 4.4 ACP service：只有登录探测，无编排 UI
src/api/acp-service/acp-service.api.ts：ACP（Claude Code / Codex / Gemini CLI）前端只有 onboarding 登录检测——对每个 CLI 跑一条本地 bash 探测命令（claude auth status --json / codex login status / gemini 查凭据文件），用分类器把输出归类为 authenticated/unauthenticated/unknown（10s 超时）。**没有 ACP 会话管理 UI**；ACP 子 agent 只在事件流里以工具调用卡片形式出现（§3.4）。

### 4.5 切换细节：换后端保持"停留位置"的语义
backend-selector.tsx:358-363（spec BM-002）：切换后端时若在会话详情页 → 导航回会话列表；若在自动化详情页 → 导航回自动化列表。原因是"后端变了，详情页内容失效"，主动降级回列表而不是让用户看到错数据。**对照 mypi**：若壳有多个运行环境切换的需求，这个"切环境 = 退出详情页"的语义可直接抄。

## 5. 对 mypi 的建议清单

### 值得借鉴（按优先级）

1. **连续工具调用折叠成组（EventGroup，§3.2）**——最高价值。行为链观测的滚动噪音直接解决；实现是纯数组分组 + 折叠，单文件 HTML 零依赖可做。摘要格式照抄："最新动作标题 + N/M completed（运行中 spinner、完成对勾）"；展开保留细节。
2. **思考块独立折叠 + 思考"提出组外"（§3.2/3.3）**——每段思考默认折叠（一行标题），且工具调用组里的思考不埋进组、单独插在主消息流。mypi 的"累积 + 2000 字上限"可改为"逐块折叠，上限仅作安全阀"。
3. **goal 状态条字段集与双形态（§4.3）**——objective + 轮次 + 状态词 + 评分 + Stop/Resume 全照抄；"活动=底部横幅、结束=内联成一条消息"是低成本高感知的改进；Stop 时同时打断会话的细节值得抄。
4. **状态点 6 态语义（§1.2）**——"正在跑"加脉冲动画、paused/error/unknown 分色；tooltip 文字兜底。
5. **停止/删除前 confirm 弹窗（§1.3）**——mypi 的关闭/暂停按钮加确认，防误触，成本极低。
6. **自动滚动语义（§3.5）**——只在用户位于底部时跟随、向上滚动即停 + scroll-to-bottom 按钮，20 行内可实现。
7. **会话列表信息分层（§1.1）+ recent/older 分区（§1.3）**——行卡常驻只留状态点+标题+相对时间，其余 hover/开关展开；会话多了再加 1 小时分区 + 显式 Load more，纯数组逻辑。

### 不该借鉴（重量级前端才有）

- **React 生态全套**（React Query 轮询缓存 / zustand store / react-router / framer-motion 拖拽动画）——单文件 HTML 用 setInterval + 原生数组即可；轮询 10s 间隔、分页 cursor 这些"策略"可抄，实现载体不抄。
- **多后端管理体系**（Add/Manage Backends 弹窗 + 10s 健康探测 + 切换遮罩 overlay）——mypi 是单壳模型，无此需求；若未来有多后端，抄"每后端状态点"即可。
- **Automation 完整 CRUD**（卡片/表格双视图、导入导出、权限、详情配置区）——只抄"分组列表 + enabled 开关 + Run Now + 运行历史 badge"最小形态。
- **分支 fork 按钮 + 标题 (branch) 后缀**——mypi 短期不需要分支；若做，这个形态可抄，但**不必做树视图**（OpenHands 商业级也没有）。
- **compact 折叠侧边栏 + 1s hover 预览、i18n 全套、tooltip/组件库**——除非有窄屏/国际化需求。
- **goal re-prompt 文本前缀匹配过滤**——OpenHands 自己都标注 "Brittle by design"，mypi 的 goal 事件若带结构化标记就直接用标记。

### 明确不做的事

- **不做"会话树/分支树可视化"**：源码证实商业级也没有，问题没被解决不等于必须自己解决；先保证线性时间线 + 折叠组足够好用。
- **不引入前端框架**：借鉴的七项全部是"交互模式/渲染策略"，单文件 HTML 用原生 JS + CSS 都能实现，框架不是前提。

### 5.4 建议的实施路线（按投入产出排）

- **第一档（半天内，纯 CSS/JS）**：状态点扩 6 态（§1.2）+ 工具调用成功/失败标记（§3.4）+ 停止/暂停按钮 confirm（§1.3）+ 自动滚动语义（§3.5）。都是局部小改，不碰渲染结构。
- **第二档（1-2 天，行为链观测主体改造）**：连续工具调用折叠成组（§3.2）——需要把"事件列表"改成"渲染项列表"（groupEvents 的 RenderedItem 三种形态：single/thought/group），这是单文件 HTML 里最大的结构改动，但纯 JS 数组逻辑，无依赖。
- **第三档（半天）**：思考逐块折叠替换"累积 + 截断"（§3.3）——把"一个累积容器"改成"每块一个折叠容器"，2000 字上限降级为安全阀。
- **第四档（按需）**：goal 双形态（§4.3）+ 会话列表 recent/older 分区（§1.3）+ 调度管理最小形态（§4.2）。等前三档稳定后再做。

### 5.5 一句话给未来的自己

**抄 EventGroup 和 CollapsibleThinking 这两个折叠，其他都是锦上添花。OpenHands 把"事件流不刷屏"和"思考可回溯"这两件事做到了单文件 HTML 也能抄的程度，别被它的 React 外壳吓住。**

## 6. 关键文件索引（自查用）

会话列表：
- src/components/features/conversation-panel/conversation-panel.tsx（面板总装：分区/分组/排序/筛选/分页）
- src/components/features/conversation-panel/conversation-card/conversation-card.tsx（行卡）
- src/components/features/conversation-panel/conversation-status-dot.tsx（状态点 6 态）
- src/hooks/query/use-paginated-conversations.ts（10s 轮询 + cursor 分页）

事件流：
- src/components/conversation-events/chat/messages.tsx（列表总装 + memo）
- src/components/conversation-events/chat/group-events.ts（分组算法 + 思考提出）
- src/components/conversation-events/chat/event-message-components/event-group.tsx（组折叠卡片）
- src/components/conversation-events/chat/event-message-components/collapsible-thinking.tsx（思考折叠）
- src/components/conversation-events/chat/event-content-helpers/should-render-event.ts（上屏过滤）
- src/components/conversation-events/chat/event-thought-helpers.ts（思考来源三通道）
- src/hooks/use-scroll-to-bottom.ts（自动滚动语义）
- src/stores/use-event-store.ts（事件去重 + 时间戳排序）

goal 与编排：
- src/components/features/chat/goal-status-banner.tsx + goal-status-content.tsx（goal 双形态）
- src/components/features/backends/backend-selector.tsx（多后端下拉 + 健康点）
- src/components/features/automations/automation-card.tsx + automation-list-row.tsx + detail/activity-log-section.tsx（调度最小形态素材）
- src/api/acp-service/acp-service.api.ts（登录探测，确认无编排 UI）

## 7. 调研方法与可靠性

- 阅读面：会话列表（conversation-panel 全族）、事件流（conversation-events/chat 全族 + chat-interface + 事件 store）、编排（backend-registry / automation-service / acp-service 全族）、goal（goal-status-banner/content）、hooks（use-paginated-conversations / use-scroll-to-bottom / use-filtered-events / use-event-store / use-agent-state）。未读：settings 页、插件页、electron 壳、测试文件。
- 结论等级：§1/§2/§3/§4 均直接读源码得出（带文件路径）；对 mypi 现状的对照基于任务描述（control-panel.html 不在本地仓库，未读其源码，差距判断可能不完全精确）。
- 明确的无：OpenHands 前端没有"多 agent 编排层"（无 agent 间协调 UI，多会话只共享一个列表）；没有分支树可视化；ACP 无会话管理 UI。这三项不是"没找到"，是源码确认不存在。
