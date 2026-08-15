// =============================================================================
// src/screen-mcp/src/win32/ffi.ts — Win32 FFI 原语（koffi 直调 user32/gdi32）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/win32/ffi.ts（参考源 = MYPI_REF）
// 设计（design §5）：窗口操作/截图是确定性原语 + 高频调用，进程内直调零往返。
//   ⚠️ xcap（nuphus 用）底层是 Windows.Graphics.Capture（WinRT），TS 调不了；
//      截图走 GDI（BitBlt 截屏 / PrintWindow 截窗口），纯 Win32 C API 可 FFI。
// 平台约束：仅 Windows（process.platform !== 'win32' 时明确报错退出）。
// =============================================================================

import koffi from "koffi";

import type { WindowInfo } from "../types.ts";
import { humanizeDelayMs } from "../type-delay.ts";

/** Win32 错误码前缀（CLI Harness 标准） */
export const ERR_PREFIX = "ERR_SCREEN_MCP_FFI";

/** 仅 Windows 平台（koffi 加载 user32/gdi32 是 Windows 专属） */
export function assertWindowsPlatform(): void {
  if (process.platform !== "win32") {
    throw new Error(
      "ERR_SCREEN_MCP_PLATFORM: screen-mcp 仅支持 Windows（Win32 FFI 依赖 user32.dll/gdi32.dll），当前平台 " +
        process.platform,
    );
  }
}

// ---------------------------------------------------------------------------
// koffi 库加载 + 函数声明（懒加载单例）
// ---------------------------------------------------------------------------

interface Win32Lib {
  user32: koffi.IKoffiLib;
  gdi32: koffi.IKoffiLib;
  kernel32: koffi.IKoffiLib;
  imm32: koffi.IKoffiLib; // plan 57→ImmGetConversionStatus（IME 中英模式检测——GetKeyboardLayout 只判布局，shift 中英切换检测不到）
}

let lib: Win32Lib | null = null;

/** 加载 Win32 DLL（懒加载；非 Windows 抛 ERR） */
export function win32(): Win32Lib {
  assertWindowsPlatform();
  if (!lib) {
    lib = {
      user32: koffi.load("user32.dll"),
      gdi32: koffi.load("gdi32.dll"),
      kernel32: koffi.load("kernel32.dll"), // GetLastError（SendInput 失败诊断——审查 🔴#1）
      imm32: koffi.load("imm32.dll"), // ImmGetConversionStatus（IME 转换状态——中英模式判定）
    };
  }
  return lib;
}

// Win32 类型（官方范式：HWND = alias(HWND, pointer(HANDLE, opaque()))）
// 返回值经 koffi.address() 取地址（bigint → number）；参数直接传 number（koffi 自动转 pointer）
const HANDLE = koffi.pointer("HANDLE", koffi.opaque());
const HWND = koffi.alias("HWND", HANDLE);

// RECT 结构（GetWindowRect / BitBlt 目标区）
const RECT = koffi.struct("RECT", {
  left: "long",
  top: "long",
  right: "long",
  bottom: "long",
});

// ---------------------------------------------------------------------------
// 函数声明缓存（懒解析一次，后续复用——FFI func() 解析有开销，高频调用累加）
// ---------------------------------------------------------------------------

let fns: {
  getSystemMetrics: koffi.KoffiFunction;
  systemParametersInfoW: koffi.KoffiFunction;
  getForegroundWindow: koffi.KoffiFunction;
  getWindowThreadProcessId: koffi.KoffiFunction;
  getKeyboardLayout: koffi.KoffiFunction;
  getWindowTextW: koffi.KoffiFunction;
  getWindowRect: koffi.KoffiFunction;
  isWindowVisible: koffi.KoffiFunction;
  isWindow: koffi.KoffiFunction;
  setForegroundWindow: koffi.KoffiFunction;
  showWindow: koffi.KoffiFunction;
  setWindowPos: koffi.KoffiFunction;
  enumWindows: koffi.KoffiFunction;
  getDC: koffi.KoffiFunction;
  releaseDC: koffi.KoffiFunction;
  createCompatibleDC: koffi.KoffiFunction;
  createCompatibleBitmap: koffi.KoffiFunction;
  selectObject: koffi.KoffiFunction;
  deleteObject: koffi.KoffiFunction;
  deleteDC: koffi.KoffiFunction;
  bitBlt: koffi.KoffiFunction;
  printWindow: koffi.KoffiFunction;
  getDIBits: koffi.KoffiFunction;
  setCursorPos: koffi.KoffiFunction;
  mouseEvent: koffi.KoffiFunction;
  keybdEvent: koffi.KoffiFunction;
  sendInput: koffi.KoffiFunction;
  mapVirtualKey: koffi.KoffiFunction;
  getLastError: koffi.KoffiFunction;
  immGetContext: koffi.KoffiFunction;
  immGetConversionStatus: koffi.KoffiFunction;
  immReleaseContext: koffi.KoffiFunction;
} | null = null;

