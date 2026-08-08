# Profile 系统 — Agent 元数据定义

## 定位

`profiles/` 是 **Agent 元数据目录**，不是可执行代码，也不是文档。

```
profiles/（YAML 元数据）
    │
    ▼  src/agent-profiles/（代码加载层）
    │
    ├── ResolvedProfile { name, systemPrompt, tools, hooks }
    │
    ├── ▶ Agent 类（mypi 自有的 Agent 运行时）
    │     new Agent(config) —— 直接实例化
    │
    └── ▶ Agent tool（kimi-code 提供）
          我读 profile → 调 Agent(subagent_type=..., prompt=...) 
          —— 带上约束传给子 agent
```

**一句话：profile 定义"什么样的 agent 做什么事"，代码加载它，按需实例化临时子 agent。**

## 架构

角色（业务职责）和权限（工具集）解耦：

```
Role（做什么）  +  Capability（用什么工具）  =  AgentProfile
     │                       │
  roles/*.yaml           内置常量（4 种模式）
```

### 内置 Capability 模式

| 模式 | 工具集 | 适用角色 |
|------|--------|---------|
| `read-only` | Read, Grep, Glob, WebSearch, FetchURL, TaskList, TodoList | 纯信息搜集 |
| `read-write` | + Write, Edit, Bash | 写文档不改代码（researcher, spec-writer, designer） |
| `execute` | + Bash（无 Write/Edit） | 跑测试不改代码（verifier） |
| `full` | + Write, Edit, Bash, Agent, AgentSwarm | 全权限（implementer） |

### 角色列表

| 角色 | Capability | 业务职责 |
|------|-----------|---------|
| `researcher` | read-write | 技术调研、源码阅读、竞品分析 |
| `spec-writer` | read-write | 编写和维护功能规范文档 |
| `designer` | read-write | 架构设计、设计决策记录 |
| `implementer` | full | 代码实现、更新文档、运行测试 |
| `verifier` | execute | 运行测试、回归检查 |

## 文件结构

```
profiles/
├── base.yaml              ← 通用约束（所有角色继承）
├── README.md              ← 本文档
└── roles/
    ├── researcher.yaml
    ├── spec-writer.yaml
    ├── designer.yaml
    ├── implementer.yaml
    └── verifier.yaml
```

## 角色定义格式

```yaml
name: <角色名>
extends: base               # 继承基础约束
description: "<一句话描述>"
capability: <模式名>        # 内置：read-only / read-write / execute / full
whenToUse: >-               # 什么场景选此角色
  适合：
  - xxx
  不适合：
  - yyy
promptVars:
  roleAdditional: |         # 注入 system prompt 的行为约束
    你是 mypi 项目的 xxx。
    ## 职责
    ## 约束
    ## 自检清单
```

## 加载流程

```
profiles/roles/researcher.yaml
    │
    ├── 1. 加载 YAML → 解析 name / extends / capability / roleAdditional
    ├── 2. 合并 base.yaml（extends 继承链）
    ├── 3. capability → 工具白名单（内置常量表）
    │
    ▼
  ResolvedProfile
    ├── name: "researcher"
    ├── systemPrompt: "你是 mypi 项目的调研员。..."
    ├── tools: [Read, Write, Edit, Grep, Glob, ...]
    └── hooks: [推理自检]
```

## 使用方式

profile 是业务元数据，不绑定实现。消费方根据运行环境自行决定实例化方式。

| 消费方 | 方式 |
|--------|------|
| AI Agent（当前环境） | 读 profile 的 tools + systemPrompt → 判断当前环境支持什么 → 选择最接近的实例化方式 → 注入约束 |
| mypi Agent 类 | `new Agent({ systemPrompt, tools })`，tools 在 ToolRegistry 中过滤 |

### Capability → 实例化映射参考（以 kimi-code 为例）

| Capability | 建议 subagent_type | 原因 |
|-----------|-------------------|------|
| `read-only` | `explore` | explore 纯只读，匹配 |
| `read-write` | `coder` + roleAdditional 限制"只改文档不改代码" | coder 全权限，靠约束限缩 |
| `execute` | `explore` + Bash | explore 有 Bash 无 Write/Edit |
| `full` | `coder` | coder 全权限 |

**这个映射不是代码，是当前环境的实情。换环境（如 mypi 独立运行）时映射关系随之变化。**

## 路由原则

- 按**业务职责**选角色：任务是调研？→ researcher。任务是实现代码？→ implementer
- Capability 是保障，不是定义——verifier 没有 Write 不是因为"验证员不该写"，而是因为"验证的业务不需要写"
- 如果任务跨角色，拆成多个子任务依次用不同角色
- 所有角色继承 base.yaml 的核心原则和工作纪律
