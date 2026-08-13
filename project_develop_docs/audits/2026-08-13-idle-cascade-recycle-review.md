# 审查报告：plan 39 idle-cascade-recycle（watchdog 级联回收）

> 创建日期: 2026-08-13 04:10
> 场景: 对抗式审查（new 实例 agent-141，零上下文任务书独立取证）——plan 39 级联回收实现/测试/文档五处一致性
> 审查对象: idle-watchdog.ts 级联回收 + service.test.ts 5 用例 + spec/design/plan/README/AGENTS 同步
> 关联 plan: `project_develop_docs/plans/39-idle-cascade-recycle.md`

## 审查结论

实现逻辑、测试、回归、check 全部通过；**1 🔴（文档与实现不一致）已修** + 2 🟡 处置。

## 🔴 必须修（1 项，已处置）

### 🔴 1. design/plan 文档"continue 下轮重试"与实现"回收完成退出"不符

- **证据**：design `service-manager.md` §级联回收第 3 条 + plan 39 变更范围/验收标准 3 均写"活 → 保留条目 + continue（下轮重试）"；实现 `idle-watchdog.ts` 实际 `cascadeFailed.push(key)` + 走完循环 → `removeEntries` → `return recycled`（watchdog 退出）。
- **为什么实现是对的**：watchdogTick 第 2 步 `agentProc === undefined → exit`——agent-server 条目已移除，下轮 tick 必 exit，**重试不了级联**；且若为保条目重试，壳已死 → fetch /server_info 永远失败 → 死循环永不退出。实现"一次性回收 + 保留失败条目 + 下次 stop/start 兜底"是唯一自洽路径。
- **处置**：design §3 + plan 39 变更范围 + 验收标准 3 三处表述改为"watchdog 一次性使命，agent-server 已回收不留重试——条目保留使残留进程仍在 service 管理下（status 可查 / stop 可杀 / 下次 start 存活复用或补拉）"。已改，verify 复跑全绿。

## 🟡 建议（2 项，已处置）

### 🟡 2. removeAgentServerEntry 死代码（已删）

- **证据**：grep 全目录确认 `removeEntries` 有调用（idle-watchdog.ts:199），`removeAgentServerEntry` 无任何调用者；tsconfig 未开 noUnusedLocals 所以编译不报错。
- **处置**：删除该包装函数（6 行）——对齐 AGENTS.md 死代码治理原则（plan 36 先例），不留死代码。

### 🟡 3. Get-Process 确认也抛错分支无直接测试（已补）

- **证据**：`catch { /* 确认也失败 → 保持存活判定 */ }` 分支未被 mock 覆盖（3 个级联用例只覆盖确认成功/已死）。
- **处置**：新增用例"级联 taskkill 失败且 Get-Process 确认也抛错 → 保守保留条目 + cascadeFailed"（service.test.ts）。行为与"确认存活"一致（保守进 cascadeFailed），补测锁定。

## ✅ 通过项

1. **级联清单正确性**：openhands-mcp/e2e-mcp/brain-link（service-manager.ts:146/208/247 注入壳地址）在清单；brain-dashboard 排除有依据（readyCheck 只探静态文件，自包含）；screen-tools 排除合理（无连壳 env）；7 服务依赖壳的 3 个全覆盖无遗漏
2. **回收逻辑健壮性**：agent-server taskkill 失败 F2 路径保留；级联失败残留兜底自洽（条目保留 → status 可查 / stop 可杀 / 下次 start 兜底）；每服务四态（成功/确认死/确认活/确认抛错）全覆盖无漏
3. **条目一致性**：removeEntries(["agent-server", ...cascadeRemoved]) 与返回 cascade/cascadeFailed 逐字一致；测试断言全部状态分支
4. **增量补拉闭环**：serviceStart missingKeys 天然支持；新测试断言 procs 顺序 = serviceDefs 定义序
5. **测试质量**：5 用例全强断言；mock 命令形态与实现字符串一致；实测 50 通过 0 失败
6. **文档一致性（其余）**：spec/design/plan/README/AGENTS 范围与 brain-dashboard 保留描述一致；plan 38 收尾规范（验收 7 转移标注 + 状态已完成 + checklist 全勾）
7. **回归风险**：原 6e 用例夹具无级联条目 → 级联循环空转不破坏 kills 断言；agent-server 失败存活的 return continue 顺序保持在级联之前，F2 语义未破坏

## 验证证据

- `npm run verify -- --strict`：typecheck + 全量测试 + check 25 项 0 错误（2026-08-13）
- service.test.ts：50 通过 0 失败