/** 解析并缓存全部 FFI 函数（首次 win32() 后执行） */
function ffi(): NonNullable<typeof fns> {
  if (fns) return fns;
  const { user32, gdi32, kernel32, imm32 } = win32();
  fns = {
    getSystemMetrics: user32.func("int GetSystemMetrics(int nIndex)"),
    systemParametersInfoW: user32.func("int __stdcall SystemParametersInfoW(unsigned int uiAction, unsigned int uiParam, void *pvParam, unsigned int fWinIni)"),
    getForegroundWindow: user32.func("HWND __stdcall GetForegroundWindow()"),
    getWindowThreadProcessId: user32.func("uint32 __stdcall GetWindowThreadProcessId(HWND hWnd, void *processId)"),
    getKeyboardLayout: user32.func("uintptr __stdcall GetKeyboardLayout(uint32 threadId)"),
    getWindowTextW: user32.func("int __stdcall GetWindowTextW(HWND hWnd, _Out_ uint8_t *lpString, int nMaxCount)"),
    getWindowRect: user32.func("int __stdcall GetWindowRect(HWND hWnd, _Out_ RECT *rect)"),
    isWindowVisible: user32.func("int __stdcall IsWindowVisible(HWND hWnd)"),
    isWindow: user32.func("int __stdcall IsWindow(HWND hWnd)"), // 坑 95-2：判断句柄是否仍指向有效窗口（窗口关闭/重建后旧 hwnd 失效）
    setForegroundWindow: user32.func("int __stdcall SetForegroundWindow(HWND hWnd)"),
    showWindow: user32.func("int __stdcall ShowWindow(HWND hWnd, int nCmdShow)"),
    setWindowPos: user32.func("int __stdcall SetWindowPos(HWND hWnd, HWND hWndInsertAfter, int x, int y, int cx, int cy, unsigned int flags)"),
    enumWindows: user32.func("int EnumWindows(EnumWindowsProc *callback, int lparam)"),
    getDC: user32.func("void *__stdcall GetDC(HWND hWnd)"),
    releaseDC: user32.func("int __stdcall ReleaseDC(HWND hWnd, void *hdc)"),
    createCompatibleDC: gdi32.func("void *CreateCompatibleDC(void *hdc)"),
    createCompatibleBitmap: gdi32.func("void *CreateCompatibleBitmap(void *hdc, int w, int h)"),
    selectObject: gdi32.func("void *SelectObject(void *hdc, void *obj)"),
    deleteObject: gdi32.func("int DeleteObject(void *obj)"),
    deleteDC: gdi32.func("int DeleteDC(void *hdc)"),
    bitBlt: gdi32.func("int BitBlt(void *hdcDest, int x, int y, int w, int h, void *hdcSrc, int x1, int y1, unsigned int rop)"),
    printWindow: user32.func("int __stdcall PrintWindow(HWND hWnd, void *hdc, unsigned int flags)"),
    getDIBits: gdi32.func("int GetDIBits(void *hdc, void *bmp, unsigned int start, unsigned int lines, void *buf, void *bmi, unsigned int usage)"),
    setCursorPos: user32.func("int SetCursorPos(int x, int y)"),
    mouseEvent: user32.func("void mouse_event(unsigned int flags, int dx, int dy, unsigned int data, int extra)"),
    keybdEvent: user32.func("void keybd_event(unsigned char vk, unsigned char scan, unsigned long flags, int extra)"),
    sendInput: user32.func("unsigned int SendInput(unsigned int cInputs, void *pInputs, int cbSize)"),
    mapVirtualKey: user32.func("unsigned int MapVirtualKeyW(unsigned int uCode, unsigned int uMapType)"), // plan 57：VK → 扫描码（SendInput 纯修饰键）
    getLastError: kernel32.func("uint32 __stdcall GetLastError()"), // SendInput 失败诊断（返回 0 时读错误码——审查 🔴#1 不静默）
    // plan 57：Imm*（IME 转换状态——中英模式检测；GetKeyboardLayout 只判布局语言，shift 中英切换不改 LCID 检测不到）
    immGetContext: imm32.func("void *__stdcall ImmGetContext(HWND hWnd)"), // HIMC = void*（无 IME 上下文返回 NULL）
    immGetConversionStatus: imm32.func("int __stdcall ImmGetConversionStatus(void *himc, _Out_ uint32_t *lpdwConversion, _Out_ uint32_t *lpdwSentence)"),
    immReleaseContext: imm32.func("int __stdcall ImmReleaseContext(HWND hWnd, void *himc)"),
  };
  return fns;
}

