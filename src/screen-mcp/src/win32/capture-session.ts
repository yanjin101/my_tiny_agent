// =============================================================================
// src/screen-mcp/src/win32/capture-session.ts — GDI 截图会话
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/win32/capture-session.ts（参考源 = MYPI_REF）
// design 2.5（借鉴 BetterGI Fischless.GameCapture）：截图做成常驻会话——
//   start() 建 DC 对（屏幕 DC + 内存 DC + 位图），capture() 反复复用同一套 DC 截取，
//   消除每次 GetDC/CreateCompatibleDC/释放 的上下文重建（增量感知高频小图截取场景）。
// 线程安全：ReaderWriterLockSlim 语义（MCP server 串行调用，主要防 stop/capture 竞争）。
// 回退：会话启动失败 → 调用方回退一次性捕获（captureScreenRegion 现状），行为不变。
// =============================================================================

import koffi from "koffi";

const ERR_PREFIX = "ERR_SCREEN_MCP_CAPTURE_SESSION";

interface SessionLib {
  user32: koffi.IKoffiLib;
  gdi32: koffi.IKoffiLib;
  advapi32: koffi.IKoffiLib;
}

let lib: SessionLib | null = null;

function ffi(): SessionLib {
  if (!lib) {
    lib = {
      user32: koffi.load("user32.dll"),
      gdi32: koffi.load("gdi32.dll"),
      advapi32: koffi.load("advapi32.dll"),
    };
  }
  return lib;
}

interface Fn {
  getDC: (hwnd: number | null) => number;
  releaseDC: (hwnd: number | null, dc: number) => number;
  createCompatibleDC: (dc: number) => number;
  createCompatibleBitmap: (dc: number, w: number, h: number) => number;
  selectObject: (dc: number, obj: number) => number;
  deleteObject: (obj: number) => number;
  deleteDC: (dc: number) => number;
  bitBlt: (dst: number, x: number, y: number, w: number, h: number, src: number, sx: number, sy: number, rop: number) => number;
  getDIBits: (dc: number, bmp: number, start: number, lines: number, buf: unknown, bmi: Buffer, usage: number) => number;
  regSetValueEx: (key: number, name: string, reserved: number, type: number, data: Buffer, size: number) => number;
  regOpenKeyEx: (hkey: number, sub: string, reserved: number, access: number, out: number[]) => number;
  regCloseKey: (key: number) => number;
  regFlushKey: (key: number) => number;}

function fns(): Fn {
  const f = ffi();
  return {
    getDC: f.user32.func("void *__stdcall GetDC(HWND hWnd)"),
    releaseDC: f.user32.func("int __stdcall ReleaseDC(HWND hWnd, void *hDC)"),
    createCompatibleDC: f.gdi32.func("void *CreateCompatibleDC(void *hdc)"),
    createCompatibleBitmap: f.gdi32.func("void *CreateCompatibleBitmap(void *hdc, int w, int h)"),
    selectObject: f.gdi32.func("void *SelectObject(void *hdc, void *obj)"),
    deleteObject: f.gdi32.func("int DeleteObject(void *obj)"),
    deleteDC: f.gdi32.func("int DeleteDC(void *hdc)"),
    bitBlt: f.gdi32.func("int BitBlt(void *hdcDest, int x, int y, int w, int h, void *hdcSrc, int x1, int y1, unsigned int rop)"),
    getDIBits: f.gdi32.func("int GetDIBits(void *hdc, void *bmp, unsigned int start, unsigned int lines, void *buf, void *bmi, unsigned int usage)"),
    // Win11 BitBlt 修复（design 2.5，对齐 BetterGI SetDirectXUserGlobalSettings）：
    // HKCU\Software\Microsoft\DirectX\UserGlobalSettings 的 SwapEffectUpgradeEnable=0
    // 注册表 API 在 advapi32.dll；签名用 koffi 原生类型（HKEY=void*、LPCWSTR=str、DWORD=uint32）
    regSetValueEx: f.advapi32.func("int __stdcall RegSetValueExW(void *hKey, str lpValueName, uint32 reserved, uint32 dwType, void *lpData, uint32 cbData)"),
    regOpenKeyEx: f.advapi32.func("int __stdcall RegOpenKeyExW(void *hKey, str lpSubKey, uint32 ulOptions, uint32 samDesired, void **phkResult)"),
    regCloseKey: f.advapi32.func("int __stdcall RegCloseKey(void *hKey)"),
    regFlushKey: f.advapi32.func("int __stdcall RegFlushKey(void *hKey)"),
  };
}

const HKEY_CURRENT_USER = 0x80000001;
const KEY_SET_VALUE = 0x0002;
const REG_DWORD = 4;
const SRCCOPY = 0x00cc0020;

