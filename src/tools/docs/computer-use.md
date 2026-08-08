# computer_use 工具

操控 computer-use 会话（大脑介入通道，design §8）。主 agent 经此工具驱动被管会话（壳 + 小脑 kimi acp + screen 工具服务）。

## 前置

serve 已起（大脑介入通道 HTTP）：`OPENHANDS_SERVE_URL`（默认 `http://127.0.0.1:17892`）。
未起时用 bash 起：`node bin/computer-use.js serve`（或外部常驻）。

## 动作（对齐 design §8.4 决策矩阵）

| action | 语义 | 关键参数 |
|--------|------|---------|
| `run` | 启动被管会话（IDLE→RUNNING） | `workflow`（可选，默认内置）/ `instruction` |
| `status` | 读快照（无副作用） | — |
| `resume` | 给指令续跑（PAUSED/WAITING/STUCK/ERROR→RUNNING） | `instruction`（WAITING 必带） |
| `pause` | 暂停（等当前工具调用完成） | — |
| `abort` | 放弃本轮（STUCK/WAITING→IDLE） | — |
| `confirm` | 升级确认续跑（WAITING→RUNNING） | `instruction` |
| `finish` | STUCK 中止收尾（→FINISHED，记录原因） | `reason` |
| `cleanup` | 清场（→IDLE + 杀工具服务进程树） | — |
| `events` | 长轮询取事件（升级检测） | `after`（游标）/ `timeout` |

## 事件流（升级检测）

`events` 返回 `{events, next_seq}`——`after` 用上次 `next_seq` 续询。检测 `engine.upgrade`（escalate→WAITING）后，按 8.4 矩阵决策（resume --instruction / finish / abort），需要用户拍板时转达用户。

## 错误

- serve 未起：连接拒绝（先用 bash 起 serve）
- 命令非法（如 IDLE 时 pause）：`ERR_OPENHANDS_CLIENT_*` 透传
