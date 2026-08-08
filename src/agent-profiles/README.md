# agent-profiles

Agent Profile 路由系统——角色（业务）与 Capability（能力）解耦。

## 是什么

定义开发角色（业务角色：researcher/spec-writer/designer/implementer/verifier）与能力模式（CapabilityMode：read-only 等）的映射。角色 YAML 只声明 `mode` 名，不列举工具；本模块负责加载 YAML、解析能力模式、按模式过滤工具白名单。

## 目录

```
src/agent-profiles/
├── types.ts         ← 核心类型（ResolvedProfile、CapabilityMode）
├── capabilities.ts  ← 能力模式 → 工具白名单映射
├── loader.ts        ← YAML 加载与解析
├── factory.ts       ← ResolvedProfile 工厂
└── index.ts         ← public API
```

## 关键概念

- **CapabilityMode** — 能力模式（如 `read-only`），越窄越安全
- **ResolvedProfile** — 解析后的角色定义（含 systemPrompt + 工具白名单）
- 与 `profiles/`（YAML 定义）配合：YAML 是数据，本模块是解析/路由逻辑