/**
 * 测试注入：替换 FFI 函数表（plan 62——mouseClick/mouseDoubleClick/keyPress 事件序列级断言用，
 * mock 零真实输入）。默认 null = koffi 真实加载；测试传 mock 表（Partial——只提供被测函数，
 * 任意签名，见 MockFfiTable）断言调用序列，结束传 null 恢复真实路径（与 resetProgress/resetThrottle
 * 测试辅助惯例一致）。
 */
export type MockFfiTable = Record<string, (...args: any[]) => any>;

export function setMockFfi(mock: Partial<MockFfiTable> | null): void {
  fns = mock as NonNullable<typeof fns> | null;
}

/** 外部指针对象 → number（HWND 值；null 返回 0） */
function hwndToNumber(h: unknown): number {
  if (!h) return 0;
  return Number(koffi.address(h as koffi.IKoffiCType));
}

/** 屏幕尺寸（GetSystemMetrics：SM_CXSCREEN=0 / SM_CYSCREEN=1） */
export function getScreenSize(): { width: number; height: number } {
  const f = ffi();
  return {
    width: f.getSystemMetrics(0), // SM_CXSCREEN
    height: f.getSystemMetrics(1), // SM_CYSCREEN
  };
}

/** 工作区尺寸（SPI_GETWORKAREA=0x0030，排除任务栏——坑 62-3：布局用工作区高度非全屏） */
export function getWorkArea(): { left: number; top: number; width: number; height: number } {
  const f = ffi();
  const rect = koffi.alloc(RECT, 1);
  f.systemParametersInfoW(0x0030, 0, rect, 0);
  const r = koffi.decode(rect, RECT) as { left: number; top: number; right: number; bottom: number };
  return { left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top };
}

/** 前台窗口 hwnd（GetForegroundWindow，HWND 模式） */
export function getForegroundHwnd(): number {
  return hwndToNumber(ffi().getForegroundWindow());
}

/** 窗口标题（GetWindowTextW，毫秒级确定性通道）——官方范式：Buffer 输出 + koffi.decode */
export function getWindowTitle(hwnd: number): string | null {
  const buf = Buffer.allocUnsafe(1024);
  const len = ffi().getWindowTextW(hwnd, buf, 512);
  const title = len > 0 ? koffi.decode(buf, "char16", len) : null;
  return title;
}

// ---------------------------------------------------------------------------
// 输入法检测（plan 56——大脑只读观察：毫秒级零 OCR 确定性原语）
// ---------------------------------------------------------------------------

/**
 * LCID 低 16 位 → 输入法判定（纯函数，plan 56）：
 *   - 0x0409（美式英语）→ en
 *   - 0x0804/0x0404/0x1004（简体中文）→ zh
 *   - 其他按 primary language ID 判定（低 10 位）：0x09=English → en，0x04=Chinese → zh；
 *     其他语言（日/法/德…）→ null（无法判定）
 * 高位 sort ID 不影响（& 0xffff 幂等——传完整 HKL/LCID 或已截断低 16 位均可）。
 */
export function lcidToInputMethod(lcid: number): "en" | "zh" | null {
  const primary = lcid & 0x03ff; // primary language ID = 语言 ID 低 10 位（sublanguage 占高位）
  if (primary === 0x09) return "en"; // LANG_ENGLISH
  if (primary === 0x04) return "zh"; // LANG_CHINESE
  return null;
}

/**
 * IME 转换状态 → 输入法模式判定（纯函数，plan 57——GetKeyboardLayout 只判布局，此函数判中英模式）：
 *   conversion & IME_CMODE_ALPHANUMERIC（0x0001）= 英文模式（shift 切换后）→ en；
 *   否则中文模式 → zh。仅对"布局为中文"的输入法调用（英文键盘布局无 IME，直接 en）。
 */
export function imeModeToInputMethod(conversion: number): "en" | "zh" {
  return (conversion & 0x0001) !== 0 ? "en" : "zh"; // IME_CMODE_ALPHANUMERIC
}

