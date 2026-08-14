# pit87: kimi MCP server 挂载点 = 会话启动——失败必须 /new，/reload 只重载插件不动 MCP

> 创建日期: 2026-08-14 10:46
> 场景: 端到端测试前置，服务全拉起（8126 监听）、curl/官方 SDK 同参握手全通过，但 kimi 报 `MCP server "e2e" failed: fetch failed`——反复绕圈验证服务端无问题，最后才确认是会话启动时序。

## 现象

- `.kimi-code/mcp.json` 声明 e2e MCP（http://127.0.0.1:8126/mcp），服务在跑、`/mcp` 端点可达、官方 SDK 客户端完整握手（connect → 5 工具 → callTool）成功
- kimi 仍报 `MCP server "e2e" failed: fetch failed`（历史日志 08-04 起多项目反复，两种形态：fetch failed / closed unexpectedly+重连超限）
- 主 agent 一度误判为服务端问题，深挖 http-mcp.ts / kimi client-http.ts / 代理配置——全是弯路

## 根因

**kimi 的 MCP server 挂载点 = 会话启动瞬间的 `connectAll`，失败不重试、会话中无重载命令**（源码取证）：

1. `ConnectionManager.connectAll(configs)`（packages/agent-core/src/mcp/connection-manager.ts:220）只在会话启动时调用一次；`connectOne` 失败 → `entry.status = failed` 记录错误，**无自动重试**
2. `HttpMcpClient.connect()`（client-http.ts:85）握手失败即抛（`fetch failed` 是 undici 网络错误壳层，cause 才是真因）——**fetch failed = 握手瞬间服务不可达**（本案例：会话启动时 8126 未起）
3. **`/reload` 只重载插件，不重载 MCP**：`core-impl.ts:1237` 的 `/reload` → `plugins.reload()`（plugin/manager.ts:185）只重扫插件记录（records Map），MCP 连接生命周期归独立 ConnectionManager，**无 slash 命令能重新触发 connectAll**
4. 踩坑记录印证：`computer-use-arch-loop.md:41`——kimi MCP 配置来源 = 全局插件 + 工作区根 `.kimi-code/mcp.json`，**会话启动时读取**；`computer-use-cli.md:75` 的 `/reload` 针对插件资产（`/plugins install` 后重载），不是 MCP server

**判定方法**（本次绕圈教训）：服务端用官方 SDK 客户端（同 kimi 参数）握手通过 → 服务端无问题 → 失败在 kimi 会话启动时序。**不要**反复深挖服务端实现。

## 修复/处理

- 无代码修复（kimi 平台能力边界，非本项目代码问题）——正确动作 = **服务先 start（确认 8126 就绪）再 `/new` 会话**，新会话握手瞬间 8126 可达即挂载
- 顺序纪律：`service start` → 探测 8126 可连 → `/new` → e2e_* 工具可见

## 预防分流

| 层 | 措施 |
|----|------|
| 🔒 check | 已有测试防 mcp.json url 与 PORTS 漂移（service.test.ts:540，改端口时 mcp.json 静默漂移兜底） |
| 📖 workflow | **e2e-function-acceptance 模板 Step 2 前置补一条**（pit87 同源预防，与 pit80 并列）：`/new` 前先确认 e2e-mcp 服务就绪（netstat/探测 8126）——服务未起就 `/new` = 必然 fetch failed |
| 📖 本 pit | 案例留档 |

## 复用价值

- **http MCP 挂载时点 = 会话启动，失败必须重启会话（/new），不是服务端问题**——排查顺序：① 服务监听？② SDK 同参握手（客户端侧问题才深挖 kimi 源码）③ 若是会话启动时序 → 先 start 再 /new
- kimi 机制边界：`/reload`（插件）/ `/mcp-config`（配置）都不重建 MCP 连接——只有新会话触发 connectAll
- 主 agent 观测工具面（e2e-mcp http 常驻）依赖"会话启动时服务已就绪"——**服务生命周期管理必须先于会话**（service manager 是底座，MCP 挂载是消费）
