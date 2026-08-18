/* 生成 PWA 图标（纯 Node，无依赖）：192 / 512（manifest）+ 180（apple-touch-icon） */
"use strict";

const zlib = require("zlib");
const fs = require("fs");
const path = require("path");

/* ---- PNG 编码 ---- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, "ascii");
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, c]);
}

function pngEncode(w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4;
      const p = (y * w + x) * 4;
      raw[o] = px[p]; raw[o + 1] = px[p + 1]; raw[o + 2] = px[p + 2]; raw[o + 3] = px[p + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

/* ---- 品牌图标绘制：琥珀色圆角方块 + 渐变 + 高光圆 ---- */
function drawIcon(S) {
  const px = Buffer.alloc(S * S * 4);
  const r = Math.round(S * 0.22);
  const inRoundRect = (x, y) => {
    if (x < r || x >= S - r || y < r || y >= S - r) {
      const cx = x < r ? r : x >= S - r ? S - 1 - r : x;
      const cy = y < r ? r : y >= S - r ? S - 1 - r : y;
      return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
    }
    return true;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const p = (y * S + x) * 4;
      if (!inRoundRect(x, y)) { px[p + 3] = 0; continue; }
      const t = (x + y) / (2 * S);
      let rr = Math.round(240 - 42 * t);
      let gg = Math.round(183 - 42 * t);
      let bb = Math.round(110 - 18 * t);
      // 高光圆（左上）
      const dx = x - S * 0.37, dy = y - S * 0.33;
      if (dx * dx + dy * dy < (S * 0.16) ** 2) {
        rr = Math.min(255, rr + 34); gg = Math.min(255, gg + 34); bb = Math.min(255, bb + 34);
      }
      px[p] = rr; px[p + 1] = gg; px[p + 2] = bb; px[p + 3] = 255;
    }
  }
  return pngEncode(S, S, px);
}

const outDir = path.join(__dirname, "..", "assets", "icons");
fs.mkdirSync(outDir, { recursive: true });

for (const size of [180, 192, 512]) {
  const buf = drawIcon(size);
  fs.writeFileSync(path.join(outDir, `icon-${size}.png`), buf);
  console.log(`assets/icons/icon-${size}.png  (${buf.length} bytes)`);
}
