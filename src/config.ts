/**
 * mypi 配置系统
 *
 * 参考 kimi-code 的 config.toml 体系设计：
 * - smol-toml 风格 TOML 解析（内置实现，零外部依赖）
 * - snake_case ↔ camelCase 转换（kimi-code snakeToCamel 模式）
 * - 按 section 分段转换/校验（kimi-code transformTomlData 模式）
 * - 配置优先级：环境变量 > 配置文件 > 代码默认值（kimi-code resolveConfigValue 模式）
 * - 多路径搜索：$MYPI_CONFIG → ~/.agent/config.toml → ./config.toml（首个存在即用）
 *
 * 配置示例见 config.toml
 */

import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// =============================================================================
// 内置 TOML 解析器（零外部依赖）
//
// 支持 TOML v0.4.0 子集：
// - 键值对: key = "string" / key = 123 / key = true / key = [a, b]
// - 节: [section] / [section."nested key"]
// - 注释: #
// - 多行基本字符串
// =============================================================================

export function parseToml(text: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  let currentSection = result;

  const lines = text.split("\n");

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();

    // 跳过空行和注释
    if (line.length === 0 || line.startsWith("#")) continue;

    // 处理 section 头: [section] 或 [section."key"] 或 [section.key]
    if (line.startsWith("[")) {
      const sectionMatch = line.match(/^\[(.+?)\]$/);
      if (!sectionMatch) {
        console.warn(`[toml] 第 ${i + 1} 行: 无法解析节头 "${line}"`);
        continue;
      }
      const rawKey = sectionMatch[1];
      // 支持 [providers.deepseek] / [models."deepseek/deepseek-chat"]
      // 注意：引导内的点不是分隔符（如 qwen2.5）
      const parts: string[] = [];
      let buf = "";
      let inQuote = false;
      for (const ch of rawKey) {
        if (ch === '"') { inQuote = !inQuote; continue; }
        if (ch === "." && !inQuote) { parts.push(buf); buf = ""; continue; }
        buf += ch;
      }
      if (buf) parts.push(buf);
      currentSection = result;
      for (const key of parts) {
        if (!currentSection[key] || typeof currentSection[key] !== "object" || Array.isArray(currentSection[key])) {
          currentSection[key] = {};
        }
        currentSection = currentSection[key] as Record<string, unknown>;
      }
      continue;
    }

    // 处理键值对: key = value
    const kvMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.*)$/);
    if (!kvMatch) {
      console.warn(`[toml] 第 ${i + 1} 行: 无法解析 "${line}"`);
      continue;
    }

    const key = kvMatch[1];
    const valueStr = kvMatch[2].trim();

    // 多行基本字符串 """..."""
    if (valueStr.startsWith('"""')) {
      const closing = '"""';
      let fullValue = valueStr.slice(3);
      // 跳过开头的换行
      if (fullValue.startsWith("\n")) fullValue = fullValue.slice(1);

      while (!fullValue.includes(closing) && i + 1 < lines.length) {
        i++;
        fullValue += "\n" + lines[i];
      }
      const endIndex = fullValue.lastIndexOf(closing);
      currentSection[key] = fullValue.slice(0, endIndex);
      continue;
    }

    currentSection[key] = parseTomlValue(valueStr);
  }

  return result;
}

function parseTomlValue(value: string): unknown {
  value = value.trim();

  // 字符串 (双引号)
  if (value.startsWith('"')) {
    const match = value.match(/^"(.*)"$/s);
    if (match) return match[1];
    return value;
  }

  // 布尔值
  if (value === "true") return true;
  if (value === "false") return false;

  // 数组
  if (value.startsWith("[")) {
    const inner = value.slice(1, value.lastIndexOf("]")).trim();
    if (inner.length === 0) return [];
    return inner.split(",").map((item) => parseTomlValue(item.trim()));
  }

  // 数字
  const num = Number(value);
  if (!Number.isNaN(num)) return num;

  return value;
}

// =============================================================================
// snake_case → camelCase 转换（同 kimi-code snakeToCamel）
// =============================================================================

function snakeToCamel(str: string): string {
  return str.replaceAll(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function transformKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const camelKey = snakeToCamel(key);
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[camelKey] = transformKeys(value as Record<string, unknown>);
    } else {
      result[camelKey] = value;
    }
  }
  return result;
}

// =============================================================================
// 类型定义
// =============================================================================

export interface ProviderConfig {
  type: string;
  apiKey: string;
  baseUrl: string;
}

