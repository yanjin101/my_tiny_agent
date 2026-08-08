# 🔄 规范检查引擎（built-in-cli/check）Dynamic Data Flow & State Trace Report

> 分析日期：2026-08-09
> 分析范围：`built-in-cli/check/src/runner.ts` / `config.ts` / `checkers/` / `formats/`
> 追踪场景：一次 `npm run check` 从配置加载到检查结果输出的完整调用链

---

## 1. 📦 数据载体定义 (Data Payload Specification)

```typescript
// built-in-cli/check/src/types.ts
interface Diagnostic {           // 单条诊断（核心载体）
  code: string;                  // 机器可读码（如 ROOT_DIR_UNEXPECTED）
  severity: "ok" | "info" | "warning" | "error";
  message: string;
  sourcePath?: string;
  docRef?: string;               // 规范来源文档引用
  hint?: string;                 // 结构化修复建议
}

interface CheckResult {          // 单检查项结果
  name: string;
  passed: boolean;               // 无 error 级诊断
  diagnostics: Diagnostic[];
}

interface CheckConfig {          // 配置（默认 + 项目深合并）
  projectRoot: string;
  checks: Record<string, { enabled: boolean; ... }>;  // 24 检查项开关/细则
  baseline: Record<string, string>;  // 存量债登记（key = checker/code/路径）
}
```

### 字段说明

| 字段名 | 类型 | 可变性 | 含义 |
|--------|------|--------|------|
| `Diagnostic.severity` | enum | 🔒 不可变 | error 阻断 / warning 建议 / info 提示 |
| `Diagnostic.code` | string | 🔒 不可变 | 稳定机器可读码 |
| `CheckResult.passed` | boolean | 🔒 不可变 | `diagnostics.every(d => d.severity !== "error")` |
| `CheckConfig.checks` | object | 🔒 不可变 | 配置加载后只读 |

---

## 2. 🗺️ 数据流转全景拓扑 (Data Pipeline Topology)

### 处理节点清单

| 序号 | 节点名称 | 类型 | 所在文件 | 职责 |
|------|---------|------|---------|------|
| 1 | `runChecks(options)` | Source | `runner.ts:68` | 检查入口（strict/json/root/config/checks） |
| 2 | `loadConfig()` | Filter | `config.ts:249` | 默认 + 项目 check.config.json 深合并 |
| 3 | `isCheckEnabled()` | Filter | `runner.ts:116` | checker 名 → config.checks key 映射 |
| 4 | `checker.check(rootDir, config)` | Handler | `checkers/*.ts` | 24 个检查项（读文件/扫描/正则） |
| 5 | CHECKER_CRASHED 兜底 | Filter | `runner.ts:87-97` | checker 抛错 → error 诊断（不中断整轮） |
| 6 | `formatText()` | Transformer | `formats/text.ts:25` | severity 排序 + warning 阈值提示 |
| 7 | `formatJson()` | Transformer | `formats/json.ts` | JSON 输出（Agent 解析） |
| 8 | 退出码判定 | Sink | `runner.ts:106-110` | hasErrors && strict → exit 1 |

### 流转全景图

```mermaid
sequenceDiagram
    participant B as bin/check.js
    participant R as runChecks()<br/>runner.ts:68
    participant C as loadConfig()<br/>config.ts:249
    participant E as isCheckEnabled()<br/>runner.ts:116
    participant H as checker.check()<br/>checkers/*.ts
    participant F as formatText/Json()<br/>formats/

    B->>R: {strict, json, root, checks}
    R->>C: loadConfig(root)
    C-->>R: CheckConfig（默认+项目深合并）
    loop 24 checkers（enabled + --checks 过滤）
        R->>E: isCheckEnabled(name)
        E-->>R: boolean
        R->>H: checker.check(rootDir, config)
        H-->>R: CheckResult{name, passed, diagnostics[]}
    end
    R->>F: results[] + warningThreshold
    F-->>B: 终端文本 / JSON
    R->>R: hasErrors && strict → exit 1
```

---

## 3. 🚦 状态机跃迁矩阵 (State Transition Matrix)

**本模块无状态机**——检查是一次性流水线（无跨调用状态）。唯一"状态"是结果聚合：

| 阶段 | 产出 | 含义 |
|------|------|------|
| 配置加载 | CheckConfig | 默认 + 项目合并（数组整体替换） |
| 检查执行 | CheckResult[] | 每项独立（互不干扰） |
| 结果聚合 | hasErrors | `results.some(r => r.diagnostics.some(d => d.severity === "error"))` |

---

## 4. ⚡ 变异热点与突变分析 (Mutation & Lifecycle Hotspots)

### 变异点标注

| 序号 | 位置 | 操作类型 | 修改字段 | 严重等级 | 说明 |
|------|------|---------|---------|---------|------|
| 1 | `runner.ts:85` | ✏️ Write | `results.push` | 🟢 Cold | 24 项低频追加 |
| 2 | `config.ts deepMerge` | 📋 Copy | 配置对象 | 🟢 Cold | 加载时一次深合并 |

### 生命周期终点

| 数据载体 | 释放位置 | 释放方式 | 风险 |
|---------|---------|---------|------|
| CheckConfig | runChecks 返回后 | GC | ✅ 安全 |
| CheckResult[] | 输出后 | GC | ✅ 安全 |

### 并发隐患

| 位置 | 风险描述 | 严重等级 | 建议 |
|------|---------|---------|------|
| 无 | 单进程顺序执行 | 🟢 Cold | 无并发 |

---

## 📊 总结与建议

### 数据流健康度评估

流水线单向清晰（配置 → 检查 → 输出），checker 间无依赖（各自读文件），CHECKER_CRASHED 单点隔离。

### 优化建议

1. `isCheckEnabled` 24 项 name→config key 手动映射——新增 checker 忘同步 = 静默 disabled（建议 Checker 携带 configKey）
2. 每轮全量读文件无缓存——大项目 24 checker 全量扫描可能慢（当前规模可接受）

### 关注点

- baseline"只减不增"是存量债治理契约（新增条目 = 逃逸通道）
- warning 阈值提示防累积（默认 10 条）
