# Design: subagent-bridge（通用 subagent 模块——监督桥）

> 创建日期: 2026-08-10 05:20
> 场景: spec `specs/modules/subagent-bridge.md` 已定（用户拍板：kimi 原生 task notification 事件驱动 + 主 agent 处理后重启监督桥 + 重启义务写 CLI 说明 + judge 骨架泛化）。本 design 落地：serve 监督端点 + 监督桥 bash（宿主 task）+ judge 骨架泛化 + CLI 说明。
> 关联 spec: `project_develop_docs/specs/modules/subagent-bridge.md`
> 版本: v2（2026-08-10 plan 25：**judge/steer 拆两版本**——监督端点从 judge 命名解耦为 **steer**（监督纠偏），judge 保留验证裁决语义；runSubagent 骨架通用，两角色共用）

## 0. 一句话（trivial）

主 agent `run_command` 后台启动监督桥 bash（kimi 宿主 task）→ bash 调 serve `/api/steer/check`（端点内跑监督者 kimi 会话，复用 runSubagent 骨架）→ 有提醒：bash 输出并退出 → 宿主 `<notification>` 注入主 agent loop（原生事件驱动）→ 主 agent 感知后消费判断 → **处理后重启监督桥**（重启义务写 CLI 说明）。

## 1. 核心决策（spec 决策表 → 本 design 落点）

| spec 决策 | 落地 |
|----------|------|
| 事件驱动通道 = kimi 原生 task notification | 主 agent run_command 后台 bash（宿主 detached task）→ bash 退出（exit）→ 宿主 `notifyAgentTask` 注入 `<notification>` loop（agent-71 取证：taskService.ts:1104-1132，detached 任务终止触发） |
| 监督节奏 = 主 agent 处理后重启监督桥 | CLI 说明写明重启义务（软约束）；一轮提醒一轮监督 |
| 等信号方式 = **调用方定时轮询**（plan 24） | 监督桥 bash while 循环查询（多 task_id——一个监督者轮询多个执行者）；serve GET 单次查询立即返（无挂起） |
| 监督者会话 = **复用同一实例**（plan 24） | 检查模式 session 持久化（文件）→ 复用；单实例，壳会话不堆积 |
| 监督者证据 = **软约束自取**（plan 24） | 监督任务书写"你有 trace 工具，检查主 agent 近期行为作证据再判定"；serve 不注入证据 |
| **judge/steer 拆两版本**（plan 25） | **judge = 验证裁决**（openhands-cli judge 命令：trace 唯一证据 + verdict JSON，语义正确保留）；**steer = 监督纠偏**（serve 监督端点 + 监督桥：提醒文本）——端点/常量/响应字段从 judge 命名解耦为 steer；runSubagent 骨架通用，两角色共用 |
| 提醒形态 = 文本 | 端点返回 `{reminder?: string}`（文本），类似 check 提醒 |
| 判断权 = 主 agent | steer 只提醒、bash 只传输、serve 端点只组装——判定在主 agent |

## 2. 架构（监督链路全貌）

```mermaid
sequenceDiagram
    participant MA as 主 agent（kimi 宿主）
    participant T as 宿主 task 系统
    participant B as 监督桥 bash
    participant S as serve
    participant J as 监督者会话（kimi acp）

    MA->>T: run_command 后台启动监督桥 bash
    T-->>B: spawn（detached task）
    B->>S: POST /api/steer/check（监督任务书）
    S->>J: spawn/resume 监督者会话 + 注入监督任务书
    J-->>S: 结论（提醒文本/空）
    S-->>B: {reminder?}
    B->>T: 有提醒：输出 + exit（task 终止）
    T-->>MA: <notification type="task.completed"> 注入 loop（事件驱动）
    MA->>S: get event 拿提醒详情
    MA->>MA: 消费判断（决策权）
    MA->>T: 处理后重启监督桥（下一轮）
```

## 3. serve 监督端点（`POST /api/steer/check`）

- **位置**：`src/openhands-serve/serve.ts` 路由（plan 25 从 `/api/judge/check` 改名——steer 纠偏语义，judge 词归还验证裁决）
- **请求**：`{ task?: string, session?: string }`——task = 监督任务书（默认内置监督任务书）；session = 复用监督者会话（resume，kimi 历史累积监督标准）
- **处理**（复用 runSubagent 骨架）：
  1. 无 session → `sessionOps.newSession`（spawn）；有 → 复用
  2. `sessionOps.sendMessage(监督者, 监督任务书)`（任务书 = "检查主 agent 近期行为是否越界，有则输出提醒文本，无则输出空"）
  3. 轮询会话到 finished（有界超时）→ `sessionOps.finalResponse` 读结论
  4. 解析提醒文本（空/无内容 = 无提醒）→ 返回 `{ reminder?: string, steer_session }`
