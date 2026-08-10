# Review: 16-brain-dashboard 对抗式审查报告（观测页收编）

> 时间：2026-08-10
> 场景: 观测页收编进本项目（plan 16，推翻 D2"壳静态目录"决策）实施完成后后台对抗式审查（new 实例双 agent：代码 + 文档/流程）的发现与处置落盘。

## 审查阵容

- **agent-46**（代码/spec 对照，new 实例，读 openhandsserve-reviewer.md）：静态托管安全 / 端点正确性 / transport 映射 / 开闭原则 / 错误码
- **agent-47**（文档/流程，new 实例，读 openhandsserve-doc-reviewer.md）：plan ticket / 三件套同步 / 外部资产登记 / 决策变更登记

## agent-46 发现与处置（代码）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | 静态托管 `GET /static/`（目录）→ `readFileSync` EISDIR 崩整个 serve 进程（一行请求打崩，本地 DoS） | ✅ 已修：`statSync().isFile()` 防目录 + try/catch 兜住所有 I/O 异常 → 404；`rel === ""` 直接 404；测试补"目录请求 404 + 进程仍存活"断言 |
| 2 | 🟡 | limit 参数 NaN/负数静默错误（NaN → 静默空；负数绕过 cap 100） | ✅ 已修：`parseLimit` 辅助——非法（非正整数）→ 400 显式报错；测试补 abc/-5/0 → 400 |
| 3 | 🟡 | SHELL_BASE_URL 注入 `</script>` 逃逸 → 同源 XSS（JSON.stringify 不转义 < >） | ✅ 已修：`replace(/</g, "\\u003c").replace(/>/g, "\\u003e")`；测试补恶意值注入断言 |
| 4 | 🟡 | 路径穿越防护死层（WHATWG URL 先折叠点段）+ 前缀校验无分隔符边界（同前缀兄弟目录可命中） | ✅ 已修：`root = normalize(staticDir) + sep` 分隔符边界；测试 404 断言保留（URL 折叠 + normalize 双层防护） |
| 5 | 🟡 | 观测页残留硬编码壳地址兜底 + 双重定义 + 尾斜杠双斜杠 | ✅ 已修：serve 注入前 `replace(/\/+$/, "")`；HTML 兜底保留（file:// 直开场景），值一致 |
| 6 | 💭 | 非 html 文件也先 toString 查 </head> | ✅ 已修：`extname === ".html"` 门控后再转 |
| 7 | 💭 | readFileSync 同步阻塞事件循环 | 📋 接受（文件极小；try/catch 已兜异常） |
| 8 | 💭 | next_page_id 忽略、历史 >100 截断 | 📋 注释登记（观测页初始加载可接受，分页留后续） |
| 9 | 💭 | import.meta.dirname 需 Node ≥20.11 无 engines 兜底 | 📋 接受（项目已用 Node 24） |
| 10 | 💭 | 深 import trace-recorder（非门面） | 📋 前序已有（trace 移植时引入），非本次引入 |

## agent-47 发现与处置（文档/流程）

| # | 级别 | 发现 | 处置 |
|---|------|------|------|
| 1 | 🔴 | serve 模块 spec + design 未随收编同步（3 端点/6 test/无 staticDir/无新错误码/无"观测页收编"决策登记——三件套断裂） | ✅ 已修：spec 功能范围 6 端点 + 测试接缝 12 test + 接口定义 staticDir/shellBaseUrl + 端点形态/错误码 + 决策表"观测页收编"行 + trace-recorder 过时决策修正；design 目标终态/架构图同步 |
| 2 | 🟡 | plan 16 状态行"待实施"与已开工不符（认领机制未执行） | ✅ 已修：改"进行中"→ 收尾改"已完成" |
| 3 | 🟡 | brain-dashboard spec 决策关系行残留旧 D2 表述（"静态宿主"，同文件自相矛盾） | ✅ 已修：改"观测页收编进本项目 serve 托管 + WS 直连壳" |
| 4 | 💭 | coderead/architecture/birdview.md 大改混入 plan 16 范围 | ✅ 拆独立 commit（架构图重生成是另一任务） |
| 5 | 💭 | plan 16 Step 1 行数 376 → 实际 382 | ✅ 已修 |
| 6 | 💭 | spec D5 行残留 brain-events（预存残留） | ✅ 顺手修正（决策表动过就一并清） |

## 合规确认（做得对的）

- **开闭原则**：COMMANDS 注册表零改动；新端点全走 client 公开方法（list/sessionEvents），未触碰 transport 私有
- **投影字段完整**：sessions 投影覆盖观测页全部依赖（id/execution_status/title/created_at）
- **错误透传**：catch 先判 e.code 原样透传，兜底码 ERR_OPENHANDS_SERVE_ 前缀
- **零新依赖**：仅 node:fs/node:path/node:http 内置
- **页面自身 XSS 面**：事件渲染全 textContent，无 innerHTML 注入执行点
- **D2 推翻登记完整**：用户原话 + 理由 + 落点 + 日期；外部资产登记（阶段 3 import）双 spec 一致
- **no-user-path**：静态资产无盘符/主目录硬编码

## 统计

| 级别 | 数量 | 处置 |
|------|------|------|
| 🔴 阻塞项 | 2 | 全部修复 |
| 🟡 建议项 | 6 | 全部修复 |
| 💭 小改进 | 7 | 3 修复（非 html toString 门控/行数/残留），4 落盘追踪 |
