# Research: TS 生态统一 LLM 客户端调研（对标 litellm）+ litellm 1.94 Windows wheel 发现

> 创建日期: 2026-08-04 13:20
> 场景: openhands-sdk（Python 壳）依赖 litellm==1.93.0 在 Windows 无法安装（PyPI 无 win wheel + sdist 带 Rust 编译失败）——用户提出"找 TS 版 litellm 对标"，调研后发现**更直接的解：litellm 1.94.0 起已发布 Windows wheel**，升级约束即可解除阻塞。

## 1. 核心发现（优先）

**litellm 1.94.0 起发布 Windows 预编译 wheel**（PyPI 实测：`litellm-1.94.0-cp{310..314}-win_amd64.whl` 全系）。openhands-sdk 钉的 `==1.93.0` 恰好是**最后一批无 Windows wheel 的版本**（1.30~1.93 全系只有 manylinux）。

**行动**（2026-08-04 已改）：`openhands-sdk/pyproject.toml` constraint `litellm==1.93.0` → `litellm>=1.94.0`，exclude-newer-package 日期 07-20 → 08-04（1.94.0 上传 07-28，原日期会挡）。`uv sync` 后 Windows 可原生安装。细节：1.94.0 requires-python `<3.15,>=3.10`（含 3.14，openhands-sdk requires-python `>=3.12` 兼容）；1.94.1（07-30）/1.95.0（08-02）亦有 win wheel。ACPAgent 模式只用 litellm 的 cost/token 归属（面窄），1.93→1.94+ minor 升级兼容风险低，需补真实壳集成验证（design §3.5.5 L4）。

## 2. TS 生态候选库（对标 litellm，2026-08-04 实测 GitHub API/npm/PyPI）

| 库 | GitHub | ★ | 维护 | 定位 / 与 litellm 对标 |
|----|--------|---|------|------------------------|
| **Vercel AI SDK** | vercel/ai | 26.0k | ✅ 活跃 | 统一模型接口（generateText/streamText）+ 流式 + 工具 + usage + ai/test mock + OTel；**无内置 cost、无模型路由**；官方 `@ai-sdk/moonshotai` |
| **LangChain.js** | langchain-ai/langchainjs | 18.0k | ✅ | agent 框架：多 provider + withFallbacks；无 moonshot 原生包 |
| **Mastra** | mastra-ai/mastra | 26.9k | ✅ | TS agent 框架；原生 moonshotai（10 模型） |
| **Portkey AI Gateway** | Portkey-AI/gateway | 12.6k | 🟡 | Go 网关（非客户端）：1600+ provider 路由/fallback/重试；原生 moonshot |
| **Genkit** | genkit-ai/genkit | 6.3k | ✅ | Firebase 官方；OTel 一等；无 moonshot 原生 |
| **OpenRouter SDK** | OpenRouterTeam/typescript-sdk | — | ✅ | 服务侧：338 模型（含 Kimi K2/K3），models API 带实时定价 |
| **MoonshotAI/kosong** | MoonshotAI/kosong | 0.5k | 🟡 | Moonshot 自家 TS LLM 抽象层（年轻，生态未验证） |

已淘汰：ModelFusion（已归档，AI SDK 前身）、ai-jsx（弃用）、OpenPipe（停更）、tokencost（5★，2024 停更）。

## 3. 能力对比（litellm 基准）

- **token 计数 + cost 归属是 litellm 相对 TS 生态最独特价值**：Python 侧 tiktoken + model_cost.json 完整；TS 侧无维护中的等价物（自建：@dqbd/tiktoken + 自有价格表，或动态拉 OpenRouter models API pricing 字段）
- AI SDK 恰好不解决这两点（只透传 provider usage）——换 AI SDK 补不上 litellm 的缺口
- Kimi/Moonshot 覆盖：AI SDK（官方包）/ Mastra / Portkey / OpenRouter / litellm 原生；LangChain.js / Genkit 无原生（走 OpenAI 兼容 baseURL）

## 4. 对 mypi 的启示

1. **Node 版壳不需要 LLM 库**：壳角色 = REST/WS 控制面 + 事件流 + spawn kimi acp（ACP stdio 子进程），LLM 调用在小脑内部；usage/cost 走 ACP usage 事件透传，本地审计可补 @dqbd/tiktoken——不为不存在的需求引依赖
2. **mypi 自研 llm.ts 当前不换**：LLM 面 = Kimi 一家（OpenAI 兼容 SSE），自研代码小；AI SDK 增值（UI 流式/tool 语法糖）用不上且不解决 token/cost 痛点；agent 核心在 harness（hook/记忆/压缩），LLM 适配层不值得重构。若未来多 provider，轻量引入 `@ai-sdk/moonshotai` 而非整体迁移
3. **TS 库无法"替代 litellm 角色"**：litellm 是 Python 进程内依赖，TS 库跨不了语言边界。解除阻塞路径 = 升级 litellm ≥1.94（首选，已执行）/ Docker 化壳（与 Windows 屏幕操作矛盾，不推荐）/ 自研 Node 壳（终态但工程量大）

## 5. 关联

- design §3.5.5 验证分层 + §11 问题 11（真实壳集成生产任务——litellm 阻塞即此研究解除）
- audits/2026-08-04-openhands-transport-review.md（🟡 待真实接入项）
