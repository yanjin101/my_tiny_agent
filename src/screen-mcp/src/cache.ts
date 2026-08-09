// =============================================================================
// src/screen-mcp/src/cache.ts — 截图缓存（内容指纹不变不重跑 OCR）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/cache.ts（参考源 = MYPI_REF）
// design §6：窗口级按 (hwnd, 尺寸, 指纹)；区域级按 (区域坐标, 指纹)。
//   指纹 = 截图像素 hash（快速 FNV-1a 采样），变化即失效——滚动/窗口大小变化自然失效。
// =============================================================================

/** FNV-1a 32bit hash（对 RGBA 采样——每 64 像素取一个字节，够检测内容变化且快） */
export function contentFingerprint(rgba: Uint8Array): string {
  let h = 0x811c9dc5;
  const step = 64 * 4; // 每 64 像素采样（4 字节/像素）
  for (let i = 0; i < rgba.length; i += step) {
    h ^= rgba[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export interface CacheEntry {
  fingerprint: string;
  result: unknown;
}

/** 截图缓存：key → 指纹 → 结果。指纹相同直接返回（不重跑 OCR） */
export class ScreenshotCache {
  private cache = new Map<string, CacheEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = 16) {
    this.maxEntries = maxEntries;
  }

  /** 命中：指纹匹配返回缓存结果；否则 null */
  get(key: string, fingerprint: string): unknown | null {
    const e = this.cache.get(key);
    if (!e || e.fingerprint !== fingerprint) return null;
    return e.result;
  }

  /** 写入（覆盖旧指纹） */
  set(key: string, fingerprint: string, result: unknown): void {
    this.cache.set(key, { fingerprint, result });
    if (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  /** 清空（测试/窗口切换） */
  clear(): void {
    this.cache.clear();
    this.rowBaseline.clear();
    this.contentRects.clear();
  }

  get size(): number {
    return this.cache.size;
  }

  // -------------------------------------------------------------------------
  // 行级 diff（design 2.1-2.2）：整图指纹 miss 后，比较行指纹，只 OCR 变化行。
  // 与整图缓存同 key 同生命周期——窗口 resize/切换 clear() 一并清空。
  // -------------------------------------------------------------------------

  /** 行基线：key → 上一轮行指纹数组 + 对应 OCR 结果 + 完整元素表（未变行复用） */
  private rowBaseline = new Map<string, { fingerprints: string[]; result: unknown; elements?: unknown[] }>();

  /** contentRect 记忆：key → 内容区矩形（文本密集且变化区，design 2.6） */
  private contentRects = new Map<string, { rect: ContentRect; w: number; h: number }>();

  /** 读上一轮行基线（无则 null） */
  getRowBaseline(key: string): { fingerprints: string[]; result: unknown; elements?: unknown[] } | null {
    return this.rowBaseline.get(key) ?? null;
  }

  /** 写行基线（覆盖）；elements = 完整元素表（未变行复用，非 digest 截断的 targets） */
  setRowBaseline(key: string, fingerprints: string[], result: unknown, elements?: unknown[]): void {
    this.rowBaseline.set(key, { fingerprints, result, elements });
  }

  /** 读内容区记忆（按 key + 当前窗口尺寸；尺寸变了视为失效——窗口 resize 内容区位置可能变） */
  getContentRect(key: string, w: number, h: number): ContentRect | null {
    const e = this.contentRects.get(key);
    if (!e || e.w !== w || e.h !== h) return null;
    return e.rect;
  }

  /** 写内容区记忆 */
  setContentRect(key: string, rect: ContentRect, w: number, h: number): void {
    this.contentRects.set(key, { rect, w, h });
  }
}

/** 内容区矩形（design 2.6：从 OCR 文本分布反推——文本密集且变化区） */
export interface ContentRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 从 OCR 文本块分布反推内容区（design 2.6）：
 * 取文本块覆盖的最小外接矩形 + padding，剔除明显稀疏的边缘（工具栏/状态栏文本少且贴边）。
 * 纯函数（可单测）。空元素 → null（无法推断，走全窗口）。
 */
export function inferContentRect(
  elements: Array<{ x: number; y: number; w: number; h: number }>,
  imgW: number,
  imgH: number,
  padding = 8,
): ContentRect | null {
  if (elements.length < 3) return null; // 文本太少，不推断（避免把单个按钮当内容区）
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of elements) {
    if (e.x < minX) minX = e.x;
    if (e.y < minY) minY = e.y;
    if (e.x + e.w > maxX) maxX = e.x + e.w;
    if (e.y + e.h > maxY) maxY = e.y + e.h;
  }
  if (!Number.isFinite(minX) || minX >= maxX || minY >= maxY) return null;
  // 内容区 = 文本覆盖矩形 + padding，clamp 到图内
  const x = Math.max(0, Math.floor(minX) - padding);
  const y = Math.max(0, Math.floor(minY) - padding);
  const w = Math.min(imgW, Math.ceil(maxX) + padding) - x;
  const h = Math.min(imgH, Math.ceil(maxY) + padding) - y;
  if (w <= 0 || h <= 0) return null;
  // 内容区占比过小（<10% 面积）→ 推断不可靠（可能是单控件窗口），回退全窗口
  if ((w * h) / (imgW * imgH) < 0.1) return null;
  return { x, y, w, h };
}

/**
 * 行级指纹：按水平带（行）对 RGBA 逐行 FNV-1a 哈希，返回每行一个哈希。
 * 滚动/局部变化后大部分行指纹不变 → 只重 OCR 变化行（design 2.1）。
 * 每行采样：每 16 像素取一个字节（行内稀疏采样，够检测行内容变化且快）。
 * 行位置参与哈希（行号混入初始种子）——同内容不同行 ≠ 同指纹（防滚动位移误判"未变"）。
 */
export function rowFingerprint(rgba: Uint8Array, width: number, height: number, rowH = 32): string[] {
  const rows = Math.max(1, Math.ceil(height / rowH));
  const fps: string[] = [];
  const step = 16 * 4; // 每 16 像素采样（4 字节/像素）
  for (let r = 0; r < rows; r++) {
    // 行号混入初始种子：同一内容在不同行产生不同指纹（行位置是内容的一部分）
    let h = (0x811c9dc5 ^ Math.imul(r + 1, 0x01000193)) >>> 0;
    const y0 = r * rowH;
    const y1 = Math.min(height, y0 + rowH);
    for (let y = y0; y < y1; y++) {
      const rowStart = y * width * 4;
      for (let x = 0; x < width * 4; x += step) {
        h ^= rgba[rowStart + x]!;
        h = Math.imul(h, 0x01000193);
      }
    }
    fps.push((h >>> 0).toString(16));
  }
  return fps;
}

/** 行指纹 diff：返回变化行索引（相对基线）。全变（>50%）或基线行数不匹配返回 null（走全量） */
export function diffRows(current: string[], baseline: string[] | null): number[] | null {
  if (!baseline || baseline.length === 0) return null;
  // 基线行数不匹配（窗口尺寸变/模式切换 content↔window）→ 错位比较无意义，回退全量
  if (baseline.length !== current.length) return null;
  const changed: number[] = [];
  for (let i = 0; i < current.length; i++) {
    if (current[i] !== baseline[i]) changed.push(i);
  }
  if (changed.length === 0) return [];
  // 变化行 >50% → 增量收益小，回退全量（design 2.1 阈值；恰好 50% 仍走增量）
  if (changed.length > current.length * 0.5) return null;
  return changed;
}
