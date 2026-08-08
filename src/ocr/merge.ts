// src/ocr/merge.ts — 移植自参考源 screen-mcp/src/vision/merge.ts（参考源 = MYPI_REF），逻辑原样
// =============================================================================
// mcp_service/mcp_tools/screen-mcp/src/vision/merge.ts — 双通道合并（S9：IoU 区域择优；S10：置信度 + 白名单）
// spec S9（2026-08-05 拍板）：win OCR 与 Paddle v6 全图并行，坐标 IoU 重叠块择优。
// 判据优先级（spec S9 → S10 升级）：置信度(conf) → 乱码率 → 完整性 → 长度。
//   - 置信度（S10）：Paddle rec CTC 解码 top-1 概率均值；win 无信号 → 不参与置信比较
//   - 乱码率：含替换字符 / 白名单外字符的比例（win 拆字/乱码 → Paddle 优）
//   - 完整性：连续文本更长（无空格打断）
//   - 长度：兜底
// 不重叠块各自保留（win 小字英文粗匹配 + Paddle 中文互补）。
// =============================================================================

import type { UiElement, WinOcrLine } from "./types.ts";
import { GB2312_LEVEL1 } from "./gb2312.ts";

/** IoU 重叠阈值（坐标重叠判定） */
export const IOU_THRESHOLD = 0.2;

/** 两个矩形 IoU（导出供 mcp-server 放大替换匹配用） */
export function rectIou(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const ax1 = a.x, ay1 = a.y, ax2 = a.x + a.w, ay2 = a.y + a.h;
  const bx1 = b.x, by1 = b.y, bx2 = b.x + b.w, by2 = b.y + b.h;
  const ix1 = Math.max(ax1, bx1), iy1 = Math.max(ay1, by1);
  const ix2 = Math.min(ax2, bx2), iy2 = Math.min(ay2, by2);
  if (ix2 <= ix1 || iy2 <= iy1) return 0;
  const inter = (ix2 - ix1) * (iy2 - iy1);
  const union = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - inter;
  return union <= 0 ? 0 : inter / union;
}

// ---------------------------------------------------------------------------
// 质量判据（spec S9 → S10：置信度 → 乱码率 → 完整性 → 长度）
// ---------------------------------------------------------------------------

/** GB2312 一级字查表（白名单集合，构建一次） */
const gb2312Set: Set<string> = (() => {
  const set = new Set<string>();
  for (const ch of GB2312_LEVEL1) set.add(ch);
  return set;
})();

/** 中文常用标点（GB2312 全角区外、文本高频出现，白名单补充） */
const CJK_PUNCT = new Set(
  ["。", "、", "《", "》", "【", "】", "“", "”", "‘", "’", "—", "…", "·", "￥", "×", "÷", "「", "」", "『", "』"],
);

/**
 * 合法字符白名单（S10：GB2312 一级 3755 字 + ASCII 可见 + 全角区 + 中文标点）。
 * 已知局限消除：合法罕见 CJK（`玱圩弁叔浃衍`——GB2312 一级外）判为疑似乱码。
 *   繁体/生僻字也在白名单外——屏幕场景简体为主，繁体出现会倾向 Paddle 通道（其字典含繁），
 *   可接受（design §4.4 注记）。
 */
function isLegalChar(code: number, ch: string): boolean {
  // ASCII 可见 + 空格
  if (code >= 0x20 && code <= 0x7e) return true;
  // 全角符号区（含全角字母数字标点）
  if (code >= 0xff00 && code <= 0xffef) return true;
  // 中文标点 / 全角空格 / CJK 标点
  if (code === 0x3000) return true;
  if (CJK_PUNCT.has(ch)) return true;
  // 汉字：必须在 GB2312 一级内（3755 常用字）
  if (code >= 0x4e00 && code <= 0x9fff) {
    return gb2312Set.has(ch);
  }
  return false;
}

/** 乱码率：白名单外字符占比（0 = 全合法，1 = 全乱码） */
function garbageRatio(text: string): number {
  if (!text) return 1;
  let garbage = 0;
  for (const ch of text) {
    if (!isLegalChar(ch.codePointAt(0) ?? 0, ch)) garbage++;
  }
  return garbage / Math.max(text.length, 1);
}

