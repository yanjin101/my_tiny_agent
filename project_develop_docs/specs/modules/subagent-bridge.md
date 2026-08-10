# subagent-bridge 规格（通用 subagent 模块——监督桥）

> 创建日期: 2026-08-10 05:10
> 场景: 用户把 judge 机制（壳内独立 kimi 会话 + 注入上下文 + 结论回传）泛化为**通用 subagent 模块**——主 agent 经壳 spawn 独立会话跑子任务，结果**事件驱动**回主 agent loop。首个业务场景：**自律监督**（监督者会话检查主 agent 行为越界 → 提醒文本注入主 agent 下一轮 loop）。用户拍板事件驱动通道 = **kimi 原生 task notification**（后台 bash 退出 → notification 注入主 agent loop），非时间驱动 cron 轮询。
> 状态：已确认（2026-08-10 用户拍板形态 + 命名，design v2 已落盘——plan 25 拆两版本，plan 22 实施）

## 业务场景

主 agent（kimi code 宿主）需要一个**通用 subagent 调用服务**：经壳（agent-server）spawn/resume 独立 kimi 会话（如 judge/监督者会话）跑子任务（验证/监督/检查），任务结论**事件驱动**回主 agent loop（主 agent 不轮询、不阻塞等待）。首个场景：**监督桥**——监督者会话周期检查主 agent 行为是否越界，该提醒时才提醒（提醒文本注入主 agent 下一轮 loop），主 agent 消费判断（决策权在主 agent）。

## 功能范围

### 什么要做

- **监督端点**（serve 新增）：`POST /api/steer/check`——调用监督者（steer）会话（spawn/resume + 注入监督任务书 + 等结论）→ 返回信号 `{reminder?: string}`（有提醒/无提醒）
- **监督桥 bash**（宿主 task 桥）：主 agent `run_command` 后台启动 bash（kimi 宿主 detached task）→ bash 调监督端点 → 拿信号 → 返回（exit）→ 宿主 task 终止 → **`<notification>` 注入主 agent loop**（原生事件驱动）
- **CLI 说明**（重启义务软约束）：run_command 工具描述/README 写明"监督桥：处理完提醒后**必须重启**，否则失去监督"——主 agent 知道重要性自然重启（一轮提醒一轮监督）
- **runSubagent 骨架泛化**：judge/steer 的会话管理（spawn/resume + 任务书注入 + 轮询结论 + 输出解析）抽象为通用 subagent 骨架（`run-subagent.ts` runSubagent），验证/监督都是它的注入配置
- **监督任务书**（文本形态）：监督者会话的 prompt——"检查主 agent 近期行为是否越界，有则输出提醒文本，无则输出空"（类似本项目 check 提醒机制）

### 什么不做（Out of Scope，必填）

- **不做时间驱动 cron 监督**（用户明确：要事件驱动，cron 只是举例）——监督节奏 = 主 agent 处理后重启监督桥
- **不改主 agent 运行形态**：不切 `kimi web` 模式（REST prompt 注入是备选，非首选——用原生 task notification）
- **不硬禁监督者工具面**：kimi 会话内置工具（bash/read）暂无法硬禁，用任务书纪律软约束（延续 judge 证据软约束思路）
- **不做外部直接触发宿主 task**：kimi task notification 只限宿主内部（外部进程不能创建任务）——监督桥必须由主 agent 发起（run_command）
- **不做 bash 长驻监听**：bash 是一次性监督检查的短命 task（启动 → 调端点 → 返回 → 通知），不驻留循环

## 约束

- **kimi 机制边界**（研究取证 agent-71）：
  - kimi loop 无"置位信号 → 拉取"原生机制（loop 纯 push 队列，空闲即休眠）——事件驱动必须"外部 push"或"宿主 task 终止 notification"
  - `TaskNotificationStepRequest`（`<notification>` XML + activeOrNewTurn admission）只限宿主内部（主 agent 自己启动的 detached 任务终止触发），外部进程不能触发
  - cron = 1s 时间驱动（非事件）；MCP 空闲不可达；ACP 宿主无接收面
- **坑 44/53 职责归属**（监督职责在主 agent）：
  - 坑 53：脚本/后台任务不得承担**监督判断**——监督桥 bash 只做"信号 → notification"传输，不判断（判断权在主 agent）
  - 坑 51：长驻服务生命周期无主——监督桥 bash 是**短命 task**（等信号 → 退出），生命周期由宿主 task 系统管理
  - 坑 44：主 agent 禁止 sleep+tail 阻塞旁观——主 agent 被 notification 事件驱动唤醒后 get event
