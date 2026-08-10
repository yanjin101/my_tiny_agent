# agent.md: openhands-serve（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:05
> 场景: 本模块是大脑介入通道 HTTP 常驻端点（openhands-client 第二个消费方）——主 agent 经长轮询读事件、POST 命令操控、观测页托管。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/openhands-serve.md`（决策表/Scope 原语）
> 关联 README: `src/openhands-serve/README.md`（外部认知）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| HTTP Server + 事件缓冲（eventBuffer/waiters/seq） | App（进程） | 环形 200 + waiters 长轮询；close 唤醒全部 waiters 防悬挂 |
| OpenHandsClient 实例 | App（无状态句柄） | 常驻持有（持续事件订阅）；状态在 engine.state 文件，任务状态每轮恢复、会话身份跨 run 复用 |
| COMMANDS 注册表 | App | 静态 Record（命令名 → handler），开闭原则 |
| 观测页静态目录（static/） | App | brain-dashboard.html（收编自壳静态目录，D2 推翻） |

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**命令** → `COMMANDS` Record 加一项（命令名 → handler，分发零改动——禁止 if/else 链）
- 新增**观测端点** → serve.ts 路由（node:http 手写 path 匹配；消费层端点复用 client 公开方法，**不碰 transport 私有**）
- 新增**subagent 端点** → serve.ts 路由（`/api/subagent/*`：start 即返 task_id=session_id / GET 查询**单次查询立即返**——plan 24 去挂起，复用 client.sessionOps 直通；定时轮询由调用方 bash 承担（监督桥 while 循环，一个监督者（steer）轮询多个执行者），**端点不实现轮询逻辑**，plan 23 + plan 24）
- 监督端点（已定）→ `POST /api/steer/check`（plan 25 从 judge 命名解耦：**steer = 监督纠偏**（本端点 + 监督桥），**judge = 验证裁决**（openhands-cli judge 命令）——两语义拆开，serve.ts 路由复用 runSubagent 骨架）
- 新增**静态资源** → `static/` 目录（观测页/未来资产；静态托管自动覆盖）
- WS 通道**不做**（观测页直连壳，浏览器 WebSocket 不受 CORS 限制）——零新依赖（node:http）

> 接口签名以 `types.ts` 为单一事实源（ServeOptions/ServeServer/CommandHandler/BufferedEvent）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 命令分发走 `COMMANDS` 注册表（开闭原则）——禁止命令名 if/else 链
2. 静态托管路径穿越防护：`normalize(staticDir) + sep` 前缀校验 + `statSync().isFile()`（防目录 EISDIR 崩进程）+ try/catch 兜 I/O
3. `SHELL_BASE_URL` 注入必须 JSON 转义 `< >`（防 `</script>` 逃逸同源 XSS）
4. limit 参数非法（NaN/负数/0）→ 显式 400，不静默降级（`parseLimit` 辅助）
5. close() 必须释放 transport 连接（`client.close()`——防 WS keep-alive 挂死事件循环）
6. 观测端点错误码 `ERR_OPENHANDS_SERVE_*` 前缀；catch 先判 `e.code` 原样透传（不吞命令侧错误码）
7. import 方向：主走 `src/openhands-client/index.ts` 门面 + 同模块子路径（trace-recorder 深 import 是既有事实——门面瘦身决策不 re-export 它）；禁止反向依赖其他模块（ESM 环消除）
8. 零新依赖（node:http 即可，不引框架）；测试友好（port 0 随机 + clientFactory 注入）

## 文档地图

- spec: `project_develop_docs/specs/modules/openhands-serve.md`（决策表/测试接缝）
- design: `project_develop_docs/designs/openhands-serve.md`（终态）
- README: `src/openhands-serve/README.md`（外部认知）
- 审查专家: `.agents/agents/openhandsserve-reviewer.md`（spec 决策表 + 已知坑）
- 测试: `src/openhands-serve/serve.test.ts`
