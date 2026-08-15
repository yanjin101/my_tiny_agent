# 坑 94：观测页会话分类漏「小脑」关键词——小脑会话被判 unknown，左端 select 空

> 创建日期: 2026-08-16 01:20
> 场景: 用户反馈"刷新应该能看到最新的大小脑会话，但小脑不是"——排查发现壳里小脑会话（title「你是被管小脑会话...」）大量存在，但观测页左端小脑 select 空。

## 现象

- 观测页刷新：大脑端正确显示最新大脑会话（d0382bd0），小脑端 select 空
- 壳 `/api/conversations/search?limit=100` 返回 100 会话，其中小脑会话（title「你是被管小脑会话...」）数十个
- 观测页 cb-feed 显示"会话发现失败: HTTP 404"

## 根因（两层，排查弯路记录）

**① 我误判了 API 路径**（弯路）：以为前端直连壳 8000，`/api/sessions` 404 是端点漂移。实际：前端 `BASE=""` 走**同源 8124**，8124 的 brain-dashboard-server 提供 `/api/sessions` **薄转发层**（转发壳 `/api/conversations/search`）——**原路径是对的**。我误改成 `/api/conversations/search` 直连 → 8124 无此端点 → 真 404。**已回退**。

**② 真正根因 = classifySession 漏「小脑」关键词**（app.js:114-119）：
```js
if (title.includes("大脑") || title.includes("brain")) return "brain";
if (title.includes("workflow") || title.includes("屏幕") || title.includes("screen")) return "cerebellum";
```
- 大脑会话 title「你是被管**大脑**...」→ 含"大脑" → brain ✅
- 小脑会话 title「你是被管**小脑**会话...」→ **不含 workflow/屏幕/screen → unknown** ❌

所有小脑会话被判 unknown → 左端 select 只列 cerebellum → 空。**漏了"小脑"关键词**（历史 serve 版 title 用 workflow/screen，但 plan 53 后小脑会话 title 改为「你是被管小脑会话...」）。

## 修复

classifySession 加「小脑」关键词：
```js
if (title.includes("小脑") || title.includes("workflow") || title.includes("屏幕") || title.includes("screen")) return "cerebellum";
```

## 预防分流

- **🔒 代码（本修复）**：classifySession 关键词覆盖「小脑」（与「大脑」对称）
- **📖 案例**：修前端先确认 BASE 语义（同源 vs 直连）——`BASE=""` = 走托管服务转发层，不是直连壳；改端点前查 brain-dashboard-server 的转发端点
- **📖 案例**：会话 title 关键词随注入模板演化（serve 版 workflow → plan 53 后小脑会话）——classify 需同步

## 验证

- 修复后 browser-test 读 #brain-select 应含 d0382bd0、#cb-select 应含最新小脑会话（待服务重启后确认）

## 扩展：观测页 4 个相关 bug（同 pit 编号延续）

1. **classifySession 漏「小脑」关键词**（已修）：title「你是被管小脑会话...」→ unknown → 左端 select 空
2. **结论区不显示**（已修）：壳 events/search 缺流式文本 + 本地 events 是逐字符碎片 → 新增 8124 转发端点 `/api/sessions/{id}/final`（转发壳 agent_final_response——权威完整结论），loadHistory 拉取 setConclusion
3. **目标区回归**（已修）：本地优先后无 user 消息 → fallback 查壳 events 补目标
4. **碎片刷屏**（已修）：StreamingDeltaEvent content 逐字符碎片逐条 append = 刷屏 → 累积成块（仿 brainThinking，brainMessageEl 累积，遇非流事件固化）
