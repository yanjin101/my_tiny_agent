# 坑 82：主 agent 观测大脑闭环用 bash sleep 轮询（违反 CronCreate 定时机制归属）

> 创建日期: 2026-08-13 02:50
> 场景: plan 37 端到端复测——e2e_spawn 建大脑会话后，主 agent 用 `sleep N && curl 壳 API` 手动查会话状态（多次），观测大脑收尾进度。用户指出"你没有使用 kimi code 原生的 cron 机制进行轮询观察"——原项目坑 51-61 已定义定时监督归属。

## 现象

e2e 观测大脑闭环时，主 agent 用 bash `sleep` + `curl` 查壳会话状态（非 e2e_observe 工具面），反复手动轮询——既是 bash 脚本轮询监督（违反定时机制归属），又绕过了"主 agent 只经 e2e MCP 观测"的纪律（直接 curl 壳 API）。

## 根因

定时监督的机制归属没内化：原项目坑 51-61 明确"**定时监督归属：主 agent 侧 → CronCreate（程序化）；禁止写死在 bash 脚本的 while+sleep 轮询里**（脚本=一次性动作，监督=定时机制，两者分离）"。主 agent 把"看进度"当一次性查询（curl 一下），没有意识到观测是**定时机制**（cron 周期唤醒）。

## 修复

- 观测改为 **CronCreate 建定时任务**（如每 30s fire）→ cron fire 注入 prompt → 主 agent `e2e_observe` 看进度 → 提醒用户 → 不判停滞不介入（裁判归官方 goal 循环，cron 只做空闲唤醒提醒）
- 禁止 bash sleep+curl 轮询观测（一次性查询仅限 spawn 后初始确认，之后用 cron + e2e_observe）

## 预防（分流）

- 📖 **e2e-supervision skill / integration-test-workflow**：观测流程显式写"spawn 后建 CronCreate 定时 e2e_observe，禁止 bash sleep 轮询"（原项目 SKILL 已有，本项目 e2e 相关文档未继承该纪律的观测实现）
- 📖 主 agent 观测纪律：只看 e2e_observe（工具面），不 curl 壳 API（除非用户要求审计）

## 关联

- 原项目坑 51-61（定时机制归属：watchdog 程序化 + 主 agent CronCreate；禁止 bash while+sleep 轮询）
- e2e-supervision v2（主 agent 观测者，不判停滞；cron 降级为空闲唤醒提醒）
