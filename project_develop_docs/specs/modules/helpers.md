# Spec: helpers（通用工具函数）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，通用工具函数集合）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

通用工具函数——与具体业务无关的共享辅助逻辑。**当前为空模块骨架**（`getProjectRoot` 已于 2026-08-12 归档——plan 36 死代码处置：plan 03 改 `process.cwd()` 后零消费方，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`）。

## 功能范围

- 跨模块复用的共享辅助函数（当前骨架空——无活跃工具函数）

### 什么不做

- 不做业务模块（纯工具函数集合）
- 不做已归档代码复活（getProjectRoot 归 archive，复用从 archive 取回）

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 定位 | 通用工具函数集合（与业务无关） | 跨模块共享辅助逻辑归口 | README「是什么」 |
| 死代码处置 | getProjectRoot 归档（零消费方） | plan 36：plan 03 改 process.cwd() 后无消费方 | README「是什么」 |

## 测试接缝

核心测试在 `src/test/`（run-all 聚合）——本模块为存量骨架，详细测试见模块 README。

## 接口定义 / 详细文档

详见模块 README：`src/helpers/README.md`（外部认知）+ `src/helpers/agent.md`（内部开发指南）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README，本文件为解释说明）
