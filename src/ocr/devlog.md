# devlog: ocr（模块过程记忆——决策/坑/演进/未决）

> 本文件是 ocr（openhands-ocr）的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

（暂无/待补充）

## 决策记录

- **双通道架构**（2026-08-05 实测依据）：Paddle OCR（PP-OCRv6_small ONNX 本地推理，中文强、批量推理） + Windows winrt 子进程（英文/系统小字准）——Paddle 英文 13px 小字错乱、Windows OCR 同图 100%，互补；`merge.ts` IoU 0.2 匹配 + qualityScore 择优（conf/乱码率/完整性/长度），不重叠各自保留。
- **独立引擎零依赖**（2026-08-09 spec 拍板）：src/ocr/ 不 import 任何业务模块（module-boundaries 红线）——纯感知能力，供 screen/e2e 观测链路消费。
- **不注册**（computer-use 未注册拍板延续）：引擎层不暴露为工具/MCP。
- **parseV6Dict 原样移植**：v6 字典 YAML `''` 转义 + 全角空格 U+3000 是历史根因，勿"优化"（修复过 18708/18708 一致）。
- **S12 常驻省启动**：win-ocr.py `--serve` engine_cache 复用（实测 10ms/次 vs 一次性 139ms）。
- **best-effort 失败隔离**：win 通道失败 `{ok:false}` 不抛（错误不冒泡），Paddle 兜底。

## 坑记录

- **坑：parseV6Dict 字典解析**（v6 YAML `''` 转义 + 全角空格 U+3000）：曾致识别结果不一致（修复至 18708/18708 一致）——勿当"可优化"重写；关联 openhandsocr-reviewer 已知坑位。
- **坑：OCR 长文本读不全误判"截断"**（AGENTS.md 验证原则）：OCR 概率性长文本读不全会误判——用户观测面渲染验收必须用 CDP DOM 断言（确定性工程），OCR 只在 Agent 需要"理解内容"时用（补充诊断，非验收判据）。

## 演进里程碑

- **2026-08-09（plan 07）**：移植完成（用户拍板"移植这套 OCR 工具"）——参考源 `screen-mcp/src/vision/` + `openhand_service/tools/win-ocr.py`；对抗式审查 agent-15/16（1🔴/5🟡、3🔴/5🟡 已处置）+ postmortem 落盘 audits/
- **2026-08-05**：双通道实测 + 最佳实践研究（research `2026-08-05-1139-screen-ocr-best-practice.md`）