/** 完整性：连续非空格字符的最长段长度占比（win 拆字 `现 在 a nt` 空格多 → 不完整） */
function completeness(text: string): number {
  if (!text) return 0;
  const segments = text.split(/\s+/).filter(Boolean);
  if (segments.length === 0) return 0;
  const longest = Math.max(...segments.map((s) => s.length));
  return longest / text.length;
}

/** 文本质量评分（越高越好）——S9 判据 + S10 置信度第一判据。
 *  conf 仅 Paddle 侧提供（CTC top-1 均值）；win 侧不传 → 置信度维度中性（0）。
 *  S10 分界：conf=0.5 中性（0），>0.5 加成（最高 +100），<0.5 惩罚（最低 -100）。
 *  **S10 修正（2026-08-05 实证）**：conf 加成 × (1 - 乱码率) 衰减——v6 中文 conf 虚高
 *   （`本文件写给` → `圩夜尕丏丮収夎` 且 conf 0.99），乱码率高时模型在瞎编，conf 不可信；
 *   乱码率白名单是可靠制衡，应压制虚高 conf（乱码率 0.9 → 加成衰减到 10%）。 */
export function qualityScore(text: string, conf?: number): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  const garbage = garbageRatio(text);
  const complete = completeness(text);
  // S10：置信度第一判据（与乱码率同量级 ±100，0.5 中性；乱码率衰减虚高 conf）
  const confRaw = conf !== undefined && conf >= 0 ? (conf - 0.5) * 200 : 0;
  const confScore = confRaw * (1 - garbage);
  const score = confScore + (1 - garbage) * 100 + complete * 50 + Math.min(text.length, 50);
  if (conf !== undefined && conf < 0.6) reasons.push(`低置信 ${conf.toFixed(2)}`);
  if (garbage > 0.5) reasons.push(`乱码率 ${garbage.toFixed(2)}`);
  if (complete < 0.3) reasons.push(`拆字(完整度 ${complete.toFixed(2)})`);
  return { score, reasons };
}

// ---------------------------------------------------------------------------
// 合并（S9：IoU 区域择优；S10：行合并 + 归一化文本辅助匹配）
// ---------------------------------------------------------------------------

/**
 * 文本归一化（S10 匹配用）：去所有空白 + 全角转半角 + 小写。
 * 消除 win/Paddle 的格式差异（`now agent` vs `NowAgent` vs `现在 agent` 中英文间距）。
 */
export function normalizeText(s: string): string {
  return s
    .replace(/\s+/g, "")
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .toLowerCase();
}

/** 垂直重叠率：两框垂直投影重叠 / 较短框高（同视觉行判据） */
function verticalOverlap(a: { y: number; h: number }, b: { y: number; h: number }): number {
  const a1 = a.y, a2 = a.y + a.h;
  const b1 = b.y, b2 = b.y + b.h;
  const inter = Math.min(a2, b2) - Math.max(a1, b1);
  if (inter <= 0) return 0;
  return inter / Math.min(a.h, b.h);
}

/** 水平相邻：x 方向相接（不重叠或小间隙），间隙 < 较宽框宽 1.5 倍（宽松，det 拆行间隙小） */
function horizontalAdjacent(a: { x: number; w: number }, b: { x: number; w: number }): boolean {
  const gap = b.x - (a.x + a.w);
  return gap < Math.max(a.w, b.w) * 1.5;
}

/**
 * Paddle 行合并（S10）：det 拆行（同一视觉行被拆成多框，常见于中英文混排）
 * → 按 y 中心对齐 + x 相邻合并为一行，恢复整行文本（消除与 win 整行的重复）。
 * 合并条件：垂直重叠率 > 0.5（同视觉行）且水平相邻。
 */