/** Win11 24H2+ BitBlt 全屏截图黑屏修复（对齐 BetterGI）：写 DirectX 全局设置 SwapEffectUpgradeEnable=0 */
export function applyWin11BitBltFix(): boolean {
  try {
    const f = fns();
    const subKey = "Software\\Microsoft\\DirectX\\UserGlobalSettings";
    const out: number[] = [0];
    const open = f.regOpenKeyEx(HKEY_CURRENT_USER, subKey, 0, KEY_SET_VALUE, out);
    let key = out[0];
    if (open !== 0) {
      // 键不存在——尝试创建（RegCreateKeyEx 未绑定，跳过；首次失败不影响截图主路径）
      return false;
    }
    const data = Buffer.alloc(4);
    data.writeUInt32LE(0, 0);
    const set = f.regSetValueEx(key, "SwapEffectUpgradeEnable", 0, REG_DWORD, data, 4);
    f.regFlushKey(key);
    f.regCloseKey(key);
    return set === 0;
  } catch {
    return false;
  }
}

/**
 * GDI 截图会话（design 2.5）：持有一组 DC/位图，capture() 反复复用。
 * - start()：建屏幕 DC + 内存 DC（懒建位图，按需尺寸）
 * - capture(x,y,w,h)：尺寸不变复用位图（BitBlt + GetDIBits），尺寸变则重建位图
 * - stop()：幂等释放全部句柄
 * 非线程安全——调用方保证串行（MCP server 单线程）；stop 与 capture 竞争由调用方避免。
 */
export class GdiCaptureSession {
  private screenDC = 0;
  private memDC = 0;
  private bmp = 0;
  private bmpW = 0;
  private bmpH = 0;
  private active = false;

  constructor(private readonly hwnd: number | null = null) {}

  /** 启动会话：建屏幕 DC + 内存 DC。失败返回 false（调用方回退一次性捕获） */
  start(): boolean {
    const f = fns();
    try {
      this.screenDC = f.getDC(this.hwnd);
      if (!this.screenDC) return false;
      this.memDC = f.createCompatibleDC(this.screenDC);
      if (!this.memDC) {
        f.releaseDC(this.hwnd, this.screenDC);
        this.screenDC = 0;
        return false;
      }
      this.active = true;
      return true;
    } catch {
      return false;
    }
  }

  /** 截取区域（屏幕坐标），返回 BMP 字节。会话未启动/尺寸非法 → null */
  capture(x: number, y: number, width: number, height: number): Buffer | null {
    if (!this.active || width <= 0 || height <= 0) return null;
    const f = fns();
    try {
      // 尺寸变化才重建位图（行带截图不同高度；同尺寸复用）
      if (this.bmp && (this.bmpW !== width || this.bmpH !== height)) {
        if (this.oldObj) f.selectObject(this.memDC, this.oldObj); // 恢复旧对象再删
        f.deleteObject(this.bmp);
        this.bmp = 0;
        this.oldObj = 0;
      }
      if (!this.bmp) {
        this.bmp = f.createCompatibleBitmap(this.screenDC, width, height);
        if (!this.bmp) return null;
        this.bmpW = width;
        this.bmpH = height;
        this.oldObj = f.selectObject(this.memDC, this.bmp);
      }
      const ok = f.bitBlt(this.memDC, 0, 0, width, height, this.screenDC, x, y, SRCCOPY);
      if (!ok) return null;

      // 读像素（24bpp BMP，自顶向下）
      const header = Buffer.alloc(40);
      header.writeUInt32LE(40, 0);
      header.writeInt32LE(width, 4);
      header.writeInt32LE(-height, 8);
      header.writeUInt16LE(1, 12);
      header.writeUInt16LE(24, 14);
      header.writeUInt32LE(0, 16);
      const rowSize = Math.ceil((width * 24) / 32) * 4;
      const pixelBuf = Buffer.alloc(rowSize * height);
      const got = f.getDIBits(this.memDC, this.bmp, 0, height, pixelBuf, header, 0);
      if (!got) return null;

      const file = Buffer.alloc(54 + pixelBuf.length);
      file.write("BM", 0, "ascii");
      file.writeUInt32LE(file.length, 2);
      file.writeUInt32LE(54, 10);
      header.copy(file, 14);
      pixelBuf.copy(file, 54);
      return file;
    } catch {
      return null;
    }
  }

  /** 幂等释放全部句柄 */
  stop(): void {
    const f = fns();
    if (this.bmp) {
      try {
        if (this.oldObj) f.selectObject(this.memDC, this.oldObj); // 先恢复旧对象再删位图
        f.deleteObject(this.bmp);
      } catch { /* 已释放 */ }
      this.bmp = 0;
    }
    if (this.memDC) {
      try { f.deleteDC(this.memDC); } catch { /* 已释放 */ }
      this.memDC = 0;
    }
    if (this.screenDC) {
      try { f.releaseDC(this.hwnd, this.screenDC); } catch { /* 已释放 */ }
      this.screenDC = 0;
    }
    this.active = false;
    this.oldObj = 0;
  }

  get isActive(): boolean {
    return this.active;
  }

  private oldObj = 0;
}