export interface ModelConfig {
  provider: string;
  model: string;
  maxContextSize: number;
  maxOutputSize: number;
  capabilities: string[];
  displayName: string;
  reasoningKey?: string;
  thinkingEnabled?: boolean;
}

export interface LoopConfig {
  maxRounds: number;
  maxRetries: number;
  reservedContextSize: number;
}

export interface LoggingConfig {
  level: string;
  showThinking: boolean;
  showToolCalls: boolean;
  streamOutput: boolean;
}

export interface AppConfig {
  defaultProvider: string;
  defaultModel: string;
  maxRounds: number;
  providers: Record<string, ProviderConfig>;
  models: Record<string, ModelConfig>;
  loop: LoopConfig;
  logging: LoggingConfig;
  /** [mcp] 节原始结构（MCP 客户端消费，见 tools/builtins/mcp/config.ts） */
  mcp?: Record<string, unknown>;
}

// =============================================================================
// 默认值（同 kimi-code getDefaultConfig）
// =============================================================================

const DEFAULT_CONFIG: AppConfig = {
  defaultProvider: "deepseek",
  defaultModel: "deepseek-v4-flash",
  maxRounds: 15,
  mcp: undefined,
  providers: {
    deepseek: { type: "openai", apiKey: "", baseUrl: "https://api.deepseek.com" },
    openai: { type: "openai", apiKey: "", baseUrl: "https://api.openai.com/v1" },
    ollama: { type: "openai", apiKey: "ollama", baseUrl: "http://localhost:11434/v1" },
  },
  models: {
    "deepseek/deepseek-v4-flash": {
      provider: "deepseek", model: "deepseek-v4-flash",
      maxContextSize: 1000000, maxOutputSize: 8192,
      capabilities: ["tool_use", "thinking"], displayName: "DeepSeek V4 Flash",
    },
    "deepseek/deepseek-v4-pro": {
      provider: "deepseek", model: "deepseek-v4-pro",
      maxContextSize: 1000000, maxOutputSize: 8192,
      capabilities: ["tool_use", "thinking"], displayName: "DeepSeek V4 Pro",
    },
  },
  loop: { maxRounds: 15, maxRetries: 2, reservedContextSize: 4000 },
  logging: { level: "info", showThinking: true, showToolCalls: true, streamOutput: true },
};

// =============================================================================
// 配置加载器
// =============================================================================

function resolveApiKey(providerName: string, configKey: string): string {
  // 优先级: env var > config file value
  const envVar = `${providerName.toUpperCase()}_API_KEY`;
  const envValue = process.env[envVar];
  if (envValue) return envValue;
  return configKey || "";
}

function getConfigPaths(): string[] {
  const paths: string[] = [];
  // 1. 环境变量指定（最高优先，用户自定义位置）
  if (process.env["MYPI_CONFIG"]) paths.push(process.env["MYPI_CONFIG"]);
  // 2. 用户全局配置（统一位置，API Key 放这里，不暴露在项目中）——平台自适应：~/.agent/config.toml
  paths.push(join(homedir(), ".agent", "config.toml"));
  // 3. 项目模板（不含 API Key，仅格式参考）
  paths.push(join(process.cwd(), "config.toml"));
  return paths;
}

/** 从 TOML raw 数据提取并转换各 section（同 kimi-code transformTomlData 模式） */
function extractSections(raw: Record<string, unknown>): Partial<AppConfig> {
  const result: Partial<AppConfig> & Record<string, unknown> = {};

  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case "default_provider": result.defaultProvider = value as string; break;
      case "default_model": result.defaultModel = value as string; break;
      case "max_rounds": result.maxRounds = value as number; break;
      case "providers":
        if (typeof value === "object" && value !== null) {
          result.providers = transformKeys(value as Record<string, unknown>) as Record<string, ProviderConfig>;
        }
        break;
      case "models":
        if (typeof value === "object" && value !== null) {
          result.models = transformKeys(value as Record<string, unknown>) as Record<string, ModelConfig>;
        }
        break;
      case "loop":
        if (typeof value === "object" && value !== null) {
          result.loop = transformKeys(value as Record<string, unknown>) as unknown as LoopConfig;
        }
        break;
      case "logging":
        if (typeof value === "object" && value !== null) {
          result.logging = transformKeys(value as Record<string, unknown>) as unknown as LoggingConfig;
        }
        break;
      case "mcp":
        // [mcp] 节原样透传（parseMcpConfig 消费；保留嵌套结构，不做 key 转换）
        if (typeof value === "object" && value !== null) {
          result.mcp = value as Record<string, unknown>;
        }
        break;
    }
  }

  return result;
}

