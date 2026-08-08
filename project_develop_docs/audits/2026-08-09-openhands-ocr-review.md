# Review: 07-openhands-ocr 对抗式审查报告

> 时间：2026-08-09
> 场景: 07-openhands-ocr 实施完成后后台对抗式审查（new 实例双 agent：代码/spec + 文档/流程）的发现与处置落盘——SKILL「对抗式审查」要求审查结论写入审查报告（audits/）

## 审查阵容

- **agent-15**（代码/spec 对照，**new 实例**，读 `openhandsocr-reviewer.md`）：spec 决策表 7 条 / parseV6Dict 坑位 / 双通道合并 / env 注入 / WinOcrServer 边界
- **agent-16**（文档/流程，**new 实例**，读 `openhandsocr-doc-reviewer.md`）：plan ticket / 三件套一致性 / 依赖治理 / no-user-path / git 治理

**实例选择**：两 agent 均 new（不 resume）——沿用"审查一律新实例"拍板。

## 核心发现与处置

### 🔴 阻塞（验收前修）

| # | 发现 | 处置 |
|---|------|------|
| 1 | **`P:/F:` 协议记法被 no-user-path 误判盘符**（spec:59 + design:39 mermaid 边标签，`P:/` 命中 DRIVE_PATH_RE）→ check 2 error | 文档改写为 `P:`base64 / `F:`path（绕开正则，与接口定义/代码注释同款写法） |
| 2 | **AGENTS.md 移植节奏段未同步 07**（只同步了结构树） | 节奏段补"→ OCR 感知引擎（src/ocr/，07 已移植，独立零依赖不注册）" |
| 3 | **paddle.ts env 名移植残留**（:142 `SCREEN_MCP_MODEL_VERSION` / :199 错误消息 `SCREEN_MCP_MODELS_DIR`——`OCR_MODEL_VERSION=v4` 在 `create({modelsDir})` 路径失效） | 改 `OCR_MODEL_VERSION` / `OCR_MODELS_DIR`（含注释 :140） |

### 🟡 处置（验收前修）

| # | 发现 | 处置 |
|---|------|------|
| 4 | spec/design 接口定义与 types.ts 不一致（OcrBlock source/conf 必填 vs 实际拆 OcrBlock+UiElement；qualityScore 返回签名；lang/ms 可选性） | spec/design 接口段同步实际 types.ts（UiElement 拆分 + qualityScore 返回 {score,reasons} + 可选字段） |
| 5 | 验收 grep 标准无法达成（实测 9 处命中：测试字体路径/homedir import/APPDATA env） | 验收措辞修订（豁免测试文件 + 函数/env 访问——与 check no-user-path 语义一致） |
| 6 | baseline 声称"登记"但为空 | spec 措辞改（homedir()/APPDATA 是函数/env 访问非字面量，不命中，无需登记） |
| 7 | designs/README 索引超前标"已完成"（plan 进行中） | 处置完成后统一改（本次收尾同步） |
| 8 | types.ts 单一事实源被绕过（ENV/PaddleOcrOptions/WinOcrServerOptions 死代码 + import 时快照语义不一致） | 删死代码（ENV/PaddleOcrOptions/WinOcrServerOptions），types.ts 注明显路径解析实现处自含 |
| 9 | **module-boundaries 未登记 ocr 零依赖红线**（可进 check 却靠 reviewer grep 手工查） | check.config.json moduleBoundaries.rules 加 `{from:"ocr", to:"*"}` |
| 10 | 文档名 openhands-ocr.md vs 目录 src/ocr 不一致（check 2 warning） | 改名对齐：specs/modules/ocr.md + designs/ocr.md + plans/07-ocr.md + 全部引用更新 |

### 💭 处置（低成本修）

| # | 发现 | 处置 |
|---|------|------|
| 11 | 错误码前缀歧义（ERR_OCR_* vs TS 侧 ERR_SCREEN_MCP_*） | spec 约束补 TS 侧前缀（沿用参考源） |
| 12 | win-ocr.py/paddle.ts 头注释残留参考源路径 | 修正（.mypi/ocr-venv / src/ocr） |
| 13 | 5 文件（detect/recognize/bmp/upscale/gb2312/merge）头部未标移植来源 | 统一插入"移植自参考源（参考源 = MYPI_REF）"标注 |
| 14 | package.json `^1.20.1` 范围 vs 参考源锁定 | 精确锁定 `1.20.1`（原生模块防漂移） |
| 15 | winOcrImage(10s) vs winOcrImageAsync(15s) 超时不一致 | 统一 10s |
| 16 | resolveVenvPy 死代码（candidates[1] 恒非空） | 保留（"python"回退不可达但无害） |

## 合规确认（做得对的，实测证据）

- **parseV6Dict 原样移植**：diff 与参考源仅头注释/env 名差异，逻辑零改动；坑位测试覆盖（`''` 转义 + U+3000 + <100 报错）；**真实模型解析 18708 字符 + 中文识别实测正确**（"你好世界 hello 123" conf 0.998，57ms）
- **双通道实测**：Paddle（英文 0.98/中文 0.99）+ win-ocr.py（新 venv 234ms）双通道真实推理通过
- **零依赖**：src/ocr/ 仅 node builtins + onnxruntime-node（grep 实证）+ module-boundaries 红线登记
- **best-effort**：winOcrImage/Async 失败 {ok:false} 不抛；win-ocr.py --serve 单次失败不退出
- **WinOcrServer**：lazy/队列串行/崩溃自愈/P:F: 协议/close 幂等（mock 真实 stream，4 用例全绿）
- **env 注入**：OCR_MODELS_DIR/OCR_VENV_PY/OCR_PROJECT_ROOT 全注入；homedir/APPDATA 仅兜底
- **依赖治理**：package.json 精确锁定 + lockfile 一致；.mypi/（models 30MB + venv）gitignore 不入库
- **不注册**：无 ToolRegistry 接入

## 结论

- **两 agent 均 new 实例**：🔴 全在"文档/配置层"（P:/F: 误判、AGENTS 节奏、env 名残留、文档名对齐）——无代码逻辑级阻塞；核心（parseV6Dict/双通道/合并/best-effort）合规确认全过
- **修复后状态**：typecheck 0 错误 / verify 全绿（ocr 6+4 + 全量回归）/ check 22 项 0 错误 0 警告
- **坑分流**：parseV6Dict 坑位（历史根因）进 reviewer 已知坑；P:/F: 协议记法误判 no-user-path（文档写 `P:`base64 格式）进 reviewer 已知坑
- **提交清单**：07 三件套（改名 ocr.md/07-ocr.md）+ src/ocr/（12 文件）+ run-all/package.json/AGENTS.md/designs-README/check.config（module-boundaries）+ 2 reviewer + 本审查报告
