# 坑 66：用户叫停未停彻底（stop_goal 只停 goal 层）

> 创建日期: 2026-08-08 02:30
> 场景: e2e-supervision 端到端验证——用户叫停后大脑/小脑仍在运行（"我说停下结果没完全停下"）

## 模块

e2e-supervision 用户叫停链路（主 agent → e2e_intervene → 壳多层会话）

## 输入

- 用户叫停 → 主 agent 调 `e2e_intervene { action: "stop_goal" }`
- 返回：`execution_status: paused`（goal 层）

## 输出问题

- **goal 层 paused 了，但大脑 ACPAgent 的 agent loop 继续**——paused 后大脑完成当前动作可能恢复 goal（复查时变回 running）
- **大脑 cu_run 启动的小脑会话独立运行**（v8 workflow 执行中），没人停它
- `abort` 也不生效——OpenHands 的 abort 针对 run 执行，不是 goal 循环的终止语义

## 根因

三层系统（goal 循环 / 大脑 ACPAgent / 小脑 run）各有独立状态机，"停止"只打了最外层：
- `stop_goal` = 暂停 goal 循环（可恢复），**不是级联终止**
- e2e_intervene 只封装 goal 层，**没有级联停止**（停 goal → 停大脑 agent → 停小脑 run）
- "用户叫停"定义了谁触发，没定义终止粒度

## 修复

- skill（computer-use-screen-operator）用户叫停节升级为**级联终止流程**：stop_goal → 检查所有层（observe + 壳查小脑）→ abort（可能不生效）→ service stop 兜底（唯一彻底路径）→ 端口/进程确认

## 预防

- 📖 skill 级联终止流程（已固化，坑 66 引用）
- 🔒 检查：无法静态检查运行时停止语义（登记 check 增强候选：e2e_intervene 返回后校验级联状态？）
- 📖 e2e_intervene 语义文档：stop_goal = 暂停（可恢复），彻底停 = service stop
