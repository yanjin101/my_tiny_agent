# Postmortem: screen-mcp 自研 MCP 实现（TS 技术栈，替代 nuphus 桌面层）

> 创建日期: 2026-08-05 04:30
> 场景: nuphus-mcp 桌面感知性能不合格（4.8s），自研 MCP 统一 TS 技术栈（spec S1-S7 + design + plan 全流程）

## 结论摘要

**目标达成**：区域聚焦感知 564ms vs nuphus 3.7s（**6.6 倍**），性能核心 = coarse-to-fine 聚焦。
**技术栈**：TS 统一（Paddle = onnxruntime-node + Win32 = koffi FFI + win OCR = Python 子进程保留）。

## 验证矩阵（闭环：检查所有原始目标）

| # | 目标 | 结果 | 证据 |
|---|------|------|------|
| 1 | 区域聚焦感知 ≤1.0s | ✅ 564ms | `self-test` perf-region（15 元素） |
| 2 | 双通道准确率不降 | ✅ | 中文 Paddle 识别正常（`现在agent开发流行graph engineering`），英文 win OCR 106 元素 |
| 3 | 确定性原语不依赖 OCR | ✅ | 窗口标题/枚举/屏幕尺寸全过（OCR 故障仍可用） |
| 4 | 工具面 11 契约 | ✅ | tools/list 11 个 + MCP 协议端到端 |
| 5 | 离线自包含 | ✅ | 复用 nuphus 现成模型，无外部服务 |
| 6 | 闭环验证 | ✅ | self-test 9 项 + 单测 24 项 + tsc + run-all + check 18 项全过 |

## 关键实测发现（推翻预估）

| 预估 | 实测 | 影响 |
|------|------|------|
| 批量推理 7-8x（220 框） | **仅 1.17x**（batch=4 最优，模型 batch 退化型） | 性能核心改为聚焦 |
| 固定开销 ~9ms/run | **~1.6ms/run** | batch 收益远低于预期 |
| 聚焦 20 框 ~0.3s | **0.564s**（含 win OCR 并行） | 达标（≤1.0s） |

**根因**：nuphus 3.7s = 220 框串行 rec（2.8s）+ det 全图（163ms）+ YOLO。batch 只能省固定开销；**真正数量级提升是把 Paddle 从"全图 220 框"变成"聚焦 10-20 框"**——这验证了用户 coarse-to-fine 直觉的正确性。

## 代码审查结论（5 支柱，6 项修复）

| 分级 | 问题 | 修复 |
|------|------|------|
| 🔴 | typeText 丢中文（charToVk 返回 null 静默跳过） | SendInput KEYEVENTF_UNICODE 通道 |
| 🔴 | 截图函数错误路径资源泄漏（BitBlt/GetDIBits 失败分支） | try/finally 统一释放 |
| 🟡 | FFI 函数每次调用重复解析（高频开销） | 模块级 ffi() 缓存 |
| 🟡 | region 参数无校验（非法 Bitmap 风险） | Number.isFinite + 范围检查 |
| 🟡 | perceiveFull/perceiveRegion 重复 tempDir 代码 | ensureTempDir 提取 |
| 💭 | PerceiveResult 无 error 字段（best-effort 语义不完整） | 补 error? 字段 |

## 遗留优化点（非阻塞）

1. **win OCR 727ms 中 Python 启动占 ~500ms**——常驻 Python 进程可省（spec S6 已知取舍）
2. **全图感知 1.1s 超 0.5s 目标**——同上（Python 启动），Paddle 兜底时不叠加 win OCR 可降
3. 模型升级 v4→v6（官方 5.2× CPU 宣称，需实测 v6 ONNX 导出）——独立评估项
4. YOLO 图标检测（80MB + AGPL）——不启用，图标语义后续单独评估
