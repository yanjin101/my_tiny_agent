# Postmortem: 07-openhands-ocr 审查报错复盘（预防分流）

> 时间：2026-08-09
> 场景: 07-openhands-ocr 对抗式审查（agent-15/16）报 13 项（3🔴+10🟡/💭），全部可避免——复盘共性根因 + 预防分流，防同类问题再靠审查兜底

## 报错点与修复回顾

| # | 报错 | 修复 | 根因 |
|---|------|------|------|
| 🔴-1 | spec/design `P:/F:` 被 no-user-path 判盘符（check 2 error） | 文档改写 `P:`base64 / `F:`path | 文档写完未跑 check |
| 🔴-2 | AGENTS.md 节奏段漏 07（只改结构树） | 补节奏段 | checklist 形式化勾选 |
| 🔴-3 | paddle.ts env 名残留（SCREEN_MCP_* 改一半） | 补改 OCR_*（3 处） | 适配后未 grep 残留 |
| 🟡-4 | spec/design 接口定义与 types.ts 不符 | 文档同步实际类型 | 三件套凭记忆写 |
| 🟡-5 | 验收 grep 措辞实际 9 处命中 | 措辞加豁免说明 | 验收标准未实测 |
| 🟡-6 | baseline 声称登记但为空 | spec 措辞修正 | 文档承诺未核实 |
| 🟡-8 | types.ts 死代码（ENV 等 3 类型未消费） | 删除 + 注释 | 写完未查引用 |
| 🟡-9 | ocr 零依赖未进 module-boundaries | check.config 加红线 | 可代码化未登记 |
| 🟡-10 | 文档名 vs 目录名不一致（2 warning） | 改名对齐 + 引用更新 | 命名未对齐 |

## 共性根因（5 个，全部已知规则未执行）

1. **写文档后不立即跑 check**——check 是秒级，3 项（🔴-1/🟡-5/🟡-10）本可自我拦截
2. **适配不彻底，参考源残留没 grep**——改 env 名/路径后应 `grep` 参考源特征词（SCREEN_MCP/NUPHUS/APPDATA/mcp_service）
3. **checklist 形式化勾选**——"AGENTS 同步"勾前应实际 git diff 核对
4. **三件套凭记忆写**——接口定义/验收标准应对照实际代码 grep
5. **可代码化约束没进 check**——spec 写"零依赖"时应同步 module-boundaries（"能进 check 就标 🔒"）

**核心洞察**：全部是**已知规则未在正确时机执行**（不是不知道，是拖/跳/形式化）——审查 agent 兜底发现了，但 80% 本可自我拦截。

## 预防分流（踩坑闭环 = 预防分流，不是记录堆积）

### 🔒 可代码化 → check（已进/待进）

| 预防 | 落点 | 状态 |
|------|------|------|
| ocr 零依赖红线 | check.config.json module-boundaries（`ocr→*`） | ✅ 已登记（审查后） |
| 文档协议前缀写法（`P:`base64 非 `P:/`） | reviewer 已知坑（openhandsocr-reviewer） | ✅ 已固化 |

### 📖 流程约束（高频，进开发流程 skill）

| 预防 | 时机 | 说明 |
|------|------|------|
| **文档写完立即跑 check** | spec/design/plan 每个文档写完 | check 秒级；P:/F: 误判、grep 措辞、文档名 warning 全可自拦 |
| **适配后 grep 参考源特征词** | 复制实现 + 适配后 | `grep -rn "SCREEN_MCP\|NUPHUS\|APPDATA\|mcp_service\|openhand_service" <新模块>/` 应零残留 |
| **checklist 勾选前逐项实际核对** | plan 收尾 | git diff 对照 checklist 项（不是形式勾选） |
| **三件套对照代码写** | 写接口定义/验收标准时 | grep 实际签名（types.ts）再写文档 |

### 📝 案例留档（低频，本 postmortem）

- P:/F: 协议记法误判 no-user-path（正则 `(?<![A-Za-z0-9_])[A-Za-z]:[\\/]` 把 `P:/` 当盘符）——文档写协议前缀用 `P:`base64 格式

## 结论

- 审查报错 13 项全部可避免（无不可预防项）；根因 = 已知规则未在正确时机执行
- 预防动作 5 条：4 条进流程（文档写完跑 check / 适配后 grep / checklist 核对 / 三件套对照），1 条已代码化（module-boundaries）
- **下一步**：把"文档写完跑 check + 适配后 grep 残留 + checklist 实际核对"补进 develop-workflow skill（当前 skill 有"文档写作纪律"但未显式列这三个时机）——**✅ 已于 2026-08-09 落实**（skill「检查」节补"验证时机三连"）
