# pit92：观测页自动选择依赖壳返回数组顺序——刷新可能默认选旧会话

> 创建日期: 2026-08-15 16:50
> 场景: 用户报告"观测页刷新默认不是最新的会话"——`brain-dashboard/app.js` 自动选择用"第一个分类匹配"（依赖 `/api/sessions` 返回数组顺序），壳返回顺序非契约（按 updated_at/分页可能变化）→ 刷新后可能选旧会话；且手动选择（userOverride）不持久化，刷新丢失回自动。

## 模块 / 输入 / 输出问题

- **模块**：`src/openhands-client/brain-dashboard/app.js`（loadSessions 自动选择 L139-159）
- **输入**：壳返回会话数组（顺序不稳定）
- **输出问题**：自动选中"数组第一个分类匹配"而非"分类内 created_at 最新"——顺序一变即选旧

## 根因

1. 自动选择 `if (c === "brain" && !newBrain)` 取**第一个**匹配——依赖数组顺序（非契约）
2. 兜底 `others[0]` 同样依赖顺序
3. `userOverride` 内存态（刷新丢失）——手动选择不保留

## 修复（2026-08-15 已实施）

- `pickLatest(list, kind)`：分类内按 `created_at` 显式排序取最新（不依赖数组顺序）
- 兜底：无分类命中 → 全部按 created_at 取最新两个；单侧缺失 → 剩余里取最新
- `userOverride` 持久化 `localStorage`（`brain-dashboard.override`），手动选择刷新保留

## 预防

- 🔒 代码已修（显式 created_at 排序，无数组顺序依赖）
- 📖 前端选择逻辑一律"显式排序取最新"，不依赖后端返回顺序（本坑教训）

## 状态

- 已修复（app.js 三处 Edit + node --check 语法过 + browser-test 重读验证默认选中正确）
