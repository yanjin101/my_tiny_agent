# Review: 05-openhands-serve 对抗式审查报告

> 时间：2026-08-09
> 场景: 05-openhands-serve 实施完成后后台对抗式审查（new 实例双 agent：代码/spec + 文档/流程）的发现与处置落盘——SKILL「对抗式审查」要求审查结论写入审查报告（audits/），本文件与 postmortem 成对

## 审查阵容

- **agent-9**（代码/spec 对照，**new 实例**，读 `openhandsserve-reviewer.md` 注入知识）：spec 决策表 8 条逐条 / 注册表开闭 / 裁剪落地 / 长轮询边界 / 看门狗 / 错误透传 / computer-use 修复回归
- **agent-10**（文档/流程，**new 实例**，读 `openhandsserve-doc-reviewer.md`）：plan ticket / 三件套规范 / README / AGENTS 同步 / 索引 / git 治理

**实例选择**：本轮两 agent 均 new（不 resume）——沿用 04 第三轮实证（resume 实例带"审过"预设对抗衰减，new 实例才能抓实质问题）。

## agent-9 发现与处置（代码/spec）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🟡 | serve.test.ts 测试执行模式与刚修复的 computer-use 坑同构（`test()` 内 `Promise.resolve().then(fn)` 立即入队 → 微任务交错；当前无共享全局状态恰好安全，但留一致性裂缝） | serve.test.ts 改 `{name, fn}` 注册 + 末尾逐测试串行 await（与 computer-use 修复后风格统一） |
| 2 | 🟡 | 测试组数口径三处不一致（spec/plan 说 4 组、README 说 5 组、实现 6 个 test） | spec/plan/README 三处统一为"6 个 test"明细 |
| 3 | 💭 | close() 未退订 onEngine/onSignal（client 与 serve 生命周期解耦时 handler/缓冲引用泄漏） | serve.ts close 退订（`const unsubscribe = [client.onEngine(...), client.onSignal(...)]` + close 时调用）——**修复引入测试回归**：fake client 的 onEngine/onSignal 不返回退订函数 → `off is not a function`；恢复会话（agent 协助）修 fake client 返回退订函数 |
| 4 | 💭 | fake client `updated_at: 1`（数字）与真实 `StateSnapshot.updated_at: string` 不一致 | 落盘 postmortem 追踪（不影响判定，仅保真度） |
| 5 | 💭 | after/timeout 查询参数无输入校验（NaN → 语义未定义） | 落盘 postmortem 追踪（参考源同构，无害） |
| 6 | 💭 | baseUrl 硬编码 127.0.0.1（host 可配但 baseUrl 不跟随） | 落盘 postmortem 追踪（默认值无影响，参考源同构） |
| 7 | 💭 | BufferedEvent.data 冗余（data 内含 {type, at} 与顶层重复） | 落盘 postmortem 追踪（消费方可容忍） |

## agent-10 发现与处置（文档/流程）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | AGENTS.md 移植节奏清单未同步——serve 仍列"按需后续阶段移植"组（同文件结构树已标注 05 移植，自相矛盾；doc-reviewer 已知坑复发） | AGENTS.md:167 同步（serve 05 已移植，移出待移植组） |
| 2 | 🔴 | 工作区临时文件残留 `src/tmp-v.ts`（调试 scratch，无检查规则能拦） | 删除（恢复会话执行） |
| 3 | 🟡 | plan 变更范围未声明 `computer-use.test.ts` 修改（必要修复：并行 mock 竞态，不改则 serve 后真实 fetch 测试全挂） | plan「改动」补声明 computer-use.test.ts 存量 bug 修复 + 动机 |
| 4 | 🟡 | README「5 组」与 spec/plan「4 组」测试分组计数不一致 | 统一"6 个 test"（与 agent-9 🟡-2 同处置） |
| 5 | 💭 | designs/README 索引 04 条目本次才补（04 完成时漏了，本次补救合理） | 接受（05 索引一次到位） |
| 6 | 💭 | doc-reviewer 描述"决策表 8 条"口径（决策过程表 8 条 vs 核心决策表 7 行） | 可接受，不修 |
| 7 | 💭 | 文档创建日期 vs mtime（按会话时间写，格式合规） | 接受 |

## 存量 bug（serve 测试暴露，plan 外声明）

**computer-use.test.ts 并行 mock 竞态**（本次移植暴露的存量缺陷，plan 变更范围已声明）：
- **现象**：全量测试中 serve 测试 0/6 全挂（fetch 返回 mock 对象、请求立即返回），且测试进程不退出（每次跑超时）
- **根因**：computer-use 4 个测试共享 `globalThis.fetch` mock，`test()` 内 `Promise.resolve().then(fn)` 使 fn 注册即入微任务队列——**即使外层 `for await` 也只等待不阻止交错**；并行时 mockFetch 捕获的 `original` 是前一个 mock，restore 交错后全局 fetch 残留 mock（responses 空 → shift → undefined）。serve 是全量里第一个依赖真实 fetch 的测试，暴露此坑
- **修复**：test() 只注册 `{name, fn}`，末尾逐测试串行 await（mockFetch→execute→restore 完整闭环后才进下一个）
- **验证**：修复后 `fetch === baseline`（真实 fetch 恢复），serve 6/6、全量 23 组全绿、进程正常退出（EXIT=0）

## 会话恢复（主 agent 卡死，另一 kimi 会话协助）

主 agent 实施阶段卡死（kimi-code resume 已知问题，PR #1882：interrupted turn 空 assistant tail），用户开另一会话（session_697a847a）恢复：
- 删除 `src/tmp-v.ts`（agent-10 🔴-2）
- 修复 `AGENTS.md:167` 移植节奏（agent-10 🔴-1）
- 发现并修复 close 退订引入的测试回归（fake client onEngine/onSignal 返回退订函数）

## 结论

- **两 agent 均 new 实例**：agent-9 0🔴 + 2🟡 + 5💭；agent-10 2🔴 + 2🟡 + 3💭——🔴 均文档/流程层（AGENTS 同步 + 临时文件残留），无代码级阻塞
- **修复后状态**：typecheck 0 错误 / test 23 组全绿（serve 6/6）/ check 22 项 0 错误 0 警告 / verify 全绿（EXIT=0）
- **提交清单**：05 三件套 + src/openhands-serve/ + run-all.ts / computer-use.test.ts 修复 / AGENTS.md / designs-README 索引 + 2 reviewer + 本审查报告
- **坑分流**：💭 项（参数校验/baseUrl/data 冗余/fake 保真度）落盘 postmortem 追踪；reviewer 已知坑已固化（close 退订需 fake client 配合 / 测试串行模式 / fetch mock 竞态）
