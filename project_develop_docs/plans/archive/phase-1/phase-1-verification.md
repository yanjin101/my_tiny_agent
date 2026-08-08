# Phase 1 — 验证清单
> 创建日期: 2026-07-23 00:00
> 场景: 制定 Phase 1 验证清单

> 关联主索引: `phase-1-index.md`
> 在所有 Step 1-8 完成后执行

---

## 环境准备

- [ ] `config.toml` 存在且 TOML 格式正确
- [ ] `npx tsc --noEmit` 无类型错误
- [ ] `npx tsc && node -e "require('./dist/config.js').loadConfig()"` 输出正确配置
- [ ] 没有配置 API Key 时启动提示警告但不崩溃

---

## 配置系统验证

| # | 场景 | 操作 | 预期 |
|---|------|------|------|
| C1 | 默认配置 | 不创建 config.toml | 使用代码默认值（deepseek/deepseek-chat） |
| C2 | 完整配置 | 创建 config.toml 填入所有字段 | 所有字段正确解析 |
| C3 | 环境变量覆盖 | 设 `DEEPSEEK_API_KEY=sk-test` | apiKey 被环境变量覆盖 |
| C4 | 自动查找 | 把 config.toml 放 `~/.mypi/config.toml` | 自动找到并加载 |
| C5 | TOML 语法错误 | config.toml 有语法错误 | 打印警告，继续用默认值 |
| C6 | 模型切换 | 修改 `default_model` | `getActiveLLMConfig()` 返回对应模型配置 |

---

## 功能验证

| # | 场景 | 输入 | 预期 |
|---|------|------|------|
| 1 | 直接回复 | `你好` | Agent 直接回复文字，不调工具 |
| 2 | 计算器调用 | `计算 23 * 45 + 10` | 触发 calculator tool → 返回 1045 |
| 3 | Mock 搜索 | `搜索 TypeScript 5.0 新特性` | 触发 search tool → 返回 mock 结果 |
| 4 | 待办添加 | `帮我记个待办：买牛奶` | 触发 todo add → 确认添加 |
| 5 | 待办列表 | `我的待办有哪些` | 触发 todo list → 列出待办 |
| 6 | 待办完成 | `完成第1项` | 触发 todo done → 确认完成 |
| 7 | 工具链追问 | `北京今天冷吗`（先调 search）→ `帮我记下来` | 先调 search，再调 todo add |
| 8 | 错误恢复 | 输入乱码 | Agent 兜底回复，不崩溃 |
| 9 | 最大轮次 | 循环调工具超出 `MAX_ROUNDS` | 提示超轮次，优雅结束 |
| 10 | 退出 | `exit` | 程序正常退出 |

---

## DeepSeek 兼容性确认

DeepSeek 的 `/v1/chat/completions` 接口：

- ✅ 完全兼容 OpenAI 的 function calling 格式
- ✅ 支持 stream SSE（`stream: true`）
- ✅ `tool_choice: "auto"` 正常工作
- ✅ 默认模型 `deepseek-chat` 支持 tool calls
- ⚠️ 注意：DeepSeek 的 tool_call 响应中 `content` 字段可能为 `null`（已在代码中处理）

---

## 快速启动

```bash
# 1. 确保 config.toml 存在（或用默认值）
# 2. 设置 API Key（二选一）
echo 'DEEPSEEK_API_KEY=sk-your-key' > .env   # 环境变量方式
# 或写入 config.toml: providers.deepseek.api_key = "sk-xxx"

# 3. 编译运行
npx tsc && node dist/index.js
# 或开发模式
npx tsx src/index.ts
```
