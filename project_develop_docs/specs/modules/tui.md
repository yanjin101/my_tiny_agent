# Spec: tui（AppTUI 终端交互层）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，纯展示层无业务契约）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

终端交互层——基于 `@earendil-works/pi-tui` 实现 `AppTUI`：Agent 事件的终端渲染（banner、消息区、思考过程展开/折叠 `ThinkingView`、流式回答、工具调用记录、上下文占用指示右上角 `ctx: 45.3%`）。实现 `TUIRenderer` 契约，是纯展示层（零业务依赖）。

## 功能范围

- `AppTUI`：Agent 事件 → 终端渲染
- `ThinkingView`：思考过程展开/折叠
- `TUIRenderer` 契约实现

### 什么不做

- 不做业务逻辑（纯展示层，零业务依赖）
- 不做终端输入解析（输入归 agent loop）

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 定位 | 纯展示层（零业务依赖） | 展示与业务解耦，可替换 | README「是什么」 |
| 基础库 | `@earendil-works/pi-tui` | 复用成熟 TUI 库，不造轮子 | README「是什么」 |

## 测试接缝

核心测试在 `src/test/`（run-all 聚合）——本模块为存量展示层，详细测试见模块 README。

## 接口定义 / 详细文档

详见模块 README：`src/tui/README.md`（外部认知）+ `src/tui/agent.md`（内部开发指南）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README，本文件为解释说明）