/**
 * 前台线程键盘布局 → 输入法判定（plan 56，毫秒级零 OCR；plan 57 增强 IME 模式检测）：
 *   GetForegroundWindow → GetWindowThreadProcessId（线程 id）→ GetKeyboardLayout（LCID 低 16 位）→ lcidToInputMethod。
 *   **布局为中文（微软拼音等）时，GetKeyboardLayout 只判"用的中文输入法"，无法反映 shift 中英切换后的
 *   实际输入模式**——再经 ImmGetContext → ImmGetConversionStatus 查 IME 转换状态（imeModeToInputMethod）：
 *   conversion & IME_CMODE_ALPHANUMERIC（0x0001）= 英文模式（返回 en），否则中文模式（返回 zh）。
 *   Imm API 不可用（无 IME 上下文/调用失败）→ 保守按布局返回 zh（与旧行为一致）。
 *   无前台窗口（hwnd=0）或 LCID 无法判定 → null（调用方给 {ok:true, input_method:null} 语义）。
 */
export function getForegroundInputMethod(): { input_method: "en" | "zh"; hwnd: number } | null {
  const hwnd = getForegroundHwnd();
  if (hwnd === 0) return null;
  // GetWindowThreadProcessId 返回创建窗口的线程 id（uint32 直接返回）；processId 是 out 参数（Buffer 输出）
  const pidBuf = Buffer.alloc(4);
  const threadId = ffi().getWindowThreadProcessId(hwnd, pidBuf);
  const layout = ffi().getKeyboardLayout(threadId); // HKL = uintptr（64 位 bigint → Number 取低 16 位 LCID）
  const layoutMethod = lcidToInputMethod(Number(layout) & 0xffff);
  if (layoutMethod === null) return null;
  if (layoutMethod === "en") return { input_method: "en", hwnd }; // 英文键盘布局无 IME，直接 en
  // 布局中文 → ImmGetConversionStatus 判实际中英模式（plan 57：微软拼音 shift 切换不改 HKL，必须查 IME 状态）
  const himc = ffi().immGetContext(hwnd);
  if (himc && hwndToNumber(himc) !== 0) {
    try {
      const convBuf = Buffer.alloc(4);
      const sentBuf = Buffer.alloc(4);
      const ok = ffi().immGetConversionStatus(himc, convBuf, sentBuf);
      if (ok) {
        return { input_method: imeModeToInputMethod(convBuf.readUInt32LE(0)), hwnd };
      }
    } finally {
      ffi().immReleaseContext(hwnd, himc);
    }
  }
  return { input_method: "zh", hwnd }; // Imm 不可用 → 保守按布局（中文输入法）
}

/** 窗口矩形（GetWindowRect，虚拟屏幕坐标）——结构字段经 koffi.decode 读取 */
export function getWindowRect(hwnd: number): { x: number; y: number; width: number; height: number } | null {
  const rect = koffi.alloc(RECT, 1);
  const ok = ffi().getWindowRect(hwnd, rect);
  if (!ok) {
    koffi.free(rect);
    return null;
  }
  const r = koffi.decode(rect, RECT) as { left: number; top: number; right: number; bottom: number };
  koffi.free(rect);
  return {
    x: r.left,
    y: r.top,
    width: r.right - r.left,
    height: r.bottom - r.top,
  };
}

/** 窗口可见性（IsWindowVisible） */
export function isWindowVisible(hwnd: number): boolean {
  return ffi().isWindowVisible(hwnd) !== 0;
}

/** 窗口是否仍有效（IsWindow——坑 95-2：窗口关闭/重建后旧 hwnd 失效，返回 false） */
export function isWindow(hwnd: number): boolean {
  return ffi().isWindow(hwnd) !== 0;
}

/** 激活窗口（SetForegroundWindow） */
export function setForegroundWindow(hwnd: number): boolean {
  return ffi().setForegroundWindow(hwnd) !== 0;
}

/** ShowWindow（nCmdShow：SW_RESTORE=9） */
export function showWindow(hwnd: number, nCmdShow: number): boolean {
  return ffi().showWindow(hwnd, nCmdShow) !== 0;
}

/** SetWindowPos（布局；uFlags：SWP_NOZORDER=0x4 | SWP_NOACTIVATE=0x10） */
export function setWindowPos(
  hwnd: number,
  x: number,
  y: number,
  width: number,
  height: number,
  flags = 0x4 | 0x10, // SWP_NOZORDER | SWP_NOACTIVATE
): boolean {
  return ffi().setWindowPos(hwnd, null, x, y, width, height, flags) !== 0;
}

/** 窗口枚举（EnumWindows 回调——koffi 注册回调，返回所有可见窗口） */
// EnumWindowsProc 回调类型（模块级单例——带名字的 proto 只注册一次，重复注册报 Duplicate type name）
const ENUM_WINDOWS_PROC = koffi.proto("__stdcall", "EnumWindowsProc", "int", ["HWND", "int"]);

