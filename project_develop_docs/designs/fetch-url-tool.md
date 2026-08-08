# FetchURL 工具 设计
> 创建日期: 2026-07-23 00:00
> 场景: 设计 FetchURL 工具

## 1. 架构

### 1.1 模块位置

```
src/tools/builtins/network/
├── fetch-url.ts      ← 实现（遵循 Tool<A,O> 接口）
├── fetch-url.md      ← 工具描述（给 LLM 看）
├── search.ts         ← 已有搜索工具
└── search.md
```

### 1.2 与已有模块的交互

```
fetch-url.ts
    │
    ├── 实现 Tool<FetchUrlArgs, string> 接口
    ├── 使用 Node.js 内置 fetch
    ├── 注册到 ToolRegistry（通过 src/tools/builtins/index.ts）
    └── 通过 src/index.ts 的 createTools() 集成到 Agent
```

### 1.3 数据流

```
用户 → LLM 决策调用 fetch-url
    → Agent.run() 调 ToolRegistry.execute("fetch-url", args)
    → fetch-url.ts: execute(args)
        → Node.js fetch(url, { signal: AbortSignal.timeout(timeout) })
        → 跟重定向（默认 follow = true）
        → 读响应体文本
        → 截断到 100KB
        → 返回 { data, isError }
    → Agent 拿到结果，继续 loop
```

## 2. 类型定义

```typescript
interface FetchUrlArgs {
  url: string;
  timeout?: number;  // 秒，默认 15
}
```

## 3. 核心实现

```typescript
const MAX_BODY = 100 * 1024; // 100KB

async function fetchUrl(url: string, timeoutSec: number): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutSec * 1000),
    // 默认 follow redirects
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  const reader = response.body?.getReader();
  if (!reader) return "";

  let result = "";
  const decoder = new TextDecoder();
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    result += decoder.decode(value, { stream: true });
    if (result.length > MAX_BODY) {
      truncated = true;
      break;
    }
  }

  if (truncated) {
    result = result.slice(0, MAX_BODY) + "\n\n... (响应体过长，已截断)";
  }

  return result;
}
```

## 4. 边界与依赖

| 本工具职责 | 不属于本工具的 |
|-----------|---------------|
| HTTP GET 请求 + 重定向跟随 | POST/PUT/DELETE 等请求方法 |
| 返回文本内容（HTML/JSON/纯文本） | 二进制数据处理 |
| 超时保护 + 大小截断 | Cookie/登录态管理 |
| URL 合法性校验 | DOM 解析或 XPath |

## 5. 设计原则

- **利用 Node.js 内置 fetch**（Node 18+），不引入 axios/node-fetch 等依赖
- **流式读取**响应体，边读边截断，避免大响应体撑爆内存
- **声明 readOnly + scope:network**，让框架知道这是只读网络操作
- 工具描述写清楚支持什么格式的 URL，引导 LLM 正确使用

## 6. 错误处理

```typescript
type FetchUrlError =
  | { code: "ERR_FETCH_INVALID_URL"; message: string }
  | { code: "ERR_FETCH_TIMEOUT"; message: string }
  | { code: "ERR_FETCH_HTTP_STATUS"; message: string; status: number }
  | { code: "ERR_FETCH_NETWORK"; message: string };
```
