# Agent Profiles 实施计划
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 plan（agent-profiles 模块开发记录）

## 目标

实现 Agent Profile 路由：角色（业务）与 Capability（能力）解耦，YAML 声明 + 代码映射。

## 步骤（已实施）

1. `types.ts` — ResolvedProfile、CapabilityMode 类型定义
2. `capabilities.ts` — CAPABILITY_TOOLS 模式→工具白名单映射
3. `loader.ts` — profiles/*.yaml 加载解析
4. `factory.ts` — ResolvedProfile 工厂
5. 测试：`agent-profiles.test.ts`

## 验证

- `npm test` 覆盖 loader/factory/capabilities
- `npm run check` 通过（模块结构完整）