export function enumWindows(): Array<{ hwnd: number; title: string; visible: boolean }> {
  const results: Array<{ hwnd: number; title: string; visible: boolean }> = [];
  const reg = koffi.register((hwnd: unknown) => {
    const h = hwndToNumber(hwnd);
    results.push({ hwnd: h, title: getWindowTitle(h) ?? "", visible: isWindowVisible(h) });
    return 1; // TRUE：继续枚举
  }, "EnumWindowsProc *");
  try {
    ffi().enumWindows(reg, 0);
  } finally {
    koffi.unregister(reg);
  }
  return results;
}

// ---------------------------------------------------------------------------
// 截图（GDI BitBlt / PrintWindow）
// ---------------------------------------------------------------------------

/** BitBlt 区域截图（全屏/指定区域，返回 BMP 字节）——GDI 确定性截图 */
export function captureScreenRegion(x: number, y: number, width: number, height: number): Buffer {
  const f = ffi();
  const screenDC = f.getDC(null);
  if (!screenDC) throw new Error(`${ERR_PREFIX}: GetDC 失败（无法获取屏幕 DC）`);
  try {
    const memDC = f.createCompatibleDC(screenDC);
    if (!memDC) throw new Error(`${ERR_PREFIX}: CreateCompatibleDC 失败`);
    try {
      const bmp = f.createCompatibleBitmap(screenDC, width, height);
      if (!bmp) throw new Error(`${ERR_PREFIX}: CreateCompatibleBitmap 失败`);
      try {
        const old = f.selectObject(memDC, bmp);
        const ok = f.bitBlt(memDC, 0, 0, width, height, screenDC, x, y, 0x00cc0020); // SRCCOPY
        if (!ok) throw new Error(`${ERR_PREFIX}: BitBlt 失败`);

        // 读像素（24bpp BMP）——bmi 用 Buffer 直传（BITMAPINFOHEADER 40 字节），koffi 支持 Buffer 作 void*
        const header = Buffer.alloc(40);
        header.writeUInt32LE(40, 0); // biSize
        header.writeInt32LE(width, 4);
        header.writeInt32LE(-height, 8); // 负高 = 自顶向下
        header.writeUInt16LE(1, 12); // biPlanes
        header.writeUInt16LE(24, 14); // biBitCount
        header.writeUInt32LE(0, 16); // biCompression = BI_RGB
        const rowSize = Math.ceil((width * 24) / 32) * 4;
        const pixelBuf = Buffer.alloc(rowSize * height);
        const got = f.getDIBits(memDC, bmp, 0, height, pixelBuf, header, 0);
        if (!got) throw new Error(`${ERR_PREFIX}: GetDIBits 失败`);

        // 组装 BMP 文件（14 头 + 40 头 + 像素）
        const file = Buffer.alloc(54 + pixelBuf.length);
        file.write("BM", 0, "ascii");
        file.writeUInt32LE(file.length, 2);
        file.writeUInt32LE(54, 10);
        header.copy(file, 14);
        pixelBuf.copy(file, 54);
        f.selectObject(memDC, old);
        return file;
      } finally {
        f.deleteObject(bmp);
      }
    } finally {
      f.deleteDC(memDC);
    }
  } finally {
    f.releaseDC(null, screenDC);
  }
}

/** PrintWindow 窗口截图（DWM 渲染，返回 BMP 字节）——窗口级确定性截图 */
export function captureWindow(hwnd: number, width: number, height: number): Buffer {
  const f = ffi();
  const winDC = f.getDC(hwnd);
  if (!winDC) throw new Error(`${ERR_PREFIX}: GetDC 失败（窗口 ${hwnd}）`);
  try {
    const memDC = f.createCompatibleDC(winDC);
    if (!memDC) throw new Error(`${ERR_PREFIX}: CreateCompatibleDC 失败`);
    try {
      const bmp = f.createCompatibleBitmap(winDC, width, height);
      if (!bmp) throw new Error(`${ERR_PREFIX}: CreateCompatibleBitmap 失败`);
      try {
        const old = f.selectObject(memDC, bmp);
        const ok = f.printWindow(hwnd, memDC, 2); // PW_RENDERFULLCONTENT
        if (!ok) throw new Error(`${ERR_PREFIX}: PrintWindow 失败`);

        const header = Buffer.alloc(40);
        header.writeUInt32LE(40, 0);
        header.writeInt32LE(width, 4);
        header.writeInt32LE(-height, 8);
        header.writeUInt16LE(1, 12);
        header.writeUInt16LE(24, 14);
        const rowSize = Math.ceil((width * 24) / 32) * 4;
        const pixelBuf = Buffer.alloc(rowSize * height);
        const got = f.getDIBits(memDC, bmp, 0, height, pixelBuf, header, 0);
        if (!got) throw new Error(`${ERR_PREFIX}: GetDIBits 失败`);

        const file = Buffer.alloc(54 + pixelBuf.length);
        file.write("BM", 0, "ascii");
        file.writeUInt32LE(file.length, 2);
        file.writeUInt32LE(54, 10);
        header.copy(file, 14);
        pixelBuf.copy(file, 54);
        f.selectObject(memDC, old);
        return file;
      } finally {
        f.deleteObject(bmp);
      }
    } finally {
      f.deleteDC(memDC);
    }
  } finally {
    f.releaseDC(hwnd, winDC);
  }
}

