// =============================================================================
// src/screen-mcp/src/mcp-server.ts — stdio MCP server（小脑工具通道）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/mcp-server.ts（参考源 = MYPI_REF），
//   适配：vision import 改 ../ocr/*（复用 07 已移植 src/ocr/，不重复移植 vision 层）。
// 工具面 = SCREEN_TOOLS（16 个契约，对齐 openhand_service/tools/types.ts；15 暴露 + screen_window_move 内部原语，plan 56 +screen_input_method + plan 59 screen_icons YOLO）。
// 实现分层（design §4/§5）：
//   - screen_perceive：截图（GDI）→ win OCR（Python 子进程，英文准）→ 消化摘要
//   - screen_perceive_region：区域截图 → Paddle det+批量 rec（中文准）→ 双通道合并
//   - screen_icons：区域截图 → YOLO 图标检测（本地 onnx，plan 59）→ 像素框 + 置信度
//   - 确定性原语（标题/激活/布局/清遮挡/输入）：Win32 FFI 直调，不依赖 OCR
// =============================================================================

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";

import { contentFingerprint, diffRows, inferContentRect, rowFingerprint, ScreenshotCache, type ContentRect } from "./cache.ts";
import { digestPerceive, LOW_CONF_THRESHOLD } from "./digest.ts";
import type { CmdResult, OcrBlock, PerceiveResult, UiElement, WindowTitleResult } from "./types.ts";
import { IOU_THRESHOLD, mergeOcrTexts, qualityScore, rectIou } from "../../ocr/merge.ts";
import { scaleRgbaNearest, unionLowConfBox } from "../../ocr/upscale.ts";
import { PaddleOcr } from "../../ocr/paddle.ts";
import { winOcrAvailable, WinOcrServer } from "../../ocr/win-ocr.ts";
import {
  captureScreenRegion,
  captureWindow,
  getForegroundHwnd,
  getForegroundInputMethod,
  getScreenSize,
  getWorkArea,
  getWindowRect,
  getWindowTitle,
  isWindow,
  keyPress,
  listWindows,
  mouseClick,
  mouseDoubleClick,
  setForegroundWindow,
  setWindowPos,
  showWindow,
  sleep,
  typeText,
  VK,
} from "./win32/ffi.ts";
import { GdiCaptureSession } from "./win32/capture-session.ts";
import { YoloEngine } from "./vision/yolo.ts";

/** 截图辅助（design 2.5）：优先会话复用（消除 GDI 上下文重建），失败回退一次性捕获 */
function captureWithSession(ctx: ScreenToolContext, x: number, y: number, w: number, h: number): Buffer {
  if (ctx.captureSession) {
    const bmp = ctx.captureSession.capture(x, y, w, h);
    if (bmp) return bmp;
  }
  return captureScreenRegion(x, y, w, h);
}

// ---------------------------------------------------------------------------
// MCP 协议（JSON-RPC 2.0 over stdio）
// ---------------------------------------------------------------------------

