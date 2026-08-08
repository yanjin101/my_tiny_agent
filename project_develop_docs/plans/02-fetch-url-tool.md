# Plan: 01-添加 FetchURL 工具
> 创建日期: 2026-07-23 00:00
> 场景: 制定 FetchURL 工具添加计划

> 状态：待实施

## 变更范围

### 新增文件
| 文件 | 内容 |
|------|------|
| `src/tools/builtins/network/fetch-url.ts` | FetchURL 工具实现 |
| `src/tools/builtins/network/fetch-url.md` | 工具描述文档 |
| `src/tools/docs/fetch-url.md` | 工具用法说明 |

### 修改文件
| 文件 | 改动 |
|------|------|
| `src/tools/builtins/index.ts` | 添加 `fetch-url` 的 export |
| `src/index.ts` | createTools() 中注册 fetchUrlTool |

### 不改动
- `package.json` — 零外部依赖，使用 Node.js 内置 fetch
- `tsconfig.json` — 不需要修改

## 分步执行

### Step 1: 创建 src/tools/builtins/network/fetch-url.md

```markdown
# fetch-url — 获取 URL 内容

向指定 URL 发送 HTTP GET 请求，返回页面文本内容。

适用场景：
- 获取 JSON API 数据（如天气、股票、汇率）
- 抓取网页 HTML 内容
- 调用 HTTP API

不支持：
- 需要登录或 Cookie 的页面
- 大文件下载（超过 100KB 会被截断）
- POST/PUT/DELETE 请求
```

### Step 2: 创建 src/tools/builtins/network/fetch-url.ts

```typescript
import type { Tool } from "../../types/tool.ts";
import desc from "./fetch-url.md?raw";

const MAX_BODY = 100 * 1024;

interface FetchUrlArgs {
  url: string;
  timeout?: number;
}

export const fetchUrlTool: Tool<FetchUrlArgs, string> = {
  name: "fetch-url",
  description: desc,
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "要获取的完整 URL（http/https）" },
      timeout: { type: "number", description: "超时秒数，默认 15", default: 15 },
    },
    required: ["url"],
  },
  capabilities: { readOnly: true, scope: "network", latency: "slow" },
  async execute(args) {
    const url = args.url?.trim();
    if (!url) return { data: "错误：url 不能为空", isError: true };
    try { new URL(url); } catch {
      return { data: `错误：无效 URL "${url}"`, isError: true };
    }

    const timeoutSec = (args.timeout ?? 15) * 1000;

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(timeoutSec),
      });

      if (!response.ok) {
        return {
          data: `HTTP ${response.status}: ${response.statusText}`,
          isError: true,
        };
      }

      const reader = response.body?.getReader();
      if (!reader) return { data: "", isError: false };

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

      return { data: result, isError: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("timed out") || msg.includes("Timeout")) {
        return { data: `错误：请求超时（${args.timeout ?? 15}秒）`, isError: true };
      }
      return { data: `错误：请求失败 - ${msg}`, isError: true };
    }
  },
};
```

### Step 3: 更新 src/tools/builtins/index.ts

添加一行：
```typescript
export { fetchUrlTool } from "./network/fetch-url.ts";
```

### Step 4: 更新 src/index.ts

在 createTools() 中添加注册：
```typescript
import { ..., fetchUrlTool } from "./tools/index.ts";
registry.register(toToolDyn(fetchUrlTool));
```

### Step 5: 创建测试

在 `test/tools.test.ts` 中添加 fetch-url 测试：
- 正常请求（fetch wttr.in）
- 非法 URL
- 超时场景

### Step 6: 验证

- [ ] `npm run typecheck` 通过
- [ ] `npm test` 全部通过
- [ ] 手动测试：`fetch-url({ url: "https://wttr.in/Zhongshan?format=j1" })` 返回 JSON
