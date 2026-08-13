# Postmortem：plan 39 idle-cascade-recycle（watchdog 级联回收）

> 创建日期: 2026-08-13 04:12
> 场景: plan 39 完成复盘——实现/审查处置闭环，验收 6 集成验证待环境
> 关联 plan: `project_develop_docs/plans/39-idle-cascade-recycle.md`
> 成对审查: `2026-08-13-idle-cascade-recycle-review.md`

## 本轮结论

- 实现 5 项验收（1-5）全勾，check 25 项 0 错误，service 测试 50 通过
- 对抗式审查 1 🔴 + 2 🟡 全部处置，无遗留
- **验收 6（集成验证，承接 plan 38 验收 7）待环境**——需 service start 重启 agent-server + 大脑会话实测

## 过程记录

### 决策链（用户拍板）

1. 用户质疑"service 关了（agent-server 被 idle-watchdog 回收）但 e2e-mcp 还常驻 = 生命周期不规范"——e2e-mcp/brain-link/openhands-mcp 依赖壳，壳回收后挂着不可用
2. 拍板：随壳级联回收；范围 = **所有依赖壳的服务**（brain-dashboard 静态页保留）

### 关键设计（复用现有闭环，零新状态）

- 级联清单 `CASCADE_WITH_AGENT_SERVER = ["e2e-mcp", "brain-link", "openhands-mcp"]`
- 机制：watchdog 回收 agent-server 时 taskkill 级联服务 + 移除 pid 条目 → 下次 `service start` 增量补拉缺失条目（serviceStart missingKeys 已有逻辑）→ 壳与工具面同生共死
- brain-dashboard 排除：静态页自包含（readyCheck 只探静态文件），壳回来自动恢复转发

## 坑记录（坑 N 格式）

### 坑 85：plan/design 文档写了实现做不到的"continue 下轮重试"

- **模块**：built-in-cli/service
- **输入/输出问题**：design/plan 写"级联 taskkill 失败 → 保留条目 + continue（下轮重试）"，实现实际是"回收完成退出、条目保留、下次 stop/start 兜底"——审查 🔴 1 揪出
- **根因**：写 plan 时沿用 agent-server F2 语义（taskkill 失败 → continue 重试）直觉扩展到级联服务，没推演"agent-server 条目已移除 → 下轮 tick 必 exit → 重试不可能"的循环矛盾
- **修复**：三处文档（design §3 + plan 变更范围 + 验收标准 3）改为与实现一致的表述
- **预防**：plan 编写时对"回收后状态"做推演（agent-server 条目移除后的下一轮行为）；文档写流程描述必须与实现逐句对照（🔒 check 的 doc-flow-diagram 只查图不查语义——靠对抗式审查兜底）

## 验收核对

- [x] 1-5 验收勾选（单测/check 全绿）
- [ ] 6. 集成验证（待环境：service start 重启 agent-server + 大脑会话实测 + 级联回收实测）

## 下一步

- 集成验证（验收 6）：`service start`（增量补拉 agent-server + 级联服务）→ 大脑会话 bash 沙箱实测（plan 38 验收 7 承接）+ 壳空闲回收级联实测（壳回收 → e2e-mcp/brain-link/openhands-mcp 一并停，service status 活性 false）
- 验证通过 → plan 39 状态已完成 → 提交