interface McpRequest {
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

interface ToolCallParams {
  name: string;
  arguments?: Record<string, unknown>;
}

function send(obj: unknown): void {
  stdout.write(JSON.stringify(obj) + "\n");
}

function respond(id: number | string | null | undefined, result: unknown): void {
  if (id === undefined || id === null) return; // 通知（无 id）不响应
  send({ jsonrpc: "2.0", id, result });
}

function respondError(id: number | string | null | undefined, code: number, message: string): void {
  if (id === undefined || id === null) return;
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

// ---------------------------------------------------------------------------
// 工具实现
// ---------------------------------------------------------------------------

export interface ScreenToolContext {
  /** Paddle 引擎（懒加载单例） */
  getPaddle(): Promise<PaddleOcr>;
  /** YOLO 图标检测引擎（plan 59 惰性单例；null = 模型缺失/加载失败——降级不阻断） */
  getYolo(): Promise<YoloEngine | null>;
  /** 截图缓存（指纹命中不重跑 OCR） */
  cache: ScreenshotCache;
  /** 常驻 win OCR 进程（S12，null = 环境不可用，Paddle 兜底） */
  winOcr: WinOcrServer | null;
  /** GDI 截图会话（design 2.5，null = 会话不可用，回退一次性捕获） */
  captureSession: GdiCaptureSession | null;
}

/** 临时目录（截图落盘供 win-ocr.py 读取；不硬编码） */
function ensureTempDir(): string {
  const dir = join(process.cwd(), ".mypi", "temp");
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ---------------------------------------------------------------------------
// S10 自动放大重识别（P1.3：低置信/低响应区域 2x 放大再跑 Paddle）
// ---------------------------------------------------------------------------

/**
 * 屏幕区域 2x 放大重识别（S10）：截图 → 像素放大 2x → Paddle det+rec → 屏幕坐标块。
 * 放大后 det 从 8px 字 → 16px，检测/识别率显著提升（design §4.5）。
 */
async function ocrUpscaledScreen(
  ctx: ScreenToolContext,
  screenBox: { x: number; y: number; w: number; h: number },
  scale = 2,
): Promise<OcrBlock[]> {
  const bmp = captureWithSession(ctx, screenBox.x, screenBox.y, screenBox.w, screenBox.h);
  const { decodeBmp } = await import("../../ocr/bmp.ts");
  const img = decodeBmp(bmp);
  if (img.width === 0 || img.height === 0) return [];
  const big = scaleRgbaNearest(img.rgba, img.width, img.height, scale);
  const blocks = await ctx.getPaddle().then((p) => p.ocrRgba(big.rgba, big.width, big.height));
  // 坐标还原：放大图内坐标 / scale + 屏幕区域偏移
  return blocks.map((b) => ({
    text: b.text,
    x: Math.round(b.x / scale + screenBox.x),
    y: Math.round(b.y / scale + screenBox.y),
    w: Math.round(b.w / scale),
    h: Math.round(b.h / scale),
    conf: b.conf,
  }));
}

/**
 * 低置信块替换（S10）：第一轮合并结果中 conf < 阈值的 paddle 块
 * → 并集放大重识别 → **质量择优替换**（放大结果 qualityScore 高于原块才替换，
 *   防"图形区被高置信乱码顶替"——放大后 conf 高但文本仍乱码时保留原块与 low_conf 信号）。
 * 返回最终元素表（放大无结果/无质量提升时原样返回——best-effort，不阻塞）。
 */
async function retryLowConf(
  ctx: ScreenToolContext,
  merged: UiElement[],
  offset: { x: number; y: number },
  imgW: number,
  imgH: number,
): Promise<UiElement[]> {
  const lowConfElems = merged.filter((e) => e.source === "paddle" && e.conf !== undefined && e.conf < LOW_CONF_THRESHOLD);
  if (lowConfElems.length === 0) return merged;
  const box = unionLowConfBox(lowConfElems, imgW, imgH);
  if (!box) return merged;
  const up = await ocrUpscaledScreen(ctx, {
    x: offset.x + box.x,
    y: offset.y + box.y,
    w: box.w,
    h: box.h,
  });
  if (up.length === 0) return merged;
  // 放大结果还原为截图内坐标（减去屏幕偏移）
  const upLocal: UiElement[] = up.map((b) => ({
    ...b,
    x: b.x - offset.x,
    y: b.y - offset.y,
    kind: "text",
    source: "paddle" as const,
  }));
  // 质量择优替换：每个放大块找 IoU 最大的低置信块，放大块质量分更高才替换
  const replaced = new Map<UiElement, UiElement>();
  for (const upEl of upLocal) {
    let bestLow: UiElement | null = null;
    let bestIou = 0;
    for (const low of lowConfElems) {
      if (replaced.has(low)) continue;
      const iou = rectIou(upEl, low);
      if (iou > bestIou) {
        bestIou = iou;
        bestLow = low;
      }
    }
    if (bestLow && bestIou > IOU_THRESHOLD) {
      const upScore = qualityScore(upEl.text, upEl.conf).score;
      const lowScore = qualityScore(bestLow.text, bestLow.conf).score;
      if (upScore > lowScore) {
        replaced.set(bestLow, upEl);
      }
    }
  }
  if (replaced.size === 0) return merged;
  const result = merged.filter((e) => !replaced.has(e));
  for (const upEl of replaced.values()) result.push(upEl);
  result.sort((a, b) => a.y - b.y || a.x - b.x);
  return result;
}

/** 全图/窗口感知：截图 → Paddle v6 + win OCR 并行（S9）→ IoU 择优合并 → 消化摘要 */
async function perceiveFull(
  ctx: ScreenToolContext,
  args: Record<string, unknown>,
): Promise<PerceiveResult> {
  const targetHwnd = args.target_hwnd !== undefined ? Number(args.target_hwnd) : undefined;
  const roi = String(args.roi ?? "auto");
  const focus = targetHwnd !== undefined ? `window:${targetHwnd}` : "fullscreen";

  // design 2.6 ROI content：有内容区记忆（或显式 content）时，只 OCR 内容区——
  // 省工具栏/状态栏 OCR 量 + 给 LLM 干净输入（间接收益：决策准 → 少感知）。
  if (targetHwnd !== undefined) {
    const rect = getWindowRect(targetHwnd);
    if (rect) {
      const contentRect = roi === "content"
        ? ctx.cache.getContentRect(focus, rect.width, rect.height)
        : (roi === "window" ? null : ctx.cache.getContentRect(focus, rect.width, rect.height)); // auto
      if (contentRect) {
        const result = await perceiveContent(ctx, targetHwnd, focus, contentRect);
        // content 感知后更新记忆（内容区可能漂移）
        if (result.ok && result.targets.length >= 3) {
          const newRect = inferContentRect(result.targets, rect.width, rect.height);
          if (newRect) ctx.cache.setContentRect(focus, newRect, rect.width, rect.height);
        }
        return result;
      }
    }
  }

  // 截图（GDI）：窗口级用 PrintWindow，全屏用 BitBlt（实际屏幕尺寸）
  let bmp: Buffer;
  let origin = { x: 0, y: 0 }; // 截图左上角的屏幕坐标（行带截图/放大偏移用）
  if (targetHwnd !== undefined) {
    const rect = getWindowRect(targetHwnd);
    if (!rect) return { ok: false, window_focus: focus, no_progress: false, consecutive_same: 0, content_changed: true, elements_count: 0, ocr_count: 0, blank_region: true, errHits: [], texts: [], targets: [], error: `ERR_SCREEN_MCP_WINDOW: 窗口 ${targetHwnd} rect 获取失败` };
    bmp = captureWindow(targetHwnd, rect.width, rect.height);
    origin = { x: rect.x, y: rect.y };
  } else {
    const { getScreenSize } = await import("./win32/ffi.ts");
    const size = getScreenSize();
    bmp = captureWithSession(ctx, 0, 0, size.width, size.height);
  }

  // 缓存指纹
  const { decodeBmp } = await import("../../ocr/bmp.ts");
  const img = decodeBmp(bmp);
  const fp = contentFingerprint(img.rgba);
  const cached = ctx.cache.get(focus, fp);
  if (cached) return cached as PerceiveResult;

  // design 2.1-2.2 行级 diff：整图指纹 miss（内容变了）→ 比较行指纹，
  // 只 OCR 变化行带，未变行复用上次结果（滚动/局部变化场景数量级提速）。
  const rowFps = rowFingerprint(img.rgba, img.width, img.height);
  const baseline = ctx.cache.getRowBaseline(focus);
  const changed = diffRows(rowFps, baseline?.fingerprints ?? null);
  if (changed !== null && changed.length > 0 && baseline) {
    const merged = await ocrChangedRows(ctx, changed, img, origin, baseline.elements as UiElement[] | undefined);
    if (merged) {
      const result = digestPerceive({ elements: merged, focus });
      ctx.cache.set(focus, fp, result);
      ctx.cache.setRowBaseline(focus, rowFps, result, merged);
      return result;
    }
    // ocrChangedRows 失败（行带截图/识别异常）→ 回退全量（不阻断）
  }

  // S9 全并行：Paddle v6 + win OCR 同时跑（S12：win 走常驻进程，无 Python 启动）
  // design 2.4：放大重试与 win OCR 并行——放大 promise 链式依赖 Paddle（首轮输出即知
  //   低置信块），Paddle 完成后立即启动放大，与尚未完成的 win OCR 并行，主链路无
  //   "合并后再放大"的额外串行段。
  const shotPath = join(ensureTempDir(), `screen-mcp-perceive-${Date.now()}.bmp`);
  writeFileSync(shotPath, bmp);
  let offset = { x: 0, y: 0 };
  if (targetHwnd !== undefined) {
    const rect = getWindowRect(targetHwnd);
    if (rect) offset = { x: rect.x, y: rect.y };
  }
  const paddleP = ctx.getPaddle().then((p) => p.ocrRgba(img.rgba, img.width, img.height));
  const winP = ctx.winOcr ? ctx.winOcr.ocr(shotPath) : Promise.resolve({ ok: false, lines: [] });
  // 放大 promise：依赖 paddleP（低置信块坐标），完成后立即启动放大，与 winP 并行
  const upP = paddleP.then((paddle) => {
    const lowConfPaddle = paddle.filter((e) => e.conf !== undefined && e.conf < LOW_CONF_THRESHOLD);
    const box = unionLowConfBox(lowConfPaddle, img.width, img.height);
    if (!box) return [] as OcrBlock[];
    return ocrUpscaledScreen(ctx, { x: offset.x + box.x, y: offset.y + box.y, w: box.w, h: box.h });
  });
  const [paddle, win, up] = await Promise.all([paddleP, winP, upP]);
  const winLines = win.ok ? win.lines : [];

  // IoU 区域择优合并（S9）：Paddle 中文/英文 + win 小字英文，重叠块择优
  const merged = mergeOcrTexts(paddle, winLines);
  // design 2.4：放大结果（与 win OCR 并行取得）→ 质量择优替换低置信块
  //   （坐标：up 是屏幕坐标，减 offset 还原为截图内坐标；与 retryLowConf 内部逻辑一致）
  let finalElems = merged;
  if (up.length > 0) {
    const upLocal: UiElement[] = up.map((b) => ({
      ...b,
      x: b.x - offset.x,
      y: b.y - offset.y,
      kind: "text",
      source: "paddle" as const,
    }));
    // 质量择优替换：放大块找 IoU 最大的低置信块，放大块质量分更高才替换
    const lowConfElems = merged.filter((e) => e.source === "paddle" && e.conf !== undefined && e.conf < LOW_CONF_THRESHOLD);
    const replaced = new Map<UiElement, UiElement>();
    for (const upEl of upLocal) {
      let bestLow: UiElement | null = null;
      let bestIou = 0;
      for (const low of lowConfElems) {
        if (replaced.has(low)) continue;
        const iou = rectIou(upEl, low);
        if (iou > bestIou) {
          bestIou = iou;
          bestLow = low;
        }
      }
      if (bestLow && bestIou > IOU_THRESHOLD) {
        const upScore = qualityScore(upEl.text, upEl.conf).score;
        const lowScore = qualityScore(bestLow.text, bestLow.conf).score;
        if (upScore > lowScore) {
          replaced.set(bestLow, upEl);
        }
      }
    }
    if (replaced.size > 0) {
      finalElems = merged.filter((e) => !replaced.has(e));
      for (const upEl of replaced.values()) finalElems.push(upEl);
      finalElems.sort((a, b) => a.y - b.y || a.x - b.x);
    }
  }
  const result = digestPerceive({ elements: finalElems, focus });
  ctx.cache.set(focus, fp, result);
  ctx.cache.setRowBaseline(focus, rowFps, result, finalElems);
  return result;
}

/**
 * design 2.2 变化行 OCR：只截变化行带识别，与未变行基线结果合并。
 * 返回合并后的元素列表；任一步失败返回 null（调用方回退全量）。
 * 坐标换算：基线结果是窗口/全屏相对坐标（0 起），行带截图也用相对坐标（不叠加 origin）——
 * 合并后元素坐标保持相对坐标系，digest 与现状一致。
 */
async function ocrChangedRows(
  ctx: ScreenToolContext,
  changedRows: number[],
  img: { rgba: Uint8Array; width: number; height: number },
  origin: { x: number; y: number },
  baselineElements: UiElement[] | undefined,
): Promise<UiElement[] | null> {
  try {
    const rowH = 32; // 与 rowFingerprint 默认一致（design 2.1 可配 SCREEN_MCP_ROW_H）
    const { decodeBmp } = await import("../../ocr/bmp.ts");
    const { mergeOcrTexts } = await import("../../ocr/merge.ts");

    // 合并相邻变化行 → 连续带（减少截图次数：相邻行并成一块）
    const bands: Array<{ y0: number; y1: number }> = [];
    for (const r of changedRows) {
      const y0 = r * rowH;
      const y1 = Math.min(img.height, y0 + rowH);
      const last = bands[bands.length - 1];
      if (last && y0 <= last.y1 + 1) last.y1 = y1;
      else bands.push({ y0, y1 });
    }

    const changedBlocks: UiElement[] = [];
    for (const band of bands) {
      const h = band.y1 - band.y0;
      // 行带截图（屏幕绝对坐标：origin + 相对偏移）；Buffer 直传 win OCR（design 2.3，不落盘）
      const bandBmp = captureWithSession(ctx, origin.x, band.y0, img.width, h);
      const bandImg = decodeBmp(bandBmp);
      const [paddle, win] = await Promise.all([
        ctx.getPaddle().then((p) => p.ocrRgba(bandImg.rgba, bandImg.width, bandImg.height)),
        ctx.winOcr ? ctx.winOcr.ocr(bandBmp) : Promise.resolve({ ok: false, lines: [] }),
      ]);
      const winLines = win.ok ? win.lines : [];
      const merged = mergeOcrTexts(paddle, winLines);
      // 行带元素坐标还原到窗口相对坐标（带 y 偏移）
      for (const blk of merged) {
        changedBlocks.push({ ...blk, y: blk.y + band.y0, x: blk.x });
      }
    }

    // 基线元素（未变行）保留——用完整 elements（非 digest 截断的 targets，code-review 🟡1）
    const keep: UiElement[] = (baselineElements ?? [])
      .filter((t) => {
        const row = Math.floor(t.y / rowH);
        return !changedRows.includes(row);
      })
      .map((t) => ({ text: t.text, x: t.x, y: t.y, w: t.w, h: t.h, kind: t.kind ?? "text", source: t.source ?? "win" }));
    const mergedAll = [...keep, ...changedBlocks];
    return mergedAll.length > 0 ? mergedAll : null;
  } catch (e) {
    console.error(`[screen-mcp] ocrChangedRows 失败，回退全量: ${(e as Error)?.message}`);
    return null;
  }
}

/**
 * design 2.6 ROI content：只 OCR 窗口内容区（相对窗口坐标 → 屏幕坐标截图）。
 * 返回 digest；元素坐标保持窗口相对（与 perceiveFull window 模式一致，小脑无需区分）。
 */
async function perceiveContent(
  ctx: ScreenToolContext,
  targetHwnd: number,
  focus: string,
  contentRect: ContentRect,
): Promise<PerceiveResult> {
  const rect = getWindowRect(targetHwnd);
  if (!rect) return digestPerceive({ elements: [], focus }); // rect 拿不到 → 空结果（回退由调用方处理）
  const screenX = rect.x + contentRect.x;
  const screenY = rect.y + contentRect.y;

  const bmp = captureWithSession(ctx, screenX, screenY, contentRect.w, contentRect.h);
  const { decodeBmp } = await import("../../ocr/bmp.ts");
  const img = decodeBmp(bmp);
  const fp = contentFingerprint(img.rgba);
  // content 缓存独立 key（避免与整窗口缓存互相覆盖；digest focus 保持 window: 语义——内容变化信号按窗口）
  const cacheKey = `${focus}:content`;
  const cached = ctx.cache.get(cacheKey, fp);
  if (cached) return cached as PerceiveResult;

  const shotPath = join(ensureTempDir(), `screen-mcp-content-${Date.now()}.bmp`);
  writeFileSync(shotPath, bmp);
  const [paddleBlocks, win] = await Promise.all([
    ctx.getPaddle().then((p) => p.ocrRgba(img.rgba, img.width, img.height)),
    ctx.winOcr ? ctx.winOcr.ocr(shotPath) : Promise.resolve({ ok: false, lines: [] }),
  ]);
  const winLines = win.ok ? win.lines : [];
  const merged = mergeOcrTexts(paddleBlocks, winLines);
  const finalElems = await retryLowConf(ctx, merged, { x: screenX, y: screenY }, img.width, img.height);
  // 元素坐标还原为窗口相对（减窗口原点）
  const localElems = finalElems.map((e) => ({ ...e, x: e.x - rect.x, y: e.y - rect.y }));
  const result = digestPerceive({ elements: localElems, focus });
  ctx.cache.set(cacheKey, fp, result);
  return result;
}

/** 区域聚焦感知：区域截图 → Paddle + win OCR 并行（S9）→ IoU 择优合并 */
async function perceiveRegion(
  ctx: ScreenToolContext,
  args: Record<string, unknown>,
): Promise<PerceiveResult> {
  const x = Number(args.x ?? 0);
  const y = Number(args.y ?? 0);
  const width = Number(args.width ?? 100);
  const height = Number(args.height ?? 100);
  const focus = `region:${x},${y},${width}x${height}`;

  // 参数校验（防止非法 Bitmap）
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    return { ok: false, window_focus: focus, no_progress: false, consecutive_same: 0, content_changed: true, elements_count: 0, ocr_count: 0, blank_region: true, errHits: [], texts: [], targets: [], error: `ERR_SCREEN_MCP_REGION: 非法区域 ${x},${y},${width}x${height}` };
  }

  const bmp = captureWithSession(ctx, x, y, width, height);
  const { decodeBmp } = await import("../../ocr/bmp.ts");
  const img = decodeBmp(bmp);
  const fp = contentFingerprint(img.rgba);
  const cached = ctx.cache.get(focus, fp);
  if (cached) return cached as PerceiveResult;

  // S9 全并行：Paddle 聚焦 + win OCR 同区域（S12：win 走常驻进程）
  const shotPath = join(ensureTempDir(), `screen-mcp-region-${Date.now()}.bmp`);
  writeFileSync(shotPath, bmp);
  const [paddleBlocks, win] = await Promise.all([
    ctx.getPaddle().then((p) => p.ocrRgba(img.rgba, img.width, img.height)),
    ctx.winOcr ? ctx.winOcr.ocr(shotPath) : Promise.resolve({ ok: false, lines: [] }),
  ]);
  const winLines = win.ok ? win.lines : [];

  const merged = mergeOcrTexts(paddleBlocks, winLines);
  // S10 自动放大：低置信块 → 2x 放大重识别替换（区域截图 offset = 区域原点）
  const finalElems = await retryLowConf(ctx, merged, { x, y }, img.width, img.height);
  const result = digestPerceive({ elements: finalElems, focus });
  ctx.cache.set(focus, fp, result);
  return result;
}

/**
 * YOLO 图标检测（plan 59——本地 onnx，视觉通道）：区域截图（默认全屏）→ letterbox 640
 * → 推理 → decode（cxcywh→xyxy 回映射 + conf 过滤）→ NMS → 像素框列表。
 * 坐标相对所选区域左上角（与 screen_perceive_region 元素语义一致）；模型缺失/推理异常
 * → {ok:false, error}（best-effort 不阻断其他感知）。
 */
async function detectIcons(ctx: ScreenToolContext, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const size = getScreenSize();
  const x = args.x !== undefined ? Number(args.x) : 0;
  const y = args.y !== undefined ? Number(args.y) : 0;
  const width = args.width !== undefined ? Number(args.width) : size.width - x;
  const height = args.height !== undefined ? Number(args.height) : size.height - y;
  // 参数校验（防非法 Bitmap / 越界区域）
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > size.width || y + height > size.height) {
    return { ok: false, error: `ERR_SCREEN_MCP_YOLO_REGION: 非法区域 ${x},${y},${width}x${height}（屏幕 ${size.width}x${size.height}）` };
  }

  const yolo = await ctx.getYolo();
  if (yolo === null) {
    return { ok: false, error: "ERR_SCREEN_MCP_YOLO_MODEL: YOLO 引擎不可用（icon_detect.onnx 缺失或加载失败）" };
  }

  try {
    const bmp = captureWithSession(ctx, x, y, width, height);
    const { decodeBmp } = await import("../../ocr/bmp.ts");
    const img = decodeBmp(bmp);
    if (img.width === 0 || img.height === 0) {
      return { ok: false, error: "ERR_SCREEN_MCP_YOLO_CAPTURE: 截图失败（空图像）" };
    }
    const boxes = await yolo.detect(img.rgba, img.width, img.height);
    // 坐标保留区域相对（与 screen_perceive_region 元素一致）；像素取整 + conf 保留 3 位
    const icons = boxes.map((b) => ({
      x1: Math.round(b.x1),
      y1: Math.round(b.y1),
      x2: Math.round(b.x2),
      y2: Math.round(b.y2),
      conf: Math.round(b.conf * 1000) / 1000,
    }));
    return { ok: true, icons, count: icons.length };
  } catch (e) {
    return { ok: false, error: `ERR_SCREEN_MCP_YOLO: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 确定性原语：窗口标题（GetWindowTextW，毫秒级，不依赖 OCR；坑 95-2：失效 hwnd 返回 invalid:true——窗口关闭/重建后旧句柄无效） */
function windowTitle(hwnd: number): WindowTitleResult {
  const title = getWindowTitle(hwnd);
  const rect = getWindowRect(hwnd);
  if (title === null) {
    return { cmd: "window_title", ok: false, hwnd, title: null, rect: null, invalid: true };
  }
  return { cmd: "window_title", ok: true, hwnd, title, rect };
}
/** 确定性原语：窗口列表（S11，对齐 nuphus desktop_windows_list——顶层 x/y/width/height 字段，toWindows 兼容） */
function windowsList(): { windows: Array<Record<string, unknown>> } {
  const windows = listWindows().map((w) => ({
    hwnd: w.hwnd,
    title: w.title ?? "",
    x: w.rect?.x ?? 0,
    y: w.rect?.y ?? 0,
    width: w.rect?.width ?? 0,
    height: w.rect?.height ?? 0,
    visible: w.visible,
  }));
  return { windows };
}

/** 确定性原语：屏幕尺寸（S11，对齐 nuphus desktop_screen_size） */
function screenSize(): { width: number; height: number } {
  return getScreenSize();
}

/** 确定性原语：输入法检测（plan 56 布局 + plan 57 IME 模式，毫秒级零 OCR）：
 *  1) GetKeyboardLayout 布局判定（en 布局 → en，无 IME）；
 *  2) 中文布局 → **win OCR 读任务栏右下输入法指示器 label（中/英/拼）**——TSF 输入法（微软拼音 Win10/11）
 *     ImmGetConversionStatus 不可用（ImmGetContext 返回 NULL），OCR label 是可靠的中英模式判定；
 *  3) OCR 不可用/读不到 → 回退布局/Imm 结论（保守）。
 *  无前台窗口/LCID 无法判定 → {ok:true, input_method:null}。 */
async function inputMethod(ctx: ScreenToolContext): Promise<Record<string, unknown>> {
  const im = getForegroundInputMethod();
  const hwnd = im?.hwnd ?? 0;
  const title = hwnd !== 0 ? getWindowTitle(hwnd) : null;
  if (im === null) return { ok: true, input_method: null };
  if (im.input_method === "en") {
    // 英文键盘布局（无 IME）——直接 en；中文布局但 Imm 判定 en（部分输入法支持）也归此
    return { ok: true, input_method: "en", hwnd, window_title: title };
  }
  // 布局中文 → win OCR 任务栏指示器 label 兜底判中英（plan 57：TSF 输入法 Imm32 不可靠）
  const label = await detectInputMethodLabel(ctx);
  if (label !== null) return { ok: true, input_method: label, hwnd, window_title: title };
  // OCR 不可用/读不到 → 回退布局/Imm 结论
  return { ok: true, input_method: im.input_method, hwnd, window_title: title };
}

/** 输入法指示器 label 检测（plan 57：Paddle OCR + 放大 3x——任务栏小字号原尺寸读不到；
 *  实测指示器"中/英"绝对 (2303,1408) 相对 = (w-257, h-32)，取聚焦区域 (w-300, h-42, 90, 34)
 *  放大 3x 后 Paddle 高置信（≈1.0）；置信阈值 0.7 防低置信误判（如"英"误读"中(0.3)"））→ "en"|"zh"|null */
async function detectInputMethodLabel(ctx: ScreenToolContext): Promise<"en" | "zh" | null> {
  if (!ctx.captureSession) return null;
  const size = getScreenSize();
  // 任务栏右下输入法指示器聚焦区域（时钟左侧；90x34 覆盖"中/英"字 + 漂移容差）
  const W = 90, H = 34;
  const x = Math.max(0, size.width - 300);
  const y = Math.max(0, size.height - 42);
  const bmp = ctx.captureSession.capture(x, y, W, H);
  if (!bmp) return null;
  const { decodeBmp, scaleBmp } = await import("../../ocr/bmp.ts");
  const paddle = await ctx.getPaddle();
  const img = decodeBmp(scaleBmp(bmp, 3)); // 放大 3x（小字号 OCR 必需——原尺寸读不到）
  const blocks = await paddle.ocrRgba(img.rgba, img.width, img.height);
  const conf = (b: { text: string; conf?: number }) => b.conf ?? 1;
  if (blocks.some((b) => /^中$|^拼$/.test(b.text.trim()) && conf(b) >= 0.7)) return "zh";
  if (blocks.some((b) => /^(英|E|EN)$/i.test(b.text.trim()) && conf(b) >= 0.7)) return "en";
  return null;
}

/** 确定性原语：移动窗口（S11，对齐 nuphus desktop_window_move；x/y 可为 -32000 移屏外） */
function windowMove(args: Record<string, unknown>): CmdResult {
  const hwnd = Number(args.hwnd);
  const x = Number(args.x ?? 0);
  const y = Number(args.y ?? 0);
  const rect = getWindowRect(hwnd);
  const width = rect?.width ?? 800;
  const height = rect?.height ?? 600;
  const ok = setWindowPos(hwnd, x, y, width, height);
  return { cmd: "window_move", ok, hwnd, x, y };
}

/** 确定性原语：激活窗口（SetForegroundWindow + 前台校验重试 ≤2 + 点击兜底，坑 17） */
function actWindow(hwnd: number, attempts = 2): CmdResult {
  let ok = false;
  for (let i = 0; i <= attempts && !ok; i++) {
    setForegroundWindow(hwnd);
    // 前台校验（GetForegroundWindow 对比）
    const fg = getForegroundHwnd();
    ok = fg === hwnd;
    if (!ok) {
      // 前台锁：先 ShowWindow 再重试
      showWindow(hwnd, 9); // SW_RESTORE
      setForegroundWindow(hwnd);
      const fg2 = getForegroundHwnd();
      ok = fg2 === hwnd;
    }
    if (!ok) {
      // 坑 17 点击兜底：API 激活失败 → 模拟点击窗口中心（注入事件被当作用户输入，
      // 突破 Windows 前台锁——后台进程 SetForegroundWindow 被拒时唯一有效路径）
      const rect = getWindowRect(hwnd);
      if (rect) {
        const cx = Math.round(rect.x + rect.width / 2);
        const cy = Math.round(rect.y + Math.min(rect.height / 2, 80)); // 点标题栏附近
        mouseClick(cx, cy);
        // 点击后再试 SetForegroundWindow + 校验
        setForegroundWindow(hwnd);
        const fg3 = getForegroundHwnd();
        ok = fg3 === hwnd;
      }
    }
  }
  return { cmd: "act", ok, hwnd };
}

/** 确定性原语：归还前台 */
function backWindow(hwnd: number): CmdResult {
  return actWindow(hwnd);
}

// ---------------------------------------------------------------------------
// 三列布局归一化（plan 36 computer_use_user_interact——归一化坐标驱动布局：
// 用户/主 agent 只配归一化占比，绝对像素 = 归一化 × 屏幕宽，工具内部算）
// 默认 1/4 1/4 1/2（参考原项目 640/640/1280 = 2560 屏宽），env OH_THREE_SCREEN_NORM 可配
// ---------------------------------------------------------------------------

/** 三列归一化宽度占比（0-1；right 隐含 = 1 - left - mid） */
export interface ThreeScreenNorm {
  left: number;
  mid: number;
}

/** env OH_THREE_SCREEN_NORM 解析（"0.25,0.25,0.5" 格式：left,mid,right，严格 3 段——与
 *  computer-use-user-interact.resolveThreeScreenNorm 一致，防同一 env 两消费方产出不一致）；未设/非法 → null */
export function envThreeScreenNorm(): ThreeScreenNorm | null {
  const raw = process.env.OH_THREE_SCREEN_NORM;
  if (raw === undefined || raw === null) return null;
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 3) return null;
  const left = parts[0]!;
  const mid = parts[1]!;
  if (!Number.isFinite(left) || !Number.isFinite(mid) || left <= 0 || mid <= 0 || left >= 1 || mid >= 1 || left + mid >= 1) {
    return null;
  }
  return { left, mid };
}

/**
 * 解析三列归一化宽度（参数优先 → env OH_THREE_SCREEN_NORM → 默认 1/4 1/4 1/2）。
 * 非法（非有限数/≤0/≥1/left+mid≥1）→ null（调用方报错，不静默回退）。可选参数单个缺失用默认 0.25。
 */
export function resolveThreeScreenNorm(args: Record<string, unknown>): ThreeScreenNorm | null {
  const pLeft = args.norm_left;
  const pMid = args.norm_mid;
  if (pLeft !== undefined || pMid !== undefined) {
    const left = pLeft !== undefined ? Number(pLeft) : 0.25;
    const mid = pMid !== undefined ? Number(pMid) : 0.25;
    if (!Number.isFinite(left) || !Number.isFinite(mid) || left <= 0 || mid <= 0 || left >= 1 || mid >= 1 || left + mid >= 1) {
      return null;
    }
    return { left, mid };
  }
  return envThreeScreenNorm() ?? { left: 0.25, mid: 0.25 };
}

/** 三列连续排布像素宽：w1 = round(left×screenWidth)，w2 = round(mid×screenWidth)，w3 = 余量铺满 */
export function computeThreeColWidths(
  screenWidth: number,
  norm: ThreeScreenNorm,
): { w1: number; w2: number; w3: number } {
  const w1 = Math.round(norm.left * screenWidth);
  const w2 = Math.round(norm.mid * screenWidth);
  const w3 = screenWidth - w1 - w2;
  return { w1, w2, w3 };
}

/** 确定性原语：布局（SetWindowPos 二列或三列——坑 62-3：高度用工作区非全屏；坑 95-2：布局前校验 hwnd 有效，失效返回明细） */
function layoutWindows(args: Record<string, unknown>): CmdResult {
  const leftHwnd = Number(args.left_hwnd);
  const rightHwnd = Number(args.right_hwnd);
  const midHwnd = Number(args.mid_hwnd ?? 0); // 三列：mid = 观测页/中间窗口
  // 坑 95-2：布局前校验 hwnd 有效性（窗口关闭/重建后旧 hwnd 失效——SetWindowPos 静默失败，大脑拿 ok:false 不知哪个失效）
  const invalid: string[] = [];
  if (!isWindow(leftHwnd)) invalid.push(`left_hwnd(${leftHwnd})`);
  if (!isWindow(rightHwnd)) invalid.push(`right_hwnd(${rightHwnd})`);
  if (midHwnd && !isWindow(midHwnd)) invalid.push(`mid_hwnd(${midHwnd})`);
  if (invalid.length > 0) {
    return {
      cmd: "layout_windows",
      ok: false,
      left_hwnd: leftHwnd,
      mid_hwnd: midHwnd,
      right_hwnd: rightHwnd,
      invalid_hwnds: invalid,
      error: `ERR_SCREEN_MCP_LAYOUT_HWND_INVALID: 窗口句柄失效: ${invalid.join(", ")}——窗口可能已关闭/重建，重新获取句柄（cu_observe {command:\"hwnd\"} 或重新枚举窗口）再 layout`,
    };
  }
  const wa = getWorkArea(); // 工作区（排除任务栏），坑 62-3
  const H = wa.height;
  if (!midHwnd) {
    // 二列：半屏（保持现行为；mid 缺失时忽略 norm 参数——向后兼容）
    const half = Math.floor(wa.width / 2);
    const okL = setWindowPos(leftHwnd, 0, 0, half, H);
    const okR = setWindowPos(rightHwnd, half, 0, wa.width - half, H);
    return { cmd: "layout_windows", ok: okL && okR, left_hwnd: leftHwnd, right_hwnd: rightHwnd, mode: "2col" };
  }
  // 三列：归一化宽度 × 屏幕宽（plan 36——默认 1/4 1/4 1/2，env OH_THREE_SCREEN_NORM 可配）
  const norm = resolveThreeScreenNorm(args);
  if (norm === null) {
    return { cmd: "layout_windows", ok: false, left_hwnd: leftHwnd, mid_hwnd: midHwnd, right_hwnd: rightHwnd, error: "ERR_SCREEN_MCP_LAYOUT: 非法归一化参数 norm_left/norm_mid（需 0-1 且 left+mid<1）" };
  }
  const screenWidth = getScreenSize().width;
  const { w1, w2, w3 } = computeThreeColWidths(screenWidth, norm);
  const okL = setWindowPos(leftHwnd, 0, 0, w1, H);
  const okM = setWindowPos(midHwnd, w1, 0, w2, H);
  const okR = setWindowPos(rightHwnd, w1 + w2, 0, w3, H);
  // 三列窗口不重叠（0-w1 / w1-w1+w2 / w1+w2-屏幕宽），无需置顶——置顶 mid 会把
  // VS Code（小脑操作目标）挤下去。z-order 不影响不重叠窗口的可见性（坑 64 修正）。
  return { cmd: "layout_windows", ok: okL && okM && okR, left_hwnd: leftHwnd, mid_hwnd: midHwnd, right_hwnd: rightHwnd, mode: "3col", norm_left: norm.left, norm_mid: norm.mid, screen_width: screenWidth };
}

/** 确定性原语：清遮挡（把覆盖目标中心且标题不含关键词的全屏窗口移出屏幕） */
function clearObstacles(args: Record<string, unknown>): CmdResult {
  const targetHwnd = Number(args.target_hwnd);
  const targetKeyword = String(args.target_keyword ?? "");
  const windows = listWindows();
  const target = windows.find((w) => w.hwnd === targetHwnd);
  if (!target || !target.rect) {
    return { cmd: "clear_obstacles", ok: false, obstacles_found: 0, moved: [], error: "ERR_SCREEN_MCP_TARGET: 目标窗口未找到" };
  }
  const cx = target.rect.x + target.rect.width / 2;
  const cy = target.rect.y + target.rect.height / 2;
  const moved: Array<{ hwnd: number; title: string }> = [];
  for (const w of windows) {
    if (w.hwnd === targetHwnd || !w.rect || !w.visible) continue;
    const title = w.title ?? "";
    if (title.includes(targetKeyword)) continue;
    // 只移接近全屏的窗口（≥90% 屏幕面积），普通窗口绝不碰
    const isFullscreen = w.rect.width >= 2304 && w.rect.height >= 1296; // 2560*0.9 x 1440*0.9
    if (!isFullscreen) continue;
    const covers = w.rect.x <= cx && cx <= w.rect.x + w.rect.width && w.rect.y <= cy && cy <= w.rect.y + w.rect.height;
    if (covers) {
      setWindowPos(w.hwnd, -32000, -32000, w.rect.width, w.rect.height);
      moved.push({ hwnd: w.hwnd, title: title.slice(0, 40) });
    }
  }
  return { cmd: "clear_obstacles", ok: true, obstacles_found: moved.length, moved };
}

/** 确定性原语：点击（SetCursorPos + mouse_event；double:true = 双击——启动应用/文件关联，plan 62） */
export function click(args: Record<string, unknown>): CmdResult {
  const x = Number(args.x ?? 0);
  const y = Number(args.y ?? 0);
  const double = args.double === true;
  if (double) mouseDoubleClick(x, y);
  else mouseClick(x, y);
  return { cmd: double ? "double_click" : "click", ok: true, x, y };
}

/** 确定性原语：键盘翻页（PageDown/PageUp，滚动用） */
function scrollPage(args: Record<string, unknown>): CmdResult {
  const x = Number(args.x ?? 0);
  const y = Number(args.y ?? 0);
  const hwnd = Number(args.hwnd);
  const direction = args.direction === "up" ? "up" : "down";
  // 先点击聚焦目标区域，再翻页
  mouseClick(x, y);
  keyPress(direction === "up" ? VK.PAGEUP : VK.PAGEDOWN);
  return { cmd: "scroll_page", ok: true, x, y, hwnd, direction, confirm_with: "screen_perceive" };
}

/**
 * 解析 hotkey keys（纯函数，plan 57 抽出可单测）："ctrl,shift,v" → {modifiers, main}。
 * 修饰键（ctrl/shift/alt/win）→ modifiers；主键（单字符/pageup/pagedown/enter/tab/escape）→ main。
 * main null + modifiers 空（无任何可解析键，如 "foo"）→ 无法解析（未知键不放宽）。
 * 返回 {modifiers, main, valid}——valid=false = 无法解析（纯修饰键 valid=true：main null 但 modifiers 非空）。
 */
export function parseHotkeyKeys(keys: string): { modifiers: number[]; main: number | null; valid: boolean } {
  const parts = String(keys ?? "").split(",").map((k) => k.trim().toLowerCase());
  const modifiers: number[] = [];
  let main: number | null = null;
  for (const k of parts) {
    if (k === "ctrl" || k === "control") modifiers.push(VK.CONTROL);
    else if (k === "shift") modifiers.push(VK.SHIFT);
    else if (k === "alt") modifiers.push(VK.MENU);
    else if (k === "win") modifiers.push(VK.LWIN);
    else if (k.length === 1) {
      main = k.toUpperCase().charCodeAt(0);
    } else if (k === "pageup") main = VK.PAGEUP;
    else if (k === "pagedown") main = VK.PAGEDOWN;
    else if (k === "enter" || k === "return") main = 0x0d;
    else if (k === "tab") main = 0x09;
    else if (k === "escape" || k === "esc") main = 0x1b;
  }
  // plan 57：放宽——main null 但 modifiers 非空（纯修饰键如 ctrl,shift 切输入法）→ 合法；
  //   main null 且 modifiers 空（无任何可解析键）→ 无法解析（未知键不放宽）
  const valid = main !== null || modifiers.length > 0;
  return { modifiers, main, valid };
}

/** 确定性原语：热键（ctrl,shift,v 逗号分隔；plan 57 支持纯修饰键 ctrl,shift 切输入法） */
function hotkey(args: Record<string, unknown>): CmdResult {
  const { modifiers, main, valid } = parseHotkeyKeys(String(args.keys ?? ""));
  if (!valid) return { cmd: "hotkey", ok: false, error: "ERR_SCREEN_MCP_KEY: 无法解析按键" };
  keyPress(main, modifiers); // main null → keyPress 纯修饰路径（修饰按下+抬起，无主键）
  return { cmd: "hotkey", ok: true, keys: String(args.keys) };
}

/** 确定性原语：输入文本（人类化间隔防丢字符，pit83；hwnd 聚焦语义——schema 承诺 hwnd，
 *  先激活窗口 + 就绪等待再输入，消除"小脑以为传 hwnd 能聚焦"的契约误导；enter 参数控制是否回车） */
async function typeTextCmd(args: Record<string, unknown>): Promise<CmdResult> {
  const text = String(args.text ?? "");
  const hwnd = Number(args.hwnd ?? 0);
  if (hwnd > 0) {
    actWindow(hwnd); // 激活目标窗口（SetForegroundWindow + 校验重试 + 点击兜底）
    await sleep(300); // 聚焦就绪等待（pit83：聚焦后立即输入可能丢——地址栏未就绪）
  }
  await typeText(text, { humanize: args.humanize !== false });
  if (args.enter !== false) {
    keyPress(0x0d); // 默认回车；send:"none" 语义（消费层逐字符输入）传 enter:false
  }
  return { cmd: "type", ok: true, chars: text.length, hwnd: hwnd > 0 ? hwnd : undefined };
}

// ---------------------------------------------------------------------------
// 工具注册 + MCP 主循环
// ---------------------------------------------------------------------------

export interface ScreenTools {
  [name: string]: (args: Record<string, unknown>) => Promise<unknown>;
}

/** 启动 stdio MCP server（阻塞直到 stdin 关闭） */
export async function startMcpServer(): Promise<void> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: false });

  // Paddle 懒加载单例 + 常驻 win OCR（S12：环境不可用则 null，Paddle 兜底）
  // + GDI 截图会话（design 2.5：会话复用省上下文重建；启动失败回退一次性捕获）
  let paddlePromise: Promise<PaddleOcr> | null = null;
  let yoloPromise: Promise<YoloEngine | null> | null = null; // plan 59：YOLO 惰性单例（加载失败 → null 降级）
  const winOcr = winOcrAvailable() ? new WinOcrServer() : null;
  const captureSession = new GdiCaptureSession(null); // 屏幕 DC 会话（全屏/区域/行带）
  const sessionOk = captureSession.start();
  if (!sessionOk) console.error("[screen-mcp] GdiCaptureSession 启动失败，回退一次性截图捕获");
  const ctx: ScreenToolContext = {
    getPaddle: () => {
      if (!paddlePromise) paddlePromise = PaddleOcr.create();
      return paddlePromise;
    },
    getYolo: () => {
      if (!yoloPromise) {
        yoloPromise = YoloEngine.create().catch((e) => {
          console.error(`[screen-mcp] YOLO 引擎加载失败（screen_icons 降级不可用）: ${e instanceof Error ? e.message : String(e)}`);
          return null;
        });
      }
      return yoloPromise;
    },
    cache: new ScreenshotCache(),
    winOcr,
    captureSession: sessionOk ? captureSession : null,
  };

  const tools: ScreenTools = {
    screen_perceive: async (args) => perceiveFull(ctx, args),
    screen_perceive_region: async (args) => perceiveRegion(ctx, args),
    screen_act: async (args) => actWindow(Number(args.hwnd)),
    screen_back: async (args) => backWindow(Number(args.hwnd)),
    screen_window_title: async (args) => windowTitle(Number(args.hwnd)),
    screen_layout_windows: async (args) => layoutWindows(args),
    screen_clear_obstacles: async (args) => clearObstacles(args),
    screen_click: async (args) => click(args),
    screen_scroll_page: async (args) => scrollPage(args),
    screen_hotkey: async (args) => hotkey(args),
    screen_type: async (args) => typeTextCmd(args),
    // S11：确定性原语（消费层 nuphus 替换，对齐 desktop_windows_list/screen_size/window_move）
    screen_windows_list: async () => windowsList(),
    screen_screen_size: async () => screenSize(),
    screen_input_method: async () => inputMethod(ctx), // plan 56 布局 + plan 57 win OCR label 中英模式（TSF 输入法 Imm32 不可用兜底）
    // plan 59：YOLO 图标检测（视觉通道——OCR 文本互补；本地 onnx 推理）
    screen_icons: async (args) => detectIcons(ctx, args),
    screen_window_move: async (args) => windowMove(args),
  };

  for await (const line of rl) {
    if (!line.trim()) continue;
    let req: McpRequest;
    try {
      req = JSON.parse(line) as McpRequest;
    } catch {
      continue;
    }
    const { id, method, params } = req;

    if (method === "initialize") {
      respond(id, {
        protocolVersion: params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "screen-mcp", version: "0.1.0" },
      });
      continue;
    }
    if (method === "notifications/initialized") continue;
    if (method === "tools/list") {
      const { SCREEN_TOOLS } = await import("./types.ts");
      respond(id, { tools: [...SCREEN_TOOLS] });
      continue;
    }
    if (method === "tools/call") {
      const p = (params ?? {}) as unknown as ToolCallParams;
      const handler = tools[p.name];
      if (!handler) {
        respondError(id, -32602, `ERR_SCREEN_MCP_UNKNOWN_TOOL: 未知工具 ${p.name}（tools/list 查看）`);
        continue;
      }
      try {
        const result = await handler(p.arguments ?? {});
        send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify({ ok: false, error: msg }) }] } });
      }
      continue;
    }
    respondError(id, -32601, `ERR_SCREEN_MCP_METHOD: 未知方法 ${method}`);
  }

  // stdin 关闭（MCP client 退出）→ 释放常驻 win OCR 子进程 + 截图会话
  winOcr?.close();
  captureSession.stop();
}
