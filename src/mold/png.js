// 零依赖 PNG 输出 + 简单线段光栅化（Node 脚本用来产出纸印/正面预览/引擎成图）。
// 浏览器 UI 不走这里；UI 用 Canvas 2D。
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 简易光栅画布：坐标为像素、y 向下（调用方负责把 y-up 世界坐标翻好）。
export class Raster {
  constructor(width, height, background = [11, 16, 23, 255]) {
    this.width = width;
    this.height = height;
    this.px = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      this.px[i * 4] = background[0];
      this.px[i * 4 + 1] = background[1];
      this.px[i * 4 + 2] = background[2];
      this.px[i * 4 + 3] = background[3] ?? 255;
    }
  }

  blend(x, y, [r, g, b], alpha = 1) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    const a = alpha;
    const ia = 1 - a;
    this.px[i] = this.px[i] * ia + r * a;
    this.px[i + 1] = this.px[i + 1] * ia + g * a;
    this.px[i + 2] = this.px[i + 2] * ia + b * a;
    this.px[i + 3] = 255;
  }

  fillRect(x0, y0, x1, y1, color) {
    const xa = Math.max(0, Math.floor(Math.min(x0, x1)));
    const xb = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1)));
    const ya = Math.max(0, Math.floor(Math.min(y0, y1)));
    const yb = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1)));
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) this.blend(x, y, color, 1);
  }

  // 圆头粗线：对包围盒内像素做线段距离覆盖。
  line(x0, y0, x1, y1, widthPx, color, alpha = 1) {
    const r = widthPx / 2;
    const minX = Math.floor(Math.min(x0, x1) - r - 1);
    const maxX = Math.ceil(Math.max(x0, x1) + r + 1);
    const minY = Math.floor(Math.min(y0, y1) - r - 1);
    const maxY = Math.ceil(Math.max(y0, y1) + r + 1);
    const vx = x1 - x0, vy = y1 - y0;
    const L2 = vx * vx + vy * vy || 1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        let t = ((px - x0) * vx + (py - y0) * vy) / L2;
        t = Math.max(0, Math.min(1, t));
        const cx = x0 + t * vx, cy = y0 + t * vy;
        const d = Math.hypot(px - cx, py - cy);
        const cover = Math.max(0, Math.min(1, r + 0.6 - d));
        if (cover > 0) this.blend(x, y, color, alpha * cover);
      }
    }
  }

  // 虚线：按 [on, off] 像素沿线段走样。
  dashedLine(x0, y0, x1, y1, widthPx, color, dash = [7, 5]) {
    const total = Math.hypot(x1 - x0, y1 - y0);
    if (total <= 0.01) return;
    const ux = (x1 - x0) / total, uy = (y1 - y0) / total;
    let d = 0;
    let on = true;
    let cycle = 0;
    while (d < total) {
      const len = on ? dash[0] : dash[1];
      const d2 = Math.min(total, d + len);
      if (on) {
        this.line(x0 + ux * d, y0 + uy * d, x0 + ux * d2, y0 + uy * d2, widthPx, color);
      }
      d = d2;
      on = !on;
      cycle++;
      if (cycle > 10000) break;
    }
  }

  toPng() {
    return encodePng(this.width, this.height, this.px);
  }
}

// 通用线段列表渲染。segments: [{x0,y0,x1,y1,color:[r,g,b],width?,dash?}]
export function renderSegmentListPng({ width, height, background, segments }) {
  const raster = new Raster(width, height, background);
  for (const s of segments) {
    const w = s.width ?? 2;
    if (s.dash) raster.dashedLine(s.x0, s.y0, s.x1, s.y1, w, s.color, s.dash);
    else raster.line(s.x0, s.y0, s.x1, s.y1, w, s.color);
  }
  return raster.toPng();
}