function loadConfigFile(): Partial<AppConfig> {
  for (const configPath of getConfigPaths()) {
    if (existsSync(configPath)) {
      try {
        const text = readFileSync(configPath, "utf-8").trim();
        if (text.length === 0) continue; // 空文件用默认值

        const parsed = parseToml(text);
        const extracted = extractSections(parsed);

        return extracted;
      } catch (err) {
        console.warn(`[config] ⚠️ 配置文件解析失败: ${configPath}`);
        console.warn(`  ${err instanceof Error ? err.message : String(err)}`);
        // 继续尝试下一个路径
      }
    }
  }
  return {};
}

function deepMerge(base: AppConfig, override: Partial<AppConfig>): AppConfig {
  const result = { ...base } as Record<string, unknown>;

  for (const [key, value] of Object.entries(override)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const baseValue = base[key as keyof AppConfig];
      if (baseValue && typeof baseValue === "object" && !Array.isArray(baseValue)) {
        result[key] = { ...(baseValue as Record<string, unknown>), ...(value as Record<string, unknown>) };
      } else {
        result[key] = value;
      }
    } else if (value !== undefined) {
      result[key] = value;
    }
  }

  return result as unknown as AppConfig;
}

// =============================================================================
// 公开 API
// =============================================================================

/**
 * 加载完整配置（同 kimi-code loadRuntimeConfig 模式）
 *
 * 1. 搜索多路径 TOML 文件，解析并提取 sections
 * 2. 合并默认值（用户配置覆盖默认）
 * 3. 环境变量覆盖 API Key（同 kimi-code applyEnvModelConfig 模式）
 * 4. 校验当前模型和 provider 的有效性
 */
export function loadConfig(): AppConfig {
  const fileConfig = loadConfigFile();
  const config = deepMerge(DEFAULT_CONFIG, fileConfig);

  // 环境变量覆盖 API Key
  for (const [name, provider] of Object.entries(config.providers)) {
    provider.apiKey = resolveApiKey(name, provider.apiKey);
  }

  // 校验当前 model
  const modelKey = config.defaultModel.includes("/")
    ? config.defaultModel
    : `${config.defaultProvider}/${config.defaultModel}`;

  const modelConfig = config.models[modelKey];
  if (!modelConfig) {
    const available = Object.keys(config.models);
    console.warn(
      `[config] ⚠️ 模型 "${modelKey}" 未定义（可用: ${available.join(", ") || "无"}）`
    );
  }

  // 校验 API Key
  const activeProvider = modelConfig?.provider || config.defaultProvider;
  const providerConfig = config.providers[activeProvider];
  if (providerConfig && !providerConfig.apiKey) {
    console.warn(
      `[config] ⚠️ Provider "${activeProvider}" 未配置 API Key\n` +
      `   请在 config.toml 中设置，或通过环境变量 ${activeProvider.toUpperCase()}_API_KEY 设置`
    );
  }

  return config;
}

/**
 * 获取当前生效的 LLM 连接参数（同 kimi-code resolveConfigValue 优先级模式）
 */
export function getActiveLLMConfig(config: AppConfig): {
  apiKey: string;
  baseUrl: string;
  model: string;
  provider: string;
  thinking?: boolean;
  reasoningEffort?: "high" | "max";
} {
  const modelKey = config.defaultModel.includes("/")
    ? config.defaultModel
    : `${config.defaultProvider}/${config.defaultModel}`;

  const modelConfig = config.models[modelKey];
  const fallbackUrl = "https://api.deepseek.com";

  if (!modelConfig) {
    return {
      apiKey: config.providers[config.defaultProvider]?.apiKey || "",
      baseUrl: config.providers[config.defaultProvider]?.baseUrl || fallbackUrl,
      model: config.defaultModel,
      provider: config.defaultProvider,
    };
  }

  const providerConfig = config.providers[modelConfig.provider];
  const supportsThinking = modelConfig.capabilities?.includes("thinking");
  return {
    apiKey: providerConfig?.apiKey || "",
    baseUrl: providerConfig?.baseUrl || fallbackUrl,
    model: modelConfig.model,
    provider: modelConfig.provider,
    thinking: modelConfig.thinkingEnabled ?? supportsThinking,
    reasoningEffort: "high",
  };
}