- 复用 runSubagent 骨架（sessionOps 会话直通 + 轮询 + 输出解析），不重复实现

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话/决策过程） | 落点 |
|------|------|--------------------------|------|
| 事件驱动通道 | **kimi 原生 task notification**：主 agent run_command 后台 bash（宿主 task）→ bash 退出 → `<notification>` 注入主 agent loop | 用户："task 的notification就是一个很好的事件驱动机制"；"kimi code-> run bash -> task 机制->通用subagent"——宿主原生事件驱动，非时间驱动 cron 轮询 | 功能范围 2 / design |
| 监督节奏 | **主 agent 处理后重启监督桥**（一轮提醒一轮监督） | 用户："主 agent 处理后重启 主agent调用的cli 主agent当然知道cli的重要性当然会重新调用" | 功能范围 3 |
| 等信号方式 | **定时轮询**（2026-08-10 拍板，推翻"serve GET 超时挂起"）：bash 循环查询（支持多 task_id——一个监督者（steer）轮询多个执行者），处理完一个继续下一个 | 用户："去掉超时挂起定时轮询比较好 因为这样后续可以一个judge judge多个agent执行者 轮询多个agent执行者 处理完一个agent 刚好另一个agent也执行了差不多了也要judge" | plan 24 / design |
| 监督者会话 | **复用同一实例**（单实例，不涉并发）——bash 持久化监督者 session_id，第一次 spawn 记录后续复用 | 用户："监督者用的同一个实例 除非涉及并发 目前只考虑单个实例" | plan 24 |
| 监督者证据 | **软约束（监督者自取）**：监督者 agent.md/任务书写"你有 trace 工具，检查主 agent 近期行为作证据再判定"——serve 不注入证据 | 用户："监督者有trace工具 他自己知道会注入哪些 你可以给监督者的 agent.md 写上软约束 注入主 agent 近期行为（trace/事件）作证据 监督才有据" | plan 24 |
| 重启义务 | 写进 **CLI 说明**（工具描述/README）——"处理完提醒后必须重启，否则失去监督" | 用户："这个重要性写作cli说明里面"——软约束（主 agent 自觉重启） | 功能范围 3 |
| runSubagent 骨架泛化 | judge/steer 会话管理抽象为**通用 subagent 骨架**（spawn/resume + 任务书 + 结论），验证/监督是注入配置 | 用户："做成一个通用subagent模块"；"评级要用agent server实现" | 功能范围 4 |
| 提醒形态 | **文本**（类似本项目 check 提醒机制），非结构化契约 | 用户："3 文本体系即可 类似本项目的check提醒机制" | 功能范围 5 |
| 判断权 | **主 agent**（steer 只提醒、bash 只传输、不阻断） | 用户："4 是的"（判定权在主 agent，延续"决策权在大脑"原则） | 功能范围 |
| 命名 | 模块名 **`subagent-bridge`** | 用户 2026-08-10 拍板（候选 supervisor/monitor 排除） | 本 spec |
| 命名现状 | **拆两版本（2026-08-10 用户拍板，推翻"A 不拆分"）**：**judge = 验证裁决**（openhands-cli judge 命令，trace 唯一证据 + verdict JSON——语义正确，保留现状）；**steer = 监督纠偏**（serve 监督端点 + 监督桥，提醒文本——从 judge 命名解耦：`/api/judge/check` → `/api/steer/check`，`DEFAULT_SUPERVISOR_TASK` → `DEFAULT_STEER_TASK`，响应 `judge_session` → `steer_session`） | 用户："3我说要拆开两个版本啊"；"这个judge的英文原语是什么 是裁决吗 我要的是纠偏 是不是英文单词用的不对"——judge 语义偏裁决，纠偏是 steer | plan 25 / 本 spec |

## 测试接缝（Seam，大功能必填）

- **接缝 1（端点）**：在 serve `/api/steer/check` 上测试——mock 监督者会话（sessionOps mock）→ 断言返回 `{reminder}`（有/无提醒）
- **接缝 2（桥）**：在"监督桥 bash 脚本"上测试——mock 端点响应（有提醒/无提醒/错误）→ 断言输出前缀区分（`REMINDER|`/`ERROR|`，恒 exit 0——宿主 task 终止触发 notification）

## 接口定义

```
# 监督端点（serve 新增；steer = 监督纠偏角色，与 judge 验证裁决语义解耦——plan 25）
POST /api/steer/check
  body: { task?: string, session?: string }   # 任务书/复用会话（可选，默认监督任务书）
  resp: { ok: true, data: { reminder?: string, steer_session: string } }
        # reminder 有 = 该提醒（文本）；无 = 不打扰（语义边界见待办：任务书结构化 REMINDER 标记）

# 监督桥 bash（主 agent run_command 后台启动）
监督桥.sh
  1. curl -s -X POST http://127.0.0.1:{serve_port}/api/steer/check（SERVE_BASE_URL env 注入）
  2. 有提醒 → echo "SUPERVISOR_REMINDER: ..." + exit 0（task 完成 → notification 注入主 agent loop）
  3. 无提醒 → 空输出 + exit 0；错误 → echo "SUPERVISOR_ERROR: ..." + exit 0

# CLI 说明（重启义务，写进本项目 README 监督桥节 + 脚本头部注释——宿主 run_command 描述不在本项目范围）
"监督桥：主 agent 自律监督——处理完提醒后必须重启监督桥，否则失去监督（一轮提醒一轮监督）"
```

## 成功标准

- [ ] 监督端点 `/api/steer/check`：调监督者会话 → 返回 `{reminder}`（有/无提醒）；会话复用（--session resume）
- [ ] 监督桥 bash：主 agent run_command 后台启动 → 调端点 → 有提醒输出+退出（宿主 task 终止 → notification 注入主 agent loop）；无提醒空输出
- [ ] CLI 说明：工具描述/README 写明重启义务
- [ ] runSubagent 骨架泛化：judge/steer 复用通用骨架（验证/监督都是注入配置），judge 命令行为不变（回归）
- [ ] 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环

## 待办/开放问题

- **语义边界（🟡-1 审查登记）**：监督任务书"无越界输出空" vs 实测监督者输出"无越界+证据"（非空 → parseReminder 当 reminder → 假阳性提醒噪声）——任务书结构化 `REMINDER:<内容>` 标记 + parseReminder 按标记解析（或等效缓解），待处置
- 监督任务书内容（检查什么越界：主 agent 行为边界清单）——首个场景先通用化（"检查近期行为是否越界"），具体边界后续迭代
- kimi web REST 通道（`POST /sessions/{sid}/prompts` 真事件驱动）作为**备选通道**登记——若宿主 task notification 形态受限时切换
- 监督桥 bash 的重启由主 agent 自觉（软约束）——是否需要程序化兜底（如 serve 侧检测监督桥超时未重启 → 事件提示）后续评估
