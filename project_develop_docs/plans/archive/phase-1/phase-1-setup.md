# Plan: Phase 1 — Step 1-2: 项目初始化 + 配置系统
> 创建日期: 2026-07-23 00:00
> 场景: 制定 Phase 1 项目初始化与配置系统实现计划

> 关联主索引: `phase-1-index.md`

---

## Step 1: 初始化项目

- **文件**：`package.json`, `tsconfig.json`
- **改动**：创建项目骨架

```bash
mkdir -p src/tools
npm init -y
npm install typescript @types/node --save-dev
npx tsc --init --target ES2022 --module NodeNext --moduleResolution NodeNext --outDir dist --rootDir src --strict --esModuleInterop --skipLibCheck
```

`package.json`:
```json
{
  "name": "mypi",
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "npx tsx src/index.ts"
  }
}
```

- **验证**：`npx tsc --noEmit` 无报错
- **回滚**：删除 `package.json` `tsconfig.json` `node_modules/`

---

## Step 2: 配置文件 + 配置解析模块（`config.toml` + `src/config.ts` ~130 行）

参考 kimi-code 的 config.toml 体系设计：
- **内置 TOML 解析器**（零外部依赖，类似 kimi-code 的 `smol-toml` 用法）
- **snake_case ↔ camelCase 转换**（同 kimi-code `snakeToCamel`）
- **按 section 分段转换**（同 kimi-code `transformTomlData`）
- **多路径搜索**：`C:\Users\<USER>\.agent\config.toml`（优先）→ `$MYPI_CONFIG` → `./config.toml`
- **配置优先级**：环境变量 > 用户全局配置 > 项目模板 > 代码默认值
- **安全原则**：API Key 放在用户全局配置中，项目内不暴露

### 文件：`C:\Users\<USER>\.agent\config.toml`（用户全局配置，含 API Key）

```toml
default_provider = "deepseek"
default_model = "deepseek-chat"
max_rounds = 15

[providers.deepseek]
type = "openai"
api_key = "sk-your-key-here"    # ← 填入真实 Key
base_url = "https://api.deepseek.com/v1"

[loop]
max_rounds = 15
max_retries = 2
```

### 文件：`config.toml`（项目模板，不含 API Key）

```toml
default_provider = "deepseek"
default_model = "deepseek-chat"
max_rounds = 15

[providers.deepseek]
type = "openai"
api_key = ""
base_url = "https://api.deepseek.com/v1"

[providers.openai]
type = "openai"
api_key = ""
base_url = "https://api.openai.com/v1"

[models."deepseek/deepseek-chat"]
provider = "deepseek"
model = "deepseek-chat"
max_context_size = 1000000
capabilities = [ "tool_use" ]
display_name = "DeepSeek Chat"

[loop]
max_rounds = 15
max_retries = 2

[logging]
level = "info"
show_thinking = true
show_tool_calls = true
stream_output = true
```

### 文件：`src/config.ts`

**架构**（对应 kimi-code 源码位置）：

| mypi 函数/类 | kimi-code 参考 | 说明 |
|-------------|---------------|------|
| `parseToml()` | `smol-toml` (外部库) | 内置 TOML 解析器，支持基本键值/节/数组/注释 |
| `snakeToCamel()` | `toml.ts:snakeToCamel()` | TOML snake_case → TypeScript camelCase |
| `transformKeys()` | `toml.ts:transformTomlData()` | 递归转换对象所有 key |
| `extractSections()` | `toml.ts:transformTomlData()` 的 switch 模式 | 按 section 提取/转换 |
| `loadConfigFile()` | `toml.ts:readConfigFile()` | 多路径搜索 + TOML 解析 |
| `deepMerge()` | `merge.ts` | 用户配置覆盖默认值 |
| `loadConfig()` | `toml.ts:loadRuntimeConfig()` | 完整加载流程 |
| `getActiveLLMConfig()` | `resolve.ts:resolveConfigValue()` | 带优先级的解析 |
| `resolveApiKey()` | `env-model.ts:applyEnvModelConfig()` | 环境变量覆盖 API Key |

**核心逻辑**：

```typescript
// 1. 内置 TOML 解析（零外部依赖）
function parseToml(text: string): Record<string, unknown> {
  // 支持键值对、[section]、[section."key"]、注释、字符串/数字/布尔/数组
}

// 2. snake_case → camelCase（同 kimi-code）
function snakeToCamel(str: string): string { ... }
function transformKeys(obj): Record<string, unknown> { ... }

// 3. 按 section 提取（同 kimi-code transformTomlData）
function extractSections(raw): Partial<AppConfig> { ... }

// 4. 完整加载流程
export function loadConfig(): AppConfig {
  const fileConfig = loadConfigFile();       // 搜索 + 解析 TOML
  const config = deepMerge(DEFAULT, fileConfig); // 合并默认值
  // 环境变量覆盖 API Key
  for (const [name, provider] of config.providers) {
    provider.apiKey = resolveApiKey(name, provider.apiKey);
  }
  return config;
}
```

- **验证**：`npx tsc --noEmit` 无类型错误
- **验证**：创建 `config.toml`（或留空用默认值），`node -e "require('./dist/config.js').loadConfig()"` 输出正确配置
- **验证**：设环境变量 `DEEPSEEK_API_KEY=sk-test` 后运行，apiKey 被环境变量覆盖
- **回滚**：删除 `config.toml` 和 `src/config.ts`
