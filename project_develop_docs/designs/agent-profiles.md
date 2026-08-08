# Agent Profiles 设计
> 创建日期: 2026-07-27 00:00
> 场景: 设计 Agent Profiles 角色定义与能力模式

## 1. 架构

### 1.1 模块位置

```
src/agent-profiles/
├── types.ts              ← 核心类型（RawRole, ResolvedProfile, CapabilityMode）
├── capabilities.ts       ← 4 种能力模式 → 工具白名单映射
├── loader.ts             ← YAML 解析 + base 合并 + capability 展开
├── index.ts              ← 公开 API
└── agent-profiles.test.ts ← 测试
```

### 1.2 与已有模块的交互

```
profiles/base.yaml + profiles/roles/*.yaml
    │
    ▼
src/agent-profiles/loader.ts
    │
    ▼
ResolvedProfile { name, tools, systemPrompt, capability }
    │
    ├── ▶ AI Agent 消费层
    │      我读取 tools 和 systemPrompt
    │      → 判断当前运行环境（kimi-code / 其他）
    │      → 映射到可用的实例化方式
    │      → 注入约束，创建临时子 agent
    │
    └── ▶ mypi Agent 类
           new Agent({ systemPrompt, tools })
           → 直接实例化，tools 在 ToolRegistry 中过滤
```

**关键约束：profile 不知道也不会假设它跑在什么环境上。**

### 1.3 Capability → 实例化映射（参考）

消费方（AI Agent）在当前运行环境中将 capability 映射到可用的实例化方式。
以下是以 kimi-code 为例的映射关系：

| Capability | 映射到 kimi-code | 原因 |
|-----------|-----------------|------|
| `read-only` | `subagent_type="explore"` | explore 纯只读，匹配 |
| `read-write` | `subagent_type="coder"` | coder 全权限，通过 roleAdditional 限制"只改文档不改代码" |
| `execute` | `subagent_type="explore"` | explore 有 Bash 无 Write/Edit，匹配 |
| `full` | `subagent_type="coder"` | coder 全权限，匹配 |

**这个映射不是代码，是当前环境的实情记录。环境变了映射关系就变。**

### 1.3 数据流

```
YAML 文件 → 简易 YAML 解析器 → RawRole 结构
    │                                    │
    │                                     → toRawRole() 校验必填字段
    │                                         │
    ▼                                         ▼
base.yaml 的 roleAdditional        ↓  能力模式展开
    │                             │
    └────────────────────────→  合并
                                    │
                                    ▼
                              ResolvedProfile
```

## 2. 类型定义

```typescript
// 能力模式
type CapabilityMode = "read-only" | "read-write" | "execute" | "full";

// YAML 文件的原始结构
interface RawRole {
  name: string;
  extends?: string;
  description: string;
  capability: CapabilityMode;
  whenToUse?: string;
  promptVars?: { roleAdditional?: string };
}

// 解析完成的结构
interface ResolvedProfile {
  name: string;
  description: string;
  capability: CapabilityMode;
  tools: string[];             // 展开后的工具白名单
  systemPrompt: string;        // base + role 合并后的完整提示
  whenToUse: string;
}
```

## 3. 核心流程

### 3.1 YAML 解析

实现简易 YAML 解析器，支持本项目 YAML 的子集：
- `key: value` 键值对
- 2 空格缩进嵌套
- `|` 字面块标量（保留换行）
- `>` 折叠块标量（换行转空格）
- `#` 行注释跳过
- `- ` 列表项

### 3.2 继承合并

```
base.yaml（约束通用，无 capability）
    └── roles/researcher.yaml（extends: base）
            → 合并 promptVars.roleAdditional
            → researcher 无需再写通用约束
```

### 3.3 Capability 展开

```
read-write → [Read, Write, Edit, Grep, Glob, WebSearch, FetchURL, Bash, TaskList, TodoList]
```

每种模式映射到固定的工具白名单，记录在 `capabilities.ts` 中。

## 4. 边界与依赖

| 本模块职责 | 不属于本模块的 |
|-----------|---------------|
| 解析 YAML 为 RawRole | Agent 实例化（new Agent 或 kimi-code Agent tool） |
| 合并 base + role 的 roleAdditional | 运行时的 agent 生命周期管理 |
| capability → 工具白名单展开 | Hook 绑定和执行 |
| 提供按名称查找 profile | 子 agent 创建后的通信和结果回收 |

## 5. 设计原则

### 5.1 零外部依赖

YAML 解析器内置实现，不引入 js-yaml 等 npm 包。（和 config.ts 的 TOML 解析器同级）

### 5.2 只加载不创建

本模块产出结构化数据，不负责 agent 实例化。两种使用方式（我手动注+ kimi-code 的 Agent tool、mypi 的 Agent 类）各自消费这个数据结构。

### 5.3 先 metadata 后代码

profiles/ 的 YAML 文件定义元数据，src/agent-profiles/ 的代码加载元数据。元数据和代码分离，加新角色只需要新建 YAML 文件，不改代码。

## 6. 错误处理

```typescript
type ProfileError =
  | { code: "ERR_PROFILE_PARSE"; message: string; file: string }
  | { code: "ERR_PROFILE_MISSING_FIELD"; message: string; file: string }
  | { code: "ERR_PROFILE_INVALID_CAPABILITY"; message: string; file: string };
```
