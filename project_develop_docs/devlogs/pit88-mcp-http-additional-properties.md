# 坑 88：MCP http 层 zod 转换丢 additionalProperties → 扁平参数全被拒

> 创建日期: 2026-08-15 22:55
> 场景: plan 66 新工具面（`{command, ...扁平参数}`）首次 e2e 实机——大脑调 `cu_observe {command:"title", hwnd:657590}` 报 "must NOT have additional property 'hwnd'"，带参命令全被拒，大脑偏离搭屏路径转去研究源码。

## 现象

- 输入：大脑经 brain-link http 8125 调 `cu_observe {command:"title", hwnd:657590}`（title 命令需 hwnd 附加参数）
- 输出：`Invalid args for tool "mcp__brain_link__cu_observe": must NOT have additional property 'hwnd'`——连续 3 次（hwnd 657590/264632 全失败）
- 无参命令正常：`{command:"status"}` / `{command:"list"}` / `{command:"size"}` / `{command:"recall"}` 全部成功
- 后果：大脑在 title 失败后转向 Read/Grep 研究 brain-link.ts 源码（试图搞清参数语义）——**偏离"搭屏"路径**，phase 停在环境准备，闭环停滞

## 根因

`src/openhands-tools/http-mcp.ts` 的 `jsonSchemaToZodShape()`：只遍历 `inputSchema.properties` 建 zod raw shape（`{command: z.any()...}`），**丢弃 `inputSchema.additionalProperties: true`**。SDK `srv.tool(name, desc, shape, cb)` 收到 raw shape 后内部转 JSON schema：

- raw shape → SDK 内部 `z.object()` **默认 strip** → tools/list 序列化出 `additionalProperties: false` → 客户端 ajv 校验**拒附加键**
- 服务端 parse 同样 strip——即使客户端放行，`hwnd` 也会被剥掉（双丢）

plan 66 设计：`{command, ...扁平参数}`——附加参数（hwnd/x/y/keys/target_hwnd）全部靠 additionalProperties 透传。单测走 stdio 虚拟流（PairIO）不经过 http 层 zod 转换，所以 plan 66 测试全绿但生产路径（service 托管 http 8125）带参全挂。

**同类风险**：e2e-mcp.ts 的 stdio 注册仍走 `tool()` + raw shape，若其 inputSchema 带 additionalProperties 会同样受限（当前 e2e_* 参数都是显式 properties，未触发）。

## 修复

`makeMcpServer` 中：`inputSchema.additionalProperties === true` 时改走 `srv.registerTool(name, {description, inputSchema: z.object(shape).passthrough()}, handle)`——

- `passthrough()`：JSON schema 序列化出 `additionalProperties: true`（客户端放行）+ 服务端 parse **保留全部键**（strip 会丢附加参数，双修）
- 必须用 `registerTool`（config 签名收 zod 实例）而非 `tool()`（旧签名只收 raw shape，传 zod 实例抛 "unrecognized object"——实测 SDK 1.30.0）
- `additionalProperties` 缺省/undefined 保持现状（raw shape + `tool()` 旧签名）

## 预防分流

- **🔒 代码（本修复）**：http-mcp 支持 additionalProperties 透传——`{command, ...扁平参数}` 工具面的前提
- **📖 agent.md 纪律（待补）**：新增 MCP 工具面扁平参数（additionalProperties）必须 http 层可用——单测走 stdio 不覆盖 http zod 转换，**改工具面后必须 curl http 全链路验证带参调用**（本次就是 e2e 实机才发现）
- **📖 案例**：e2e 发现 bug → 大脑偏离路径 → 停会话 → 修 → 重测（闭环纪律）

## 验证

- http 全链路实测：tools/list 序列化出 `additionalProperties:true`；tools/call `{command:"title", hwnd:123, x:1}` → callTool 原样收到（不丢参）；无 additionalProperties 的 cu_status 保持 `additionalProperties:false` 现状
- 服务重启后 curl：`cu_observe {command:"title", hwnd:65854}` → `title ok {...}`（不再报错）
- npm test 全绿 + check --strict 25 项通过
