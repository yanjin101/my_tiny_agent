# FetchURL 工具 规格
> 创建日期: 2026-07-23 00:00
> 场景: 编写 FetchURL 工具规格说明

## 业务场景

mypi 目前有 `search` 工具（爬搜狗 HTML）和 `bash` 工具（可执行 curl），但没有专门获取 URL 内容的工具。
agent 查天气时，search 搜不到、bash/curl 被反爬拦截或不会跟重定向，导致 Web 内容获取能力不可靠。

需要添加一个 `fetch-url` 工具，封装 HTTP GET 请求，返回页面文本内容或 JSON。

## 约束

- **零外部依赖** — 使用 Node.js 内置 `fetch`（Node 18+ 原生支持）或 `node:http`
- **只读** — 工具声明 readOnly，scope network
- **超时保护** — 默认 15 秒超时
- **大小限制** — 响应体截断在 100KB，防止 context 撑爆
- **平台** — 跨平台

## 接口定义

```typescript
interface FetchUrlArgs {
  url: string;        // 必填，http/https URL
  timeout?: number;   // 可选，默认 15 秒
}

interface FetchUrlResult {
  content: string;    // 返回文本内容（HTML / JSON / 纯文本）
  truncated: boolean; // 是否被截断
  status: number;     // HTTP 状态码
}
```

## 成功标准

1. `fetch-url` 工具注册到 ToolRegistry，名称正确
2. 调用 `fetch-url({ url: "https://wttr.in/Zhongshan?format=j1" })` 返回 JSON 格式天气数据
3. 调用 `fetch-url({ url: "https://httpbin.org/redirect/1" })` 自动跟随重定向
4. 超时返回错误，不挂起
5. 超大数据返回截断 + truncated=true
6. 测试覆盖：正常请求、重定向、超时、非法 URL
