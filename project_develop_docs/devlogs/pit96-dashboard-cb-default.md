# 坑 96：观测页小脑会话默认选择——pool=active 收窄漏最新 finished 会话

> 创建日期: 2026-08-16 02:10
> 场景: 用户反馈"观测页新打开小脑会话默认不是最新的"——排查发现 pickLatest 用 `pool = active`（只含 running/paused 会话）收窄，最新小脑会话若是 finished 就被排除，默认选中旧的 paused 会话。

## 现象

- 观测页首次打开：小脑 select 默认选中 0ce24951（08-14 07:06, paused）
- 全局最新小脑会话是 5f21e452（08-14 15:25, finished）——未被选中
- 刷新后（重新 loadSessions）仍如此——**非缓存问题，是逻辑缺陷**

## 根因

app.js `pickLatest` 的 `pool` 收窄逻辑（原 L150-151）：
```js
const active = sessions.filter((s) => ["running", "paused", "waiting_for_confirmation"].includes(s.execution_status));
const pool = active.length > 0 ? active : sessions;  // ← 有 active 就用 active
let newCb = pickLatest(pool, "cerebellum");
```
意图"优先选活跃会话"，但副作用：**只要存在任意 active 会话，finished 的最新会话就被排除**。当前壳有 11 个 paused 旧小脑会话 → pool 全是 paused → 默认选中 paused 里最新（0ce24951），漏了全局最新 finished（5f21e452）。

## 修复

删 pool 收窄，pickLatest 直接在**全部会话**里按 created_at 选最新：
```js
let newBrain = pickLatest(sessions, "brain");
let newCb = pickLatest(sessions, "cerebellum");
```
（若最新会话恰好 active 它自然被选中；不 active 也应被选中——默认选"最新"而非"最新活跃"）

验证：playwright fresh context 首次打开 cbDefault = 5f21e452（最新小脑）✅

## 预防分流

- **🔒 代码（本修复）**：默认选择 = 分类内全局 created_at 最新（无 pool 收窄）
- **📖 案例**："优先活跃"的筛选逻辑易漏"最新但已结束"的会话——默认选择语义 = 最新，不是最新活跃（用户要看最近一次结果）

## 相关坑（本批次）

- pit94：观测页 4 bug（会话分类「小脑」/结论 final 端点/目标 fallback/碎片累积）
- pit95：terminal 位置定位（kimi 终端标题易变）
- pit95-2：hwnd 失效三方案（layout invalid_hwnds/title invalid/注入模板）
