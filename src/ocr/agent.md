# agent.md: openhands-ocr（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:10
> 场景: 本模块是 OCR 感知引擎（双通道）——TS PaddleOCR（中文强）+ Python winrt 子进程（英文/系统小字准），IoU 匹配择优合并。给开发本模块的 AI：先读本文件，再读 spec 决策表。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/modules/ocr.md`（决策表/双通道边界）
> 关联 README: `src/ocr/README.md`（外部认知）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| PaddleOcr 引擎（paddle.ts） | 调用方实例 | onnxruntime 本地推理；模型文件 `.mypi/models/PP-OCRv6_small`（OCR_MODELS_DIR env 覆盖） |
| WinOcrServer（win-ocr.ts） | 进程内常驻 | lazy 拉起 win-ocr.py 子进程 + 队列串行 + 崩溃自愈；`close()` 释放 |
| 合并逻辑（merge.ts） | 无状态纯函数 | IoU 0.2 匹配 + qualityScore 择优（conf/乱码率/完整性/长度） |
| 白名单（gb2312.ts） | 静态常量 | GB2312 一级字表（乱码率判定） |

> 明细见 spec §双通道边界；本模块**零业务依赖**（module-boundaries 红线：ocr → * 禁止 import 业务模块）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**感知能力** → `paddle.ts`（Paddle 通道）/ `win-ocr.ts` + `win-ocr.py`（win 通道）——双通道保持对称
- 新增**后处理** → `detect.ts` / `recognize.ts` / `upscale.ts`（纯函数，可单测）
- 新增**合并规则** → `merge.ts`（qualityScore/rectIou/lineMergePaddle——择优语义变更需实测验证）
- **不注册**（computer-use 未注册拍板延续）——引擎层不暴露为工具/MCP

> 接口签名以 `types.ts` 为单一事实源（OcrBlock/UiElement/WinOcrLine/WinOcrResult + ENV）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. **parseV6Dict 原样移植**——v6 字典 YAML `''` 转义 + 全角空格 U+3000 是历史根因，勿"优化"（修复过 18708/18708 一致）
2. win 通道失败 → `{ok:false}` 不抛（best-effort 失败隔离），Paddle 兜底
3. win-ocr.py 通信协议 `P:base64`（Buffer）/ `F:path`（string），stdin 逐行 JSON——勿改协议
4. 双通道择优是语义级问题（字符级信号到天花板）——中文择优勿再加字符级启发
5. 不硬编码路径（OCR_MODELS_DIR / OCR_VENV_PY / OCR_PROJECT_ROOT env 注入 + 平台回退）
6. 模型文件 30MB 走 `.mypi/`（gitignore），不入库
7. 错误码 `ERR_OCR_*` 前缀；错误不冒泡（best-effort 语义）
8. 新增预处理/后处理必须带纯函数单测（det/rec 前后处理可独立测）

## 文档地图

- spec: `project_develop_docs/specs/modules/ocr.md`（决策表/双通道边界）
- README: `src/ocr/README.md`（外部认知/模块结构/API）
- 审查专家: `.agents/agents/openhandsocr-reviewer.md`（spec 决策表 + parseV6Dict 坑位）
- 测试: `src/ocr/ocr.test.ts` + `src/ocr/win-ocr.test.ts`
