// =============================================================================
// 可移植 check — 配置类型与加载
// 引擎内置可移植默认（default-config.json，全 disabled 兜底）+ 项目配置（--config / 项目根 check.config.json）深合并
// =============================================================================

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// ---- 配置类型 ----

export interface CheckConfig {
  projectRoot: string;
  dirs: {
    source: string;
    docs: string;
    hooks: string;
    tools: string;
  };
  /** warning 阈值：超过该数量时输出提示（warning 累积难以溯源修复，且消耗 token） */
  warningThreshold: number;
  checks: {
    rootDirectory: {
      enabled: boolean;
      allowedFiles: string[];
      allowedDirs: string[];
    };
    moduleStructure: {
      enabled: boolean;
      requireTypes: boolean;
      requireReadme: boolean;
      /** 每个 src/ 模块必须有 agent.md（模块 AI 开发指南，进模块先读） */
      requireAgentMd: boolean;
      /** 每个 src/ 模块必须有 devlog.md（模块过程记忆——决策/坑/演进/未决，四种 md 定位） */
      requireDevlog: boolean;
      skipModules: string[];
      /** 模块名必须在 spec 有用户讨论的定义（用户拍板）：src/{module}/ 必须对应 {specDir}/{module}.md */
      requireSpec: boolean;
      /** spec 文件目录（相对 root）——默认 project_develop_docs/specs/modules */
      specDir: string;
      /** spec 决策表须含用户拍板引用（"用户"字样）——防无中生有 */
      requireUserDecision: boolean;
    };
    agentMdRules: {
      enabled: boolean;
      /** agent.md 行数上限（浓缩 = 价值；超长 = 没提炼） */
      maxLines: number;
      /** 热路径规则条数上限（复用坑记录分流防膨胀纪律） */
      maxRules: number;
      /** 扫描目录（相对 root，递归 .md；默认 src/ 各模块 agent.md） */
      dirs: string[];
      severity: "error" | "warning";
    };
    hooksStructure: {
      enabled: boolean;
      requireHookMd: boolean;
    };
    toolNaming: {
      enabled: boolean;
      pattern: string;
      excludedFiles: string[];
      excludedDirs: string[];
    };
    docCompleteness: {
      enabled: boolean;
      requireScene: boolean;
      dateFormat: string;
      skipDirs: string[];
      skipFiles: string[];
    };
    pitfallPreventionSplit: {
      enabled: boolean;
      /** 坑记录目录（相对 root），递归扫描文件名含 pitfall 的 .md */
      dirs: string[];
      /** 是否要求预防字段有分流去向标注（🔒/📖/案例） */
      requireSplitMark: boolean;
    };
    analysisPending: {
      enabled: boolean;
      /** 待外部主体分析登记文件（相对 root）——含 🔲 待分析 → info hint */
      files: string[];
    };
    projectNameConsistency: {
      enabled: boolean;
      /** 期望的项目名（提示用，如 my_tiny_agent） */
      expectedName: string;
      /** legacy 名（原项目名，如 mypi——大小写不敏感匹配） */
      legacyName: string;
      /** 扫描目标（相对 root）：目录递归 .md / 文件直收 */
      files: string[];
      /** 行级豁免模式（正则）：含则跳过该行（参考源标注/包名/目录名/参考源上下文） */
      ignorePatterns: string[];
      severity: "error" | "warning";
    };
    workflowCompleteness: {
      enabled: boolean;
      skipModules: string[];
      requireSpec: boolean;
      requireDesign: boolean;
      requirePlan: boolean;
      checkOrder: boolean;
    };
    moduleBoundaries: {
      enabled: boolean;
      rules: {
        from: string;
        to: string;
        reason: string;
      }[];
    };
    treeConsistency: {
      enabled: boolean;
      files: string[];
      requiredPaths: string[];
      ignorePaths: string[];
      severity: "error" | "warning";
    };
    docReferenceFreshness: {
      enabled: boolean;
      files: string[];
      rootPrefixes: string[];
      ignorePatterns: string[];
      severity: "error" | "warning";
      codeRefs: {
        enabled: boolean;
        /** 提取合法诊断码的源码目录（递归扫 .ts） */
        sources: string[];
      };
    };
    rules: {
      enabled: boolean;
      items: import("./checkers/rules.ts").RuleInstance[];
    };
    planStatusConsistency: {
      enabled: boolean;
      plansDir: string;
      rootPrefixes: string[];
      ignorePatterns: string[];
      severity: "error" | "warning";
    };
    planTicketClosure: {
      enabled: boolean;
      plansDir: string;
      ignorePatterns: string[];
      severity: "error" | "warning";
    };
    cliContract: {
      enabled: boolean;
      clis: Array<{ exe: string; args?: string[] }>;
      severity: "error" | "warning";
    };
    docOrder: {
      enabled: boolean;
      specsDir: string;
      designsDir: string;
      plansDir: string;
    };
    linkAnchor: {
      enabled: boolean;
      dirs: string[];
      severity: "error" | "warning";
    };
    termConsistency: {
      enabled: boolean;
      /** 术语表路径（相对项目根，受控词表单一事实源） */
      terminologyFile: string;
      /** 扫描目标（相对项目根的目录或文件） */
      scanTargets: string[];
      /** 豁免文件（相对项目根，如术语表自身——其禁用词列本身就是词） */
      ignoreFiles: string[];
      severity: "error" | "warning";
    };
    enumDocCoverage: {
      enabled: boolean;
      severity: "error" | "warning";
      /** 枚举 → 文档覆盖声明（代码定义是事实源，文档必须说明每个值） */
      items: {
        /** 源文件（相对项目根，含 `export type X = "a" | ...`） */
        source: string;
        /** 联合类型名 */
        typeName: string;
        /** 说明文档（相对项目根，须以引号/反引号包裹形式出现每个值） */
        docs: string[];
      }[];
    };
    docFlowDiagram: {
      enabled: boolean;
      severity: "error" | "warning";
      /** 扫描的 README 文件（相对项目根，支持 glob 由 runner 展开？此处为显式列表/通配由 checker 处理） */
      files: string[];
    };
    removedSymbols: {
      enabled: boolean;
      severity: "error" | "warning";
      /** 扫描根（相对项目根，递归）；豁免 project_develop_docs 等历史文档区 */
      roots: string[];
      /** 已删除符号声明：pattern（正则字符串）+ replacement（替代说明） */
      items: { pattern: string; replacement?: string }[];
    };
    gitVersioned: {
      enabled: boolean;
      severity: "error" | "warning";
      /** 是否检测工作区未提交变更（warning 提示提交；git 是"本轮改了什么"的单一事实源） */
      checkUncommitted: boolean;
      /** 变更列表最多展示条数 */
      maxShown: number;
    };
    computerUseHint: {
      enabled: boolean;
      /** 固定 info（概率性检测：提示不阻断、可忽略） */
      severity: "info";
      /** 扫描目标（相对项目根；目录递归 .md / glob / 文件直收） */
      files: string[];
      /** 时间窗口（小时）：文件 mtime 在窗口内（刚改的）才提示，过时信息静默 */
      freshWindowHours: number;
    };
    noUserPath: {
      enabled: boolean;
      /** 文档扫描目标（相对项目根）：目录递归 .md；文件直收（如 README.md） */
      dirs: string[];
      /** 代码扫描目标（相对项目根）：目录递归代码文件（扩展名见 codeExtensions）；文件直收 */
      codeDirs: string[];
      /** 代码文件扩展名（含点，如 ".ts"）；扫描 codeDirs 时命中这些扩展名的文件（测试文件 *.test.* 自动跳过） */
      codeExtensions: string[];
      /** 豁免目录（相对项目根前缀匹配，如 archive/audits 历史快照不追改） */
      excludeDirs: string[];
      /** 豁免文件（相对项目根，如规则自述文档——其示例本身就是违规形态） */
      ignoreFiles: string[];
      /** 豁免行（行包含任一模式字符串则跳过，如系统路径 C:\Windows 说明行） */
      ignorePatterns: string[];
      severity: "error" | "warning";
    };
    noProcessTimestamp: {
      enabled: boolean;
      /** 扫描目标（相对项目根）：目录递归 / 文件直收 */
      files: string[];
      /** 文件扩展名（含点）；命中这些扩展名的文件才检查（.md 文档 + 代码文件） */
      extensions: string[];
      /** 豁免文件（相对项目根，如介绍文件 README.md——其日期是版本/历史说明） */
      ignoreFiles: string[];
      /** 豁免目录（相对项目根前缀匹配） */
      excludeDirs: string[];
      /** 豁免行（行包含任一模式字符串则跳过，如参考源标注/文档头部创建日期） */
      ignorePatterns: string[];
      /** 时间戳正则（日期模式，如 \\d{4}-\\d{2}-\\d{2}） */
      datePattern: string;
      severity: "error" | "warning";
    };
  };
  /**
   * Baseline（存量违规登记）— key = `<checker>/<code>/<类型>/<module>`，
   * value = 原因说明。登记在案的违规降级为 warning；未登记的同类违规升级为 error。
   * 契约：baseline 只减不增（修掉后应删除条目）。
   */
  baseline: Record<string, string>;
}