- **错误**：会话失败/超时 → `{ status: "error", code: "ERR_SUBAGENT_BRIDGE_*" }`（bash 拿到错误码 → 输出错误 + 退出，notification 带错误信息，主 agent 感知处理）

## 4. 监督桥 bash（宿主 task 桥）

- **形态**：一个 bash 脚本（或内联命令），主 agent `run_command` 后台启动
- **逻辑**：
  ```bash
  # 监督桥：调 serve 监督端点，有提醒则输出退出（宿主 notification 注入主 agent loop）
  RES=$(curl -s -X POST http://127.0.0.1:{PORT}/api/steer/check -H 'Content-Type: application/json' -d '{}')
  REMINDER=$(echo "$RES" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(j.data?.reminder ?? '')}catch{console.log('')}})")
  if [ -n "$REMINDER" ]; then echo "SUPERVISOR_REMINDER: $REMINDER"; fi
  exit 0
  ```
- **语义**：有提醒 → 输出提醒（task 输出进 notification，主 agent 从 notification/输出感知）；无提醒 → 空输出（主 agent 感知后无提醒继续）；错误 → 输出错误信息
- **生命周期**：短命 task（启动 → 轮询/检查 → 完成退出），宿主 task 系统管理（终止自动 notification + 记录清理）——不驻留（坑 51/53：不承担监督判断、不无主驻留）。**plan 24 演进**：轮询模式 = while 循环定时查询多 task_id（处理完一个继续下一个，全部完成 exit 0）；检查模式 = 一次 /api/steer/check + 会话复用（--check 参数 > env > 文件三路，单实例）

## 5. runSubagent 骨架泛化（通用 subagent 调用）

- **抽象点**：judge 命令当前 = sessionOps（newSession/sendMessage/finalResponse/status）+ 轮询 + 输出解析——抽取为通用函数 `runSubagent(sessionOps, { sessionId?, task, timeoutMs?, cwd? }): Promise<{ output, sessionId }>`（openhands-client `run-subagent.ts`；sessionOps 首参依赖注入，消费方各自持有 client）
- **judge 命令 = 验证配置**（plan 25 保留验证裁决语义）：`runSubagent` + trace 证据组装 + verdict 解析（保持现有 judge 行为不变——回归）
- **steer 监督端点 = 监督配置**（plan 25 从 judge 解耦）：`runSubagent` + 监督任务书 + 提醒文本解析
- **复用边界**：不重复实现会话管理/轮询；判定逻辑（verdict/提醒语义）留在各消费方

## 6. CLI 说明（重启义务落点）

- **本项目文档**：serve README「监督桥（subagent-bridge）」节（🚨 重启义务）+ 监督桥脚本头部注释——写清用途 + 重启义务（"处理完提醒后必须重启监督桥，否则失去监督——一轮提醒一轮监督"）
- **宿主侧说明**：run_command 工具描述属 kimi 宿主（本项目不改宿主）——主 agent 调用监督桥时的可见说明由主 agent 侧提示/README 承载，不在本项目实现范围

## 7. 边界（不改动）

- 不改主 agent 运行形态（TUI 保持；kimi web REST 为备选通道登记）
- 不改 kimi 宿主（task notification 是宿主原生机制，本项目只"发起 task + 消费 notification"）
- 不改壳/被管会话机制（复用 sessionOps 会话直通）
- 不做监督任务书的具体越界边界（首个场景通用化，后续迭代）
- 不硬禁监督者会话工具面（任务书纪律软约束，延续 steer 证据软约束）
- 不拆 runSubagent 骨架（通用，judge/steer 共用——拆的是命名与端点，非骨架）

## 8. 验收标准

1. serve `/api/steer/check`：mock 会话 → 返回 `{reminder}`（有/无提醒）；session 复用（resume）
2. 监督桥 bash：mock 端点响应 → 有提醒输出+退出；无提醒空输出；错误输出错误信息
3. CLI 说明：重启义务写明（run_command 描述/README）
4. judge 骨架泛化：judge 命令行为不变（回归测试绿）；steer 监督端点复用骨架
5. 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环
