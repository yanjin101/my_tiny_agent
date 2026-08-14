# Spec: agent-profiles（Agent Profile 路由）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，内容由 profile-metadata.md 覆盖）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

Agent Profile 路由系统——角色（业务）与 Capability（能力）解耦：定义开发角色（researcher/spec-writer/designer/implementer/verifier）与能力模式（CapabilityMode：read-only 等）的映射。角色 YAML 只声明 `mode` 名，不列举工具；本模块负责加载 YAML、解析能力模式、按模式过滤工具白名单。

## 功能范围

- 角色 YAML 加载（`src/profiles/roles/*.yaml`）
- 能力模式解析（CapabilityMode：read-only 等）
- 按模式过滤工具白名单

### 什么不做

- 不做角色行为定义（角色提示词在 profiles/roles/）
- 不做 capability 声明体系（归 `specs/modules/capability.md`）

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 角色/能力解耦 | 角色 YAML 只声明 mode 名，不列举工具 | 能力模式与业务角色分离，可组合 | README「是什么」 |
| 过滤机制 | 按 CapabilityMode 过滤工具白名单 | 只读/读写角色差异化工具面 | README「是什么」 |

## 测试接缝

核心测试在 `src/test/`（run-all 聚合）——本模块为存量，详细测试见模块 README。

## 接口定义 / 详细文档

详见模块 README：`src/agent-profiles/README.md`（外部认知）+ `src/agent-profiles/agent.md`（内部开发指南）+ `project_develop_docs/specs/modules/profile-metadata.md`（角色元数据规格覆盖）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README/profile-metadata，本文件为解释说明）