// ---------------------------------------------------------------------------
// 输入（SendInput 鼠标/键盘）
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// INPUT 结构布局（SendInput——x64/x86 ABI 不同，koffi 运行时探测防硬编码单一 arch）
//   Windows INPUT（WinUser.h）：
//     DWORD type;                  // offset 0（4 字节）
//     union {                      // x64: offset 8（uintptr 8 字节对齐）；x86: offset 4
//       MOUSEINPUT      mi;        // x64: 32 字节
//       KEYBDINPUT      ki;        // x64: 24 字节（wVk@0 wScan@2 dwFlags@4 time@8 dwExtraInfo@16）
//       HARDWAREINPUT   hi;        // 8 字节
//     };
//   sizeof(INPUT)：x64=40 / x86=28——SendInput 的 cbSize 必须 = sizeof(INPUT)，否则返回 0
//     （ERROR_INVALID_PARAMETER）静默失败。审查 🔴#1 实机证据：旧实现 Buffer.alloc(28) +
//     wVk@4/wScan@6 是 x86 布局——x64 下 cbSize=28 直接 ERROR_INVALID_PARAMETER，
//     wVk 实际 @8/@10（@4-7 是 padding 被忽略），全部 SendInput 键盘路径在 x64 上都是死路。
//   布局取值：KEYBDINPUT 内 wVk/wScan/dwFlags 相对 union 起点偏移固定（0/2/4，2/4 字节对齐
//     两 arch 一致），union 起点 = round_up(sizeof(type)=4, alignof(union))。
// ---------------------------------------------------------------------------
const KEYBDINPUT = koffi.struct("KEYBDINPUT", {
  wVk: "uint16",
  wScan: "uint16",
  dwFlags: "uint32",
  time: "uint32",
  dwExtraInfo: "uintptr",
});
const MOUSEINPUT = koffi.struct("MOUSEINPUT", {
  dx: "int32",
  dy: "int32",
  mouseData: "uint32",
  dwFlags: "uint32",
  time: "uint32",
  dwExtraInfo: "uintptr",
});
const HARDWAREINPUT = koffi.struct("HARDWAREINPUT", {
  uMsg: "uint32",
  wParamL: "uint16",
  wParamH: "uint16",
});
const INPUT_U = koffi.union("INPUT_U", { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
const INPUT = koffi.struct("INPUT", { type: "uint32", u: INPUT_U });

/** INPUT 结构运行时布局（模块加载时 koffi.sizeof/alignof 探测——x64/x86 自适应） */
export const INPUT_LAYOUT: { cbSize: number; wVk: number; wScan: number; dwFlags: number } = (() => {
  const unionAlign = koffi.alignof(INPUT_U); // union 对齐（uintptr 决定：x64=8 / x86=4）
  const wVk = Math.ceil(4 / unionAlign) * unionAlign; // union 起点 = round_up(sizeof(type)=4, unionAlign)
  return {
    /** sizeof(INPUT)——SendInput cbSize 参数（x64=40 / x86=28） */
    cbSize: koffi.sizeof(INPUT),
    /** ki.wVk 偏移（相对 INPUT 起点；x64=8 / x86=4） */
    wVk,
    /** ki.wScan 偏移（相对 INPUT 起点；x64=10 / x86=6） */
    wScan: wVk + 2,
    /** ki.dwFlags 偏移（相对 INPUT 起点；x64=12 / x86=8） */
    dwFlags: wVk + 4,
  };
})();

/** 构造 INPUT 键盘事件缓冲（真实 ABI：cbSize=sizeof(INPUT) + ki 字段按 union 偏移——审查 🔴#1） */
function makeKeyboardInput(wVk: number, wScan: number, flags: number): Buffer {
  const buf = Buffer.alloc(INPUT_LAYOUT.cbSize);
  buf.writeUInt32LE(1, 0); // INPUT_KEYBOARD = 1
  buf.writeUInt16LE(wVk, INPUT_LAYOUT.wVk); // ki.wVk
  buf.writeUInt16LE(wScan, INPUT_LAYOUT.wScan); // ki.wScan
  buf.writeUInt32LE(flags, INPUT_LAYOUT.dwFlags); // ki.dwFlags
  return buf;
}

/** SendInput 调用 + 返回值检查（0 = 失败——抛 ERR 不静默；审查 🔴#1：旧实现不检查，cbSize 错时静默失败） */
function sendInputChecked(f: NonNullable<typeof fns>, input: Buffer, what: string): void {
  const sent = f.sendInput(1, input, INPUT_LAYOUT.cbSize);
  if (sent === 0) {
    const err = f.getLastError();
    throw new Error(`${ERR_PREFIX}: SendInput ${what}失败（返回 0——GetLastError=${err}，cbSize=${INPUT_LAYOUT.cbSize}）`);
  }
}

/** 鼠标点击（SendInput：move + left down/up） */
export function mouseClick(x: number, y: number): void {
  const f = ffi();
  f.setCursorPos(x, y);
  f.mouseEvent(0x0002, 0, 0, 0, 0); // LEFTDOWN
  f.mouseEvent(0x0004, 0, 0, 0, 0); // LEFTUP
}

/**
 * 鼠标双击（SendInput：move + left down/up ×2，间隔 ~80ms——双击语义，文件关联/启动应用，
 * plan 62）：单击在 Windows 双击速度阈值内只算"两次独立单击"（不触发文件关联打开），
 * 需 ~80ms 间隔的二次 down/up 组成双击。同步阻塞（busy-wait 80ms 可接受——设计 §关键实现点）。
 */
export function mouseDoubleClick(x: number, y: number): void {
  const f = ffi();
  f.setCursorPos(x, y);
  f.mouseEvent(0x0002, 0, 0, 0, 0); // LEFTDOWN
  f.mouseEvent(0x0004, 0, 0, 0, 0); // LEFTUP
  sleepSync(80); // 双击间隔（Windows GetDoubleClickTime 默认 500ms 阈值内）
  f.mouseEvent(0x0002, 0, 0, 0, 0);
  f.mouseEvent(0x0004, 0, 0, 0, 0);
}

/** 同步短延迟（busy-wait——mouseDoubleClick 双击间隔用；异步 sleep 不可用于同步原语，80ms 可接受） */
function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end);
}