export function lineMergePaddle(elems: UiElement[]): UiElement[] {
  const sorted = [...elems].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: UiElement[] = [];
  for (const e of sorted) {
    const last = merged.length > 0 ? merged[merged.length - 1] : null;
    if (last && verticalOverlap(last, e) > 0.5 && horizontalAdjacent(last, e)) {
      // 合并：文本空格拼接、坐标并集、conf 取 min（任一段低置信 → 整体低）
      const x1 = Math.min(last.x, e.x);
      const y1 = Math.min(last.y, e.y);
      const x2 = Math.max(last.x + last.w, e.x + e.w);
      const y2 = Math.max(last.y + last.h, e.y + e.h);
      last.text = `${last.text} ${e.text}`;
      last.x = x1;
      last.y = y1;
      last.w = x2 - x1;
      last.h = y2 - y1;
      if (last.conf !== undefined || e.conf !== undefined) {
        last.conf = Math.min(last.conf ?? 1, e.conf ?? 1);
      }
    } else {
      merged.push({ ...e });
    }
  }
  return merged;
}

/**
 * 双通道合并（S9 + S10）：win OCR 与 Paddle 并行结果，坐标 IoU 重叠块择优。
 * 判据：置信度(conf，S10) → 乱码率 → 完整性 → 长度（qualityScore 组合）。
 * S10 匹配增强：Paddle 行合并 + 归一化文本辅助（IoU 候选过滤，文本相等/包含确认）——
 *   解决 Paddle 拆行 vs win 整行的重复文本。不重叠块各自保留。
 */
export function mergeOcrTexts(
  paddle: Array<{ text: string; x: number; y: number; w: number; h: number; conf?: number }>,
  win: WinOcrLine[],
): UiElement[] {
  const paddleElems: UiElement[] = lineMergePaddle(
    paddle
      .filter((e) => e.text.trim().length > 0)
      .map((e) => ({ ...e, kind: "text", source: "paddle" as const })),
  );
  const winElems: UiElement[] = win
    .filter((l) => l.text.trim().length > 0)
    .map((l) => ({ ...l, kind: "text", source: "win" as const }));

  const result: UiElement[] = [];
  const winUsed = new Set<number>();

  // 1. Paddle 块：与 win 块匹配 → 择优；无匹配 → 保留 Paddle
  for (const p of paddleElems) {
    // 第一轮：常规 IoU 匹配（>0.2，S9 语义）
    let bestWinIdx = -1;
    let bestIou = 0;
    for (let j = 0; j < winElems.length; j++) {
      if (winUsed.has(j)) continue;
      const iou = rectIou(p, winElems[j]);
      if (iou > IOU_THRESHOLD && iou > bestIou) {
        bestIou = iou;
        bestWinIdx = j;
      }
    }
    // 第二轮（S10）：无常规匹配时，归一化文本包含（拆行碎片 vs win 整行，被包含 IoU 可很小）
    if (bestWinIdx < 0) {
      const pn = normalizeText(p.text);
      if (pn.length > 0) {
        for (let j = 0; j < winElems.length; j++) {
          if (winUsed.has(j)) continue;
          const iou = rectIou(p, winElems[j]);
          if (iou <= 0) continue;
          const wn = normalizeText(winElems[j].text);
          if (wn.length > 0 && (wn.includes(pn) || pn.includes(wn))) {
            bestWinIdx = j;
            break;
          }
        }
      }
    }
    if (bestWinIdx >= 0) {
      const w = winElems[bestWinIdx];
      winUsed.add(bestWinIdx);
      // S10：置信度第一判据（paddle 有 conf，win 无 conf → win 中性）
      const pScore = qualityScore(p.text, p.conf);
      const wScore = qualityScore(w.text);
      if (wScore.score > pScore.score) {
        result.push({ ...w, source: "win" });
      } else {
        result.push(p);
      }
    } else {
      result.push(p);
    }
  }

  // 2. win 未匹配块：保留（小字英文粗匹配，Paddle 可能没检出）
  for (let j = 0; j < winElems.length; j++) {
    if (!winUsed.has(j)) {
      result.push(winElems[j]);
    }
  }

  // 坐标排序（y 优先，x 次之）
  result.sort((a, b) => a.y - b.y || a.x - b.x);
  return result;
}