// ---- 默认配置（内置） ----

function loadDefaultConfig(): CheckConfig {
  const raw = readFileSync(join(import.meta.dirname, "..", "default-config.json"), "utf-8");
  const json = JSON.parse(raw) as Omit<CheckConfig, "projectRoot">;
  return { projectRoot: ".", ...json };
}

// ---- 深合并工具 ----

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 深度合并：src 覆盖 base，数组整体替换 */
function deepMerge(base: unknown, src: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(src)) {
    const result: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(src)) {
      result[key] = deepMerge(base[key], value);
    }
    return result;
  }
  return src;
}

// ---- 配置加载 ----

export interface LoadConfigOptions {
  /** 项目根目录（默认 process.cwd()） */
  root?: string;
  /** 显式配置文件路径 */
  config?: string;
}

const CONFIG_FILE_NAMES = ["check.config.json", ".checkrc.json"];

/**
 * 加载配置：默认配置 → 项目配置文件（深合并）。
 */
export function loadConfig(options: LoadConfigOptions = {}): CheckConfig {
  const projectRoot = options.root ?? process.cwd();
  const defaults = loadDefaultConfig();

  // 找配置文件
  let configPath: string | undefined = options.config;
  if (!configPath) {
    configPath = CONFIG_FILE_NAMES.map((n) => join(projectRoot, n)).find((p) => existsSync(p));
  }

  if (!configPath || !existsSync(configPath)) {
    return { ...defaults, projectRoot };
  }

  const raw = readFileSync(configPath, "utf-8");
  const json = JSON.parse(raw) as Partial<CheckConfig>;

  const merged = deepMerge(defaults, json) as CheckConfig;
  return { ...merged, projectRoot };
}