/**
 * 键盘按键（plan 62 重构——主键 keybd_event + **修饰键统一 SendInput + KEYEVENTF_SCANCODE**）：
 * 带扫描码的修饰键才被 Windows 识别为系统快捷键（Win/Win+R 打开运行对话框 / Ctrl+Shift 切输入法——
 * keybd_event 纯 VK 无扫描码对系统快捷键无效，plan 57 实机验证 + plan 62 Win 键修复）。
 * vkCode null = 纯修饰键（修饰按下+抬起无主键，如 ctrl,shift 切输入法——原 sendModifierChord 路径
 * 合并进本函数，plan 62 决策：统一修饰键路径，sendModifierChord 删除）。
 * 扫描码 = MapVirtualKey(vk, MAPVK_VK_TO_VSC=0)；dwFlags = KEYEVENTF_SCANCODE（0x0008）。
 * INPUT 缓冲 = makeKeyboardInput（真实 ABI：cbSize=sizeof(INPUT) + ki 字段按 union 偏移——
 * 审查 🔴#1：旧实现 x86 布局 x64 死路）；SendInput 返回值检查（0 = 失败抛 ERR，不静默）。
 */
export function keyPress(vkCode: number | null, modifiers: number[] = []): void {
  const f = ffi();
  // 纯 Shift 中英切换特判（plan 57 修正——实测）：SendInput + KEYEVENTF_SCANCODE 的 Shift
  // 对 TSF 输入法（微软拼音 Win10/11）中英切换**无效**（指示器 label 不变）；keybd_event 发 shift 有效。
  // 仅特判"单 shift 修饰键 + 无主键"（中英切换场景）；组合键（ctrl+shift 切输入法 / win+R 等）保持
  // SendInput SCANCODE（plan 57/62 已验证系统快捷键识别必需）。
  if (vkCode === null && modifiers.length === 1 && modifiers[0] === VK.SHIFT) {
    f.keybdEvent(VK.SHIFT, 0, 0, 0); // 按下
    f.keybdEvent(VK.SHIFT, 0, 0x0002, 0); // KEYEVENTF_KEYUP
    return;
  }
  // 修饰键全按下（SendInput + KEYEVENTF_SCANCODE——带扫描码才被 Windows 识别为系统快捷键）
  const scancodes = modifiers.map((vk) => f.mapVirtualKey(vk, 0)); // MAPVK_VK_TO_VSC
  for (const [i, vk] of modifiers.entries()) {
    sendInputChecked(f, makeKeyboardInput(vk, scancodes[i]! & 0xffff, 0x0008), "修饰键按下"); // KEYEVENTF_SCANCODE
  }
  // 主键（keybd_event——主键无需扫描码，系统快捷键由修饰键识别）
  if (vkCode !== null) {
    f.keybdEvent(vkCode, 0, 0, 0); // 主键按下
    f.keybdEvent(vkCode, 0, 0x0002, 0); // KEYEVENTF_KEYUP
  }
  // 修饰键全抬起（SendInput + SCANCODE + KEYUP）
  for (const [i, vk] of modifiers.entries()) {
    sendInputChecked(f, makeKeyboardInput(vk, scancodes[i]! & 0xffff, 0x0008 | 0x0002), "修饰键抬起"); // KEYEVENTF_SCANCODE | KEYEVENTF_KEYUP
  }
}

