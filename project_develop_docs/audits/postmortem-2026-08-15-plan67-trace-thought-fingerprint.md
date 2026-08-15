# Postmortem：plan 67 trace review 思考指纹 + 工具分类占比（方案 A）

> 创建日期: 2026-08-15 17:45
> 场景: plan 67 实施复盘——trace review 支持 events/ 原始事件 + 思考指纹分析（dsh 口径）+ 工具分类占比。审查报告：`audits/review-2026-08-15-plan67-trace-thought-fingerprint.md`（先审查后复盘）。

## 复盘（做什么 + 结果）

1. **review 支持 events/ 输入**：原 review 拒绝 events/（"原始事件不参与 span 树重建"）——放开为读 readEvents → 思考指纹 + 工具占比分析。方案 A（用户拍板）：不动 span 树/事件加工层，只扩展 review。
2. **思考指纹分析（对齐 dsh modeltest 口径）**：reasoning_content 流式碎片按时间间隙 >1s 聚类成块 → 首句风格（we 协作/let_me 被动/other）+ 词频（英 we/let's/let me/I + 中我们/让我们/让我/我，边界匹配）+ p50 块长中位数 + Good./Great./Excellent. 首行计数 + 可见 text 回复计数。
3. **工具分类占比**：cu_act 动作/cu_observe 观察/cu_status 状态/cu_memory 记忆/other——span 树 + events 两路都补。
4. **向后兼容**：ReviewResult 加可选字段（thoughtFingerprint?/toolCategoryCounts?），旧字段不变。

**真实数据实证**（139998f3 大脑会话）：firstStyle=let_me / 609 块 / p50 822 字符 / letMe=154 / we=6 / cu_act 555 次——**大脑是重度被动服务风格（"让我"154 次）+ 长思考块（p50 822）**，正是 dsh standard 系指纹。验证了 plan 66 工具面极简收敛的方向（大脑需要收敛到 we 协作轨迹）。

## 报错/卡点 + 根因

1. **tsx TransformError ×5 轮**（中文引号嵌套字符串）：测试断言里 `"中文"让我"计数 1"`——中文引号与 TS 字符串定界符 `"` 冲突，esbuild 解析失败。修复：断言消息内中文引号改「」。**根因：测试消息文本里用 ASCII 双引号包中文引号**——项目惯例是中文引号用「」，踩完即改。
2. **"碎片拼接完整"断言失败**：reasoning 流式碎片按词切分（"check" + " the file."），`trim()` 吃掉了下一块开头空格 → "checkthe file."。修复：碎片不 trim（保留原样），块拼接后统一 trim 块首尾。**根因：流式增量切词语义——中间碎片不能 trim**。
3. **transport-openhands flaky**（verify 首次失败）：WS 重连时序测试 waitFor 超时——plan 67 未碰 src/openhands-client/，重跑通过。确认是既有时序 flaky，非本 plan 引入。
4. **test-guard 拦截管道**：npm test 后接 grep/tail 被拦（"测试命令+管道缓冲"模式）——改为纯重定向到文件再单独读。

## 决策记录

- 方案 A（用户拍板）：只扩展 review，不动 span 树/事件加工层——reasoning_content 只在 events/，span 树无 thought span，方案 B（加 thought span）成本高收益未验证
- 词频口径（dsh modeltest docs/v4.1）：大小写不敏感边界匹配 + 中文显式词匹配（\b 对 CJK 无效）
- visibleReplies 用流式 text 块计数近似（events 无完成态标记）

## 坑预防分流

| 坑 | 预防 | 去向 |
|----|------|------|
| 中文引号嵌套 TS 字符串（5 轮编译失败） | 断言消息内中文引用用「」不用 ASCII 引号包 | 📖 案例（本文档）——项目已普遍用「」，测试消息同样 |
| 流式碎片 trim 吃掉词间空格 | 中间碎片不 trim，块级统一 trim 首尾 | 🔒 代码（review.ts 注释明确"不 trim——流式按词切分"） |
| 测试命令接管道被 test-guard 拦 | npm test 纯重定向到文件，单独读 | 📖 已知纪律（test-guard hook） |
| 思考指纹口径漂移（dsh 口径 vs 自造） | 口径对齐 modeltest docs/v4.1（词频边界匹配/p50/首行/阶段回复）写入 research + README 单点 | 🔒 research 方法论节 + README 思考指纹节（单一事实源） |

## 验证

- npm test 全绿（trace 29 + 全量核心完成）+ npm run check --strict 25 项全过 + npm run verify 全绿
- 真实数据冒烟：139998f3 → let_me 指纹 + cu_act 555 次（被动服务轨迹实证）
