// =============================================================================
// 测试：screen-mcp YOLO 图标检测纯函数（preprocessYolo/decodeYolo/nms——plan 59）
// 覆盖：
//   1 preprocessYolo：letterbox 640 形状/pad（横屏/竖屏/方形/奇数 pad）——mock 零真实模型
//   2 decodeYolo：cxcywh→xyxy + 回映射原图坐标（含 y 方向 pad 场景——修复试制负值 bug）
//   3 nms：重叠框合并 / 分离框保留 / iou 边界
// 纯函数测试（零 onnx 模型依赖——tensor 由 mock RGBA 构造，不跑推理）。
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式）
// =============================================================================

import { strict as assert } from "node:assert";

import { preprocessYolo, decodeYolo, nms, YOLO_INPUT_SIZE, YOLO_PAD_VALUE, type YoloBox } from "./yolo.ts";

/** 构造纯色 RGBA 像素（alpha 255——decodeBmp 输出形态） */
function solidRgba(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

/** 构造 C-major 布局 [1,5,8400] 输出（候选 i 的 [cx,cy,w,h,conf]） */
function mockOutput(candidates: Array<[number, number, number, number, number]>): Float32Array {
  const N = 8400;
  const data = new Float32Array(5 * N);
  candidates.forEach(([cx, cy, w, h, conf], i) => {
    data[i] = cx;
    data[N + i] = cy;
    data[2 * N + i] = w;
    data[3 * N + i] = h;
    data[4 * N + i] = conf;
  });
  return data;
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp yolo（YOLO 图标检测纯函数——plan 59）");

  // ---------------------------------------------------------------------------
  // 1. preprocessYolo：letterbox 形状/pad
  // ---------------------------------------------------------------------------

  test("preprocessYolo：横屏 800x500 → 640x640 tensor + scale 0.8 + padH 120（内容居中，pad 区 114）", () => {
    const rgba = solidRgba(800, 500, 255, 0, 0); // 纯红
    const { tensor, scale, padW, padH } = preprocessYolo(rgba, 800, 500);
    assert.deepEqual(tensor.dims, [1, 3, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE], "tensor [1,3,640,640]");
    assert.equal(scale, 0.8, "scale = min(640/800, 640/500) = 0.8");
    assert.equal(padW, 0, "横屏宽方向无 pad");
    assert.equal(padH, 120, "高方向 pad = (640-400)/2 = 120（上 pad）");
    const plane = YOLO_INPUT_SIZE * YOLO_INPUT_SIZE;
    const data = tensor.data as Float32Array;
    // pad 区（左上角 0,0）三通道 = 114/255（float32 存储精度 ≈ 1e-8 误差，容差比较）
    const padVal = YOLO_PAD_VALUE / 255;
    assert.ok(Math.abs(data[0] - padVal) < 1e-6, `pad 区 R = 114/255（实际 ${data[0]}）`);
    assert.ok(Math.abs(data[plane] - padVal) < 1e-6, "pad 区 G = 114/255");
    assert.ok(Math.abs(data[2 * plane] - padVal) < 1e-6, "pad 区 B = 114/255");
    // 内容区（resize 后 (0,0) → 上 pad 120、左 pad 0）：纯红 R=1.0 G=0 B=0
    const contentIdx = 120 * YOLO_INPUT_SIZE + 0; // row 120, col 0
    assert.equal(data[contentIdx], 1.0, "内容区 (0,0) R = 255/255 = 1.0");
    assert.equal(data[plane + contentIdx], 0, "内容区 G = 0");
    assert.equal(data[2 * plane + contentIdx], 0, "内容区 B = 0");
  });

  test("preprocessYolo：竖屏 400x800 → padW 160（x 方向 pad，内容居中）", () => {
    const rgba = solidRgba(400, 800, 0, 255, 0); // 纯绿
    const { tensor, scale, padW, padH } = preprocessYolo(rgba, 400, 800);
    assert.deepEqual(tensor.dims, [1, 3, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE], "tensor [1,3,640,640]");
    assert.equal(scale, 0.8, "scale = min(640/400, 640/800) = 0.8");
    assert.equal(padW, 160, "宽方向 pad = (640-320)/2 = 160（左 pad）");
    assert.equal(padH, 0, "竖屏高方向无 pad");
    const plane = YOLO_INPUT_SIZE * YOLO_INPUT_SIZE;
    const data = tensor.data as Float32Array;
    const padVal = YOLO_PAD_VALUE / 255;
    assert.ok(Math.abs(data[0] - padVal) < 1e-6, "pad 区（左上）114/255");
    const contentIdx = 0 * YOLO_INPUT_SIZE + 160; // row 0, col 160（左 pad 后内容起点）
    assert.equal(data[contentIdx], 0, "R = 0（绿）");
    assert.equal(data[plane + contentIdx], 1.0, "内容区 (0,0) G = 255/255 = 1.0");
  });

  test("preprocessYolo：方形 640x640 → 零 pad", () => {
    const rgba = solidRgba(640, 640, 128, 128, 128);
    const { scale, padW, padH } = preprocessYolo(rgba, 640, 640);
    assert.equal(scale, 1, "scale = 1");
    assert.equal(padW, 0, "无宽 pad");
    assert.equal(padH, 0, "无高 pad");
  });

  test("preprocessYolo：奇数总 pad 800x499 → padH = floor(241/2) = 120（取整向下）", () => {
    const rgba = solidRgba(800, 499, 255, 255, 255);
    const { scale, padW, padH, tensor } = preprocessYolo(rgba, 800, 499);
    assert.equal(scale, 0.8, "scale = min(640/800, 640/499) = 0.8");
    assert.equal(padW, 0, "宽方向零 pad（800*0.8 = 640）");
    assert.equal(padH, 120, "newH = round(499*0.8) = 399，总 pad 241，上 pad floor(241/2) = 120");
    assert.deepEqual(tensor.dims, [1, 3, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE]);
  });

  // ---------------------------------------------------------------------------
  // 2. decodeYolo：cxcywh→xyxy + 回映射（含 y 方向 pad——负值 bug 回归）
  // ---------------------------------------------------------------------------

  test("decodeYolo：横屏 2560x1440（scale 0.25, padW 0, padH 140）cxcywh → xyxy 原图坐标", () => {
    // 原图对象中心 (1280, 700) 400x200：canvas cx = 1280*0.25 = 320, cy = 700*0.25+140 = 315
    const out = mockOutput([[320, 315, 100, 50, 0.9]]);
    const boxes = decodeYolo(out, 0.25, 0, 140);
    assert.equal(boxes.length, 1, "conf 0.9 > 0.25 保留");
    const b = boxes[0]!;
    assert.equal(b.x1, 1080, "x1 = (320-0)/0.25 - 400/2");
    assert.equal(b.y1, 600, "y1 = (315-140)/0.25 - 200/2");
    assert.equal(b.x2, 1480, "x2");
    assert.equal(b.y2, 800, "y2");
    assert.ok(Math.abs(b.conf - 0.9) < 1e-5, `conf 透传（float32 精度，实际 ${b.conf}）`);
  });

  test("decodeYolo：y 方向 pad 场景（顶部对象）——修复试制负值 bug（总 pad 回映射会得负 y）", () => {
    // 原图顶部对象中心 y=100：canvas cy = 100*0.25 + 140 = 165
    // 旧 bug（总 pad 280 回映射）：(165-280)/0.25 = -460 → y 负值
    const out = mockOutput([[320, 165, 40, 20, 0.8]]);
    const boxes = decodeYolo(out, 0.25, 0, 140);
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0]!.y1, 60, "y1 = (100 - 80/2) = 60 ≥ 0（回映射正确，无负值）");
    assert.equal(boxes[0]!.y2, 140, "y2 = 100 + 40 = 140");
    assert.equal(boxes[0]!.x1, 1200, "x1 = 1280 - 160/2 = 1200");
  });

  test("decodeYolo：竖屏 1440x2560（scale 0.25, padW 140, padH 0）x 方向 pad 回映射", () => {
    // 原图对象中心 (200, 300) 160x96：canvas cx = 200*0.25+140 = 190, cy = 300*0.25 = 75
    const out = mockOutput([[190, 75, 40, 24, 0.7]]);
    const boxes = decodeYolo(out, 0.25, 140, 0);
    assert.equal(boxes.length, 1);
    const b = boxes[0]!;
    assert.equal(b.x1, 120, "x1 = (190-140)/0.25 - 160/2");
    assert.equal(b.y1, 252, "y1 = 300 - 96/2");
    assert.equal(b.x2, 280, "x2");
    assert.equal(b.y2, 348, "y2");
    assert.ok(Math.abs(b.conf - 0.7) < 1e-5, "conf 透传（float32 精度）");
  });

  test("decodeYolo：conf 过滤（低置信丢弃 + confThresh 参数生效）", () => {
    // 候选 0 conf 0.9 保留；候选 1 conf 0.1 丢弃；候选 2 conf 0.3——confThresh=0.25 保留，0.5 丢弃
    const out = mockOutput([
      [320, 315, 100, 50, 0.9],
      [100, 200, 10, 10, 0.1],
      [200, 300, 20, 20, 0.3],
    ]);
    const def = decodeYolo(out, 0.25, 0, 140, 0.25);
    assert.equal(def.length, 2, "默认阈值 0.25：conf 0.9 + 0.3 保留");
    assert.equal(decodeYolo(out, 0.25, 0, 140, 0.5).length, 1, "阈值 0.5：仅 conf 0.9 保留");
  });

  // ---------------------------------------------------------------------------
  // 3. nms：重叠合并 / 分离保留 / iou 边界
  // ---------------------------------------------------------------------------

  test("nms：完全重叠两框 → 只保留高置信", () => {
    const boxes: YoloBox[] = [
      { x1: 100, y1: 100, x2: 200, y2: 200, conf: 0.9 },
      { x1: 100, y1: 100, x2: 200, y2: 200, conf: 0.8 },
    ];
    const keep = nms(boxes, boxes.map((b) => b.conf));
    assert.deepEqual(keep, [0], "重叠 iou=1 → 保留 conf 0.9 的框（索引 0）");
  });

  test("nms：分离两框 → 全保留", () => {
    const boxes: YoloBox[] = [
      { x1: 0, y1: 0, x2: 100, y2: 100, conf: 0.9 },
      { x1: 300, y1: 300, x2: 400, y2: 400, conf: 0.8 },
    ];
    const keep = nms(boxes, boxes.map((b) => b.conf));
    assert.deepEqual(keep, [0, 1], "分离（iou=0）→ 两框都保留（conf 降序）");
  });

  test("nms：部分重叠（iou > 0.5）→ 合并；iou 恰 0.5 → 保留（≤ 阈值）", () => {
    // A 与 B：同面积 100x100，水平重叠 80 → iou = 8000/(10000+10000-8000) ≈ 0.667 > 0.5
    const a: YoloBox = { x1: 0, y1: 0, x2: 100, y2: 100, conf: 0.9 };
    const b: YoloBox = { x1: 20, y1: 0, x2: 120, y2: 100, conf: 0.8 };
    const keep1 = nms([a, b], [0.9, 0.8]);
    assert.deepEqual(keep1, [0], "iou 0.667 > 0.5 → 合并");
    // iou 恰 0.5：重叠 50x100 → 5000/(10000+10000-5000) = 0.5 → ≤ 阈值保留
    const c: YoloBox = { x1: 0, y1: 0, x2: 100, y2: 100, conf: 0.9 };
    const d: YoloBox = { x1: 50, y1: 0, x2: 150, y2: 100, conf: 0.8 };
    const keep2 = nms([c, d], [0.9, 0.8]);
    assert.deepEqual(keep2, [0, 1], "iou = 0.5 恰在阈值 → 保留");
  });

  test("nms：三框（高置信重叠 + 独立）→ 高置信 + 独立保留", () => {
    const boxes: YoloBox[] = [
      { x1: 0, y1: 0, x2: 100, y2: 100, conf: 0.9 }, // 高置信
      { x1: 10, y1: 10, x2: 110, y2: 110, conf: 0.85 }, // 与 0 重叠 → 丢弃
      { x1: 500, y1: 500, x2: 600, y2: 600, conf: 0.6 }, // 独立 → 保留
    ];
    const keep = nms(boxes, boxes.map((b) => b.conf));
    assert.deepEqual(keep, [0, 2], "保留高置信框 + 独立框");
  });

  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`screen-mcp yolo 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