/** 字符间延迟（防目标应用处理不过来丢字符——坑：极速批量 SendInput 打字不全） */
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 键盘输入文本（逐字符：ASCII 用虚拟键码，Unicode 用 SendInput KEYEVENTF_UNICODE）。
 *  间隔人类化（pit83）：默认 60-150ms 随机（模拟人类 + 防丢字符——40ms 固定间隔对真实
 *  应用如浏览器地址栏仍可能丢输入）；**长文本自动提速（plan 53 Step 15：>30 字符压缩间隔，
 *  总预算 3.5s——52 字符人类化间隔 60-150ms 超 5s 上限实证）**；humanize:false 用固定
 *  delayMs（默认 40，测试/内部用）。 */
export async function typeText(
  text: string,
  opts: { delayMs?: number; humanize?: boolean } = {},
): Promise<void> {
  const humanize = opts.humanize ?? true;
  const fixedMs = opts.delayMs ?? 40;
  for (const ch of text) {
    const code = charToVk(ch);
    if (code !== null) {
      keyPress(code);
    } else {
      typeUnicodeChar(ch);
    }
    await sleep(humanize ? humanizeDelayMs(text.length) : fixedMs);
  }
}

/** Unicode 字符输入（SendInput KEYEVENTF_UNICODE=0x4——wScan 直接传 UTF-16 码元；
 *  wVk 必须为 0——UNICODE 模式 Windows 忽略 wVk；真实 ABI 布局（审查 🔴#1：旧实现 wScan@8 是 x86 布局）） */
function typeUnicodeChar(ch: string): void {
  const unit = ch.charCodeAt(0);
  const f = ffi();
  sendInputChecked(f, makeKeyboardInput(0, unit, 0x0004), "Unicode 按下"); // KEYEVENTF_UNICODE
  sendInputChecked(f, makeKeyboardInput(0, unit, 0x0004 | 0x0002), "Unicode 抬起"); // + KEYEVENTF_KEYUP
}

/** 字符 → 虚拟键码（简化映射：ASCII 字母/数字/空格/回车；其余用 Unicode 输入） */
export function charToVk(ch: string): number | null {
  const code = ch.charCodeAt(0);
  if (ch === "\n" || ch === "\r") return 0x0d; // VK_RETURN
  if (ch === " ") return 0x20; // VK_SPACE
  if (code >= 48 && code <= 57) return code; // 0-9
  if (code >= 65 && code <= 90) return code; // A-Z
  if (code >= 97 && code <= 122) return code - 32; // a-z → A-Z
  return null; // 非简单字符（中文/符号），调用方用 SendInput Unicode 通道
}

/** 虚拟键码（PageDown/PageUp/方向键等） */
export const VK = {
  PAGEDOWN: 0x22,
  PAGEUP: 0x21,
  CONTROL: 0x11,
  SHIFT: 0x10,
  MENU: 0x12, // Alt
  LWIN: 0x5b,
} as const;

/** 窗口信息列表（枚举 + rect，供布局/清遮挡） */
export function listWindows(): WindowInfo[] {
  return enumWindows()
    .filter((w) => w.visible)
    .map((w) => ({ hwnd: w.hwnd, title: w.title || null, rect: getWindowRect(w.hwnd), visible: true }))
    .filter((w) => w.rect !== null);
}
