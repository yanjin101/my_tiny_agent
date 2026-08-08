# Profile Metadata 规格
> 创建日期: 2026-07-27 00:00
> 场景: 编写 Profile Metadata 模块规格说明

## 业务场景

项目中定义开发角色的信息需要持久化存储和程序化加载。角色信息（描述、能力、行为约束）写在 `profiles/` 目录的 YAML 文件中，代码层将这些 YAML 文件加载为结构化数据，供上层使用。

**这是三层结构的第一层（数据层）：角色元数据的定义和加载。**

## 约束

- **零外部依赖** — YAML 解析器内置实现（和 config.ts 的 TOML 解析同级）
- **YAML 文件是唯一数据源** — 不读数据库、不读环境变量
- **只加载不消费** — 本层只产出结构化数据，不负责映射和执行

## 文件结构

```
profiles/
├── base.yaml              ← 通用约束（所有角色继承）
├── README.md
└── roles/
    ├── researcher.yaml
    ├── spec-writer.yaml
    ├── designer.yaml
    ├── implementer.yaml
    └── verifier.yaml
```

## YAML 格式

### base.yaml

```yaml
name: base
description: "基础角色"
promptVars:
  roleAdditional: |
    所有 agent 共享的核心原则和工作纪律。
```

### 角色 YAML

```yaml
name: <角色名>
extends: base               # 必须继承 base
description: "<一句话描述>"
capability: <模式名>        # read-only | read-write | execute | full
whenToUse: >-
  适用场景描述。
promptVars:
  roleAdditional: |
    角色专属的行为约束和自检清单。
```

## 接口

```typescript
// 加载所有角色
loadAllProfiles(): ProfileLoadResult

// 按名称查找
findProfile(name: string): ResolvedProfile | undefined

// 获取角色的完整 system prompt
getSystemPromptForRole(name: string): string | undefined

// 能力模式 → 工具白名单
getToolsForCapability(mode: CapabilityMode): string[]
```

## 核心类型

```typescript
type CapabilityMode = "read-only" | "read-write" | "execute" | "full";

interface ResolvedProfile {
  name: string;
  description: string;
  capability: CapabilityMode;
  tools: string[];         // 展开后的工具白名单
  systemPrompt: string;    // base + role 合并后的完整提示
  whenToUse: string;
}
```

## 成功标准

1. 5 个角色全部可加载，零解析错误
2. 每个角色的 systemPrompt 已合并 base 约束和角色专属约束
3. capability 展开为正确的工具白名单
4. 不存在的角色名返回 undefined
5. 测试覆盖：解析、合并、展开、错误处理
