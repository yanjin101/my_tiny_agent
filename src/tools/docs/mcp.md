# mcp_call — 调用 MCP server 工具

调用 MCP（Model Context Protocol）server 提供的工具。mypi 出厂预装两个 MCP server（项目内置 venv，`npm run mcp:setup` 安装）：

| server 名 | 能力 | 启动命令（venv 内） |
|-----------|------|---------------------|
| `windows` | Windows 桌面控制/检测（截图、UI 元素、应用管理） | `python.exe -m windows_mcp serve` |
| `browser` | 浏览器操作（导航、点击、提取网页） | `browser-use.exe --mcp` |

## 用法

```
mcp_call({ server: "windows", tool: "Screenshot", args: {} })
mcp_call({ server: "windows", tool: "Snapshot", args: { use_vision: true } })
mcp_call({ server: "browser", tool: "browser_navigate", args: { url: "https://example.com" } })
```

## ⚠️ 重要语义（设计决策，勿改）

- **概率性工具**：MCP 工具结果（尤其视觉/浏览器类）**不可完全信任**——检测出来最好，检测不出来无妨；agent 应结合其他证据判断，不要单凭 MCP 结果下结论
- **可选通道**：MCP 未启用/未安装时工具返回错误，**不影响主流程**——核心 agent 逻辑不依赖 MCP
- **隐私警告**：Windows-MCP 截图捕获**整个桌面**（含其他窗口内容）——敏感场景谨慎使用，优先指定目标窗口
- **按需拉起**：每次调用临时拉起 server 进程，调用完关闭——非常驻

## 配置（config.toml）

```toml
[mcp]
enabled = true

[mcp.servers.windows]
command = ".mypi/mcp/venv/Scripts/python.exe"
args = ["-m", "windows_mcp", "serve"]
enabled = true

[mcp.servers.browser]
command = ".mypi/mcp/venv/Scripts/browser-use.exe"
args = ["--mcp"]
enabled = true
```

> `command` 路径相对 mypi 项目根（或绝对路径）。换 MCP 实现只改配置，不改代码。

## 常见错误

| 错误码 | 含义 | 处理 |
|--------|------|------|
| `ERR_MCP_DISABLED` | [mcp].enabled=false | 改配置启用 |
| `ERR_MCP_SERVER_NOT_FOUND` | server 名不存在 | 检查 [mcp.servers] 键名 |
| `ERR_MCP_SERVER_DISABLED` | 该 server enabled=false | 改配置启用 |
| `ERR_MCP_SPAWN_FAILED` | 启动失败（未安装） | 运行 `npm run mcp:setup` |
| `ERR_MCP_INIT_FAILED` | 握手失败 | 检查 server 是否健康 |
| `ERR_MCP_CALL_FAILED` | 工具调用失败 | 看错误详情 |
