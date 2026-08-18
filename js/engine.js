/* ============================================================
   拯救废片 · Rescue Bad Photo — 图像处理引擎
   ------------------------------------------------------------
   纯像素运算，全部作用于 { data: Uint8ClampedArray, width, height }。
   实现 SKILL.md / photo-rescue-guide.md 中的程序化流程：
   自动白平衡 → 影调拉伸 → S 曲线 → 饱和度 → 局部对比 →
   光影塑形 (dodge/burn) → 分区调色 (split-tone) → 暗角 →
   锐化 → 降噪 → 老照片修复 → 构图裁切（另见 classify.js）。
   纯函数可在 Node 中单测；仅 rotate/decode 依赖 Canvas（浏览器侧胶水）。
   ============================================================ */

const Engine = (() => {
  "use strict";

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const lumaOf = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  /* ---------------- color space ---------------- */

  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    return [h, s, l];
  }

  function hsl2rgb(h, s, l) {
    if (s === 0) { const v = l * 255; return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [hue2rgb(h + 1 / 3) * 255, hue2rgb(h) * 255, hue2rgb(h - 1 / 3) * 255];
  }

  function rgb2ycbcr(r, g, b) {
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    return [y, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b];
  }
  function ycbcr2rgb(y, cb, cr) {
    const r = y + 1.402 * (cr - 128);
    const g = y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
    const b = y + 1.772 * (cb - 128);
    return [r, g, b];
  }

  /* ---------------- box blur (separable, sliding window) ---------------- */

  function boxBlurRGBA(src, w, h, r) {
    if (r <= 0) return src.slice();
    const n = w * h;
    const tmp = new Float32Array(n * 4);
    const dst = new Uint8ClampedArray(n * 4);
    const win = 2 * r + 1;
    const cx = (x) => (x < 0 ? 0 : x > w - 1 ? w - 1 : x);
    const cy = (y) => (y < 0 ? 0 : y > h - 1 ? h - 1 : y);

    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let c = 0; c < 4; c++) {
        let acc = 0;
        for (let x = -r; x <= r; x++) acc += src[row + cx(x) * 4 + c];
        for (let x = 0; x < w; x++) {
          tmp[row + x * 4 + c] = acc / win;
          acc += src[row + cx(x + r + 1) * 4 + c] - src[row + cx(x - r) * 4 + c];
        }
      }
    }
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let acc = 0;
        for (let y = -r; y <= r; y++) acc += tmp[cy(y) * w * 4 + x * 4 + c];
        for (let y = 0; y < h; y++) {
          dst[y * w * 4 + x * 4 + c] = acc / win;
          acc += tmp[cy(y + r + 1) * w * 4 + x * 4 + c] - tmp[cy(y - r) * w * 4 + x * 4 + c];
        }
      }
    }
    return dst;
  }

  function boxBlurLuma(src, w, h, r) {
    if (r <= 0) return src.slice();
    const n = w * h;
    const tmp = new Float32Array(n);
    const dst = new Float32Array(n);
    const win = 2 * r + 1;
    const cx = (x) => (x < 0 ? 0 : x > w - 1 ? w - 1 : x);
    const cy = (y) => (y < 0 ? 0 : y > h - 1 ? h - 1 : y);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[row + cx(x)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / win;
        acc += src[row + cx(x + r + 1)] - src[row + cx(x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[cy(y) * w + x];
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = acc / win;
        acc += tmp[cy(y + r + 1) * w + x] - tmp[cy(y - r) * w + x];
      }
    }
    return dst;
  }

  /* ---------------- luma helpers ---------------- */

  function getLuma(d, w, h) {
    const n = w * h;
    const L = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      L[i] = lumaOf(d[p], d[p + 1], d[p + 2]);
    }
    return L;
  }

  /* 用 luma 映射改写 RGB：factor = newLuma / oldLuma（保持色相/饱和度） */
  function applyLumaMap(d, w, h, newLuma) {
    const n = w * h;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const old = lumaOf(d[p], d[p + 1], d[p + 2]);
      const nl = newLuma[i];
      const f = old > 1e-4 ? nl / old : (nl > 0 ? 1 : 0);
      d[p] = clamp(f * d[p], 0, 255);
      d[p + 1] = clamp(f * d[p + 1], 0, 255);
      d[p + 2] = clamp(f * d[p + 2], 0, 255);
    }
  }

  /* ---------------- analysis ---------------- */

  function analyze(d, w, h) {
    const n = w * h;
    const hist = new Float64Array(64);
    let sumL = 0, sumS = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      const L = lumaOf(r, g, b);
      sumL += L;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      sumS += sat;
      hist[clamp((L / 255 * 64) | 0, 0, 63)]++;
    }
    // percentile luma
    const pct = (p) => {
      const target = p * n;
      let cum = 0;
      for (let i = 0; i < 64; i++) {
        cum += hist[i];
        if (cum >= target) return (i + 0.5) / 64 * 255;
      }
      return 255;
    };
    const p1 = pct(0.01), p99 = pct(0.99);
    return {
      meanLuma: sumL / n,
      meanSat: sumS / n,
      p1, p99, hist,
      contrast: p99 - p1
    };
  }

  /* ---------------- 程序化操作 ---------------- */

  /* 自动白平衡：以高光中接近中性像素估计色温，缩放通道 */
  function autoWhiteBalance(d, w, h, strength) {
    strength = strength == null ? 1 : strength;
    const n = w * h;
    let sr = 0, sg = 0, sb = 0, cnt = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      const L = lumaOf(r, g, b);
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      if (L > 60 && L < 235 && sat < 0.28) {
        sr += r; sg += g; sb += b; cnt++;
      }
    }
    if (cnt < n * 0.002) return d;
    const ar = sr / cnt, ag = sg / cnt, ab = sb / cnt;
    const target = (ar + ag + ab) / 3;
    const fr = clamp(target / ar, 0.88, 1.14);
    const fg = clamp(target / ag, 0.88, 1.14);
    const fb = clamp(target / ab, 0.88, 1.14);
    const mix = (f) => 1 + (f - 1) * strength;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      d[p] = clamp(d[p] * mix(fr), 0, 255);
      d[p + 1] = clamp(d[p + 1] * mix(fg), 0, 255);
      d[p + 2] = clamp(d[p + 2] * mix(fb), 0, 255);
    }
    return d;
  }

  /* 影调映射：黑/白点拉伸 + gamma，luma-preserving */
  function toneMap(d, w, h, opts) {
    const { black = 8, white = 248, gamma = 1.0 } = opts || {};
    const L = getLuma(d, w, h);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      let v = (L[i] - black) / (white - black);
      v = clamp(v, 0, 1);
      if (gamma !== 1) v = Math.pow(v, gamma);
      L[i] = v * 255;
    }
    applyLumaMap(d, w, h, L);
    return d;
  }

  /* S 曲线（影调对比）：在 luma 上做 smoothstep 增强 */
  function sCurve(d, w, h, strength) {
    const L = getLuma(d, w, h);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      const v = L[i] / 255;
      const s = smooth(v);
      L[i] = lerp(v, s, strength) * 255;
    }
    applyLumaMap(d, w, h, L);
    return d;
  }

  /* 饱和度 */
  function saturation(d, w, h, factor) {
    const n = w * h;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = d[p], g = d[p + 1], b = d[p + 2];
      const L = lumaOf(r, g, b);
      d[p] = clamp(L + (r - L) * factor, 0, 255);
      d[p + 1] = clamp(L + (g - L) * factor, 0, 255);
      d[p + 2] = clamp(L + (b - L) * factor, 0, 255);
    }
    return d;
  }

  /* 局部对比（大半径 unsharp on luma） */
  function localContrast(d, w, h, radius, amount) {
    const L = getLuma(d, w, h);
    const blur = boxBlurLuma(L, w, h, radius);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      L[i] = clamp(L[i] + (L[i] - blur[i]) * amount, 0, 255);
    }
    applyLumaMap(d, w, h, L);
    return d;
  }

  /* 光影塑形（dodge/burn）：提亮主体平面、加深阴影，可选方向性 */
  function dodgeBurn(d, w, h, amount, keyAngleDeg) {
    const L = getLuma(d, w, h);
    const n = w * h;
    const a = (keyAngleDeg || 0) * Math.PI / 180;
    const dx = Math.cos(a), dy = Math.sin(a);
    const cx = w / 2, cy = h / 2, maxd = Math.sqrt(cx * cx + cy * cy);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = L[i] / 255;
        // midtones curve: lift mid-high, press low
        let dodge = smooth(v) * 0.5 + v * 0.5;      // brighten mid-high
        let burn = v * v * 0.55 + v * 0.45;          // deepen shadows
        // direction: side facing the key light gets a bit more lift
        const dir = ((x - cx) * dx + (y - cy) * dy) / maxd; // -1..1
        const facing = smooth(dir * 0.5 + 0.5);       // 0 (back) .. 1 (front)
        const shape = lerp(burn, dodge, facing);
        L[i] = lerp(v, shape, amount) * 255;
      }
    }
    applyLumaMap(d, w, h, L);
    return d;
  }

  /* 分区调色：高光暖、阴影冷（split-tone） */
  function splitTone(d, w, h, opts) {
    const { hiHue = 0.08, loHue = 0.6, sat = 0.18, balance = 0.35 } = opts || {};
    const n = w * h;
    const hiCol = hsl2rgb(hiHue, sat, 0.62);
    const loCol = hsl2rgb(loHue, sat, 0.34);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const L = lumaOf(d[p], d[p + 1], d[p + 2]) / 255;
      const t = smooth((L - 0.35) / 0.5); // 0 shadow .. 1 highlight
      const m = t > 0.5 ? (t - 0.5) * 2 * (1 - balance) : (1 - t) * 2 * balance;
      const wgt = m * 0.35;
      if (wgt > 0.001) {
        const col = t > 0.5 ? hiCol : loCol;
        d[p] = clamp(lerp(d[p], col[0], wgt), 0, 255);
        d[p + 1] = clamp(lerp(d[p + 1], col[1], wgt), 0, 255);
        d[p + 2] = clamp(lerp(d[p + 2], col[2], wgt), 0, 255);
      }
    }
    return d;
  }

  /* 暗角 */
  function vignette(d, w, h, strength) {
    const cx = w / 2, cy = h / 2;
    const maxd = Math.sqrt(cx * cx + cy * cy);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dist = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / maxd;
        const f = 1 - strength * smooth(dist);
        const p = (y * w + x) * 4;
        d[p] *= f; d[p + 1] *= f; d[p + 2] *= f;
      }
    }
    return d;
  }

  /* 锐化（unsharp mask） */
  function sharpen(d, w, h, radius, amount) {
    const blur = boxBlurRGBA(d, w, h, radius);
    const n = w * h;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      for (let c = 0; c < 3; c++) {
        const v = d[p + c];
        d[p + c] = clamp(v + (v - blur[p + c]) * amount, 0, 255);
      }
    }
    return d;
  }

  /* 降噪：chroma 模糊 + luma 边缘保留模糊 */
  function denoise(d, w, h, opts) {
    const { chromaRadius = 2, lumaRadius = 1, edgeKeep = 0.25 } = opts || {};
    const n = w * h;

    // --- chroma: YCbCr, blur Cb/Cr ---
    const cb = new Float32Array(n), cr = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const c = rgb2ycbcr(d[p], d[p + 1], d[p + 2]);
      cb[i] = c[1]; cr[i] = c[2];
    }
    const cbB = boxBlurLuma(cb, w, h, chromaRadius);
    const crB = boxBlurLuma(cr, w, h, chromaRadius);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const c = ycbcr2rgb(lumaOf(d[p], d[p + 1], d[p + 2]), cbB[i], crB[i]);
      d[p] = clamp(c[0], 0, 255);
      d[p + 1] = clamp(c[1], 0, 255);
      d[p + 2] = clamp(c[2], 0, 255);
    }

    // --- luma edge-aware blur ---
    if (lumaRadius > 0) {
      const L = getLuma(d, w, h);
      // sobel edge magnitude
      const edge = new Float32Array(n);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          const gx = -L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1] + L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1];
          const gy = -L[i - w - 1] - 2 * L[i - w] - L[i - w + 1] + L[i + w - 1] + 2 * L[i + w] + L[i + w + 1];
          edge[i] = Math.sqrt(gx * gx + gy * gy);
        }
      }
      const blur = boxBlurLuma(L, w, h, lumaRadius);
      for (let i = 0; i < n; i++) {
        const e = edge[i] / 300; // ~normalize
        const keep = smooth(e / edgeKeep); // 0 smooth .. 1 keep
        L[i] = lerp(blur[i], L[i], keep);
      }
      applyLumaMap(d, w, h, L);
    }
    return d;
  }

  /* 老照片 / 黑白照修复 + 温和的推测性上色 */
  function restoreOld(d, w, h, opts) {
    const { contrast = 1.25, tint = 0.10 } = opts || {};
    toneMap(d, w, h, { black: 12, white: 246, gamma: 0.92 });
    const L = getLuma(d, w, h);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      let v = L[i] / 255;
      v = 0.5 + (v - 0.5) * contrast;
      L[i] = clamp(v, 0, 1) * 255;
    }
    applyLumaMap(d, w, h, L);
    // 温和暖调（推测性上色）
    const warm = hsl2rgb(0.085, 0.5, 0.5);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const v = lumaOf(d[p], d[p + 1], d[p + 2]) / 255;
      const wgt = tint * (0.55 + 0.45 * v);
      d[p] = clamp(lerp(d[p], warm[0], wgt), 0, 255);
      d[p + 1] = clamp(lerp(d[p + 1], warm[1], wgt), 0, 255);
      d[p + 2] = clamp(lerp(d[p + 2], warm[2], wgt), 0, 255);
    }
    return d;
  }

  /* 肖像背景柔化（模拟浅景深）：椭圆主体外做径向缩放模糊 */
  function portraitBokeh(d, w, h, opts) {
    const { cx, cy, rx, ry, strength = 0.5 } = opts || {};
    if (!(rx > 1 && ry > 1)) return d;
    const n = w * h;
    const out = new Uint8ClampedArray(d);
    const TAPS = 8;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = (x - cx) / rx, ny = (y - cy) / ry;
        const inE = nx * nx + ny * ny;
        if (inE < 1) continue; // keep subject sharp
        const dist = Math.sqrt(inE);
        const amt = clamp((dist - 1) * strength * 2.2, 0, 1);
        if (amt < 0.02) continue;
        // radial zoom blur toward subject center
        const ox = (x - cx) / dist, oy = (y - cy) / dist;
        const maxR = Math.min(w, h) * 0.045 * amt;
        let r = 0, g = 0, b = 0, wsum = 0;
        for (let t = 0; t <= TAPS; t++) {
          const rr = (t / TAPS) * maxR;
          const xx = clamp(Math.round(x - ox * rr), 0, w - 1);
          const yy = clamp(Math.round(y - oy * rr), 0, h - 1);
          const p = (yy * w + xx) * 4;
          const wgt = 1 / (t + 1);
          r += d[p] * wgt; g += d[p + 1] * wgt; b += d[p + 2] * wgt; wsum += wgt;
        }
        const p = (y * w + x) * 4;
        out[p] = lerp(d[p], r / wsum, amt);
        out[p + 1] = lerp(d[p + 1], g / wsum, amt);
        out[p + 2] = lerp(d[p + 2], b / wsum, amt);
      }
    }
    d.set(out);
    return d;
  }

  /* 胶片颗粒：为 luma 叠加可复现的细微噪声（胶片/复古风格用） */
  function grain(d, w, h, amount, seed) {
    if (amount <= 0) return d;
    let s = seed || 12345;
    const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const n = w * h;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const g = (rand() - 0.5) * amount * 2;
      d[p] = clamp(d[p] + g, 0, 255);
      d[p + 1] = clamp(d[p + 1] + g, 0, 255);
      d[p + 2] = clamp(d[p + 2] + g, 0, 255);
    }
    return d;
  }

  /* 复古褪色（retro）：压饱和 + 提亮暗部 + 暖褐调 */
  function fadeRetro(d, w, h, amount) {
    const n = w * h;
    const tint = [206, 178, 138];
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const L = lumaOf(d[p], d[p + 1], d[p + 2]);
      const f = 1 - amount;
      const lift = (1 - amount) * 22; // 提亮暗部
      const v = L * f + lift;
      d[p] = clamp(v * 0.96 + tint[0] * amount * 0.5, 0, 255);
      d[p + 1] = clamp(v * 0.94 + tint[1] * amount * 0.5, 0, 255);
      d[p + 2] = clamp(v * 0.88 + tint[2] * amount * 0.5, 0, 255);
    }
    return d;
  }

  /* 清新高调（fresh）：提亮 + 降低对比 + 轻微冷调 */
  function airyHighKey(d, w, h, amount) {
    const L = getLuma(d, w, h);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      const v = L[i] / 255;
      const lifted = 0.5 + (v - 0.5) * (1 - 0.18 * amount);
      L[i] = clamp(lifted * 255 + 14 * amount, 0, 255);
    }
    applyLumaMap(d, w, h, L);
    const cool = hsl2rgb(0.56, 0.35, 0.5);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const v = lumaOf(d[p], d[p + 1], d[p + 2]) / 255;
      const wgt = 0.06 * amount * (0.4 + 0.6 * (1 - v));
      d[p] = clamp(lerp(d[p], cool[0], wgt), 0, 255);
      d[p + 1] = clamp(lerp(d[p + 1], cool[1], wgt), 0, 255);
      d[p + 2] = clamp(lerp(d[p + 2], cool[2], wgt), 0, 255);
    }
    return d;
  }

  /* 电影感（cinema）：压暗边缘 + 青橙分离 + 更强对比 */
  function cinemaGrade(d, w, h, amount) {
    const L = getLuma(d, w, h);
    const n = w * h;
    for (let i = 0; i < n; i++) {
      const v = L[i] / 255;
      const c = 0.5 + (v - 0.5) * (1 + 0.22 * amount);
      L[i] = clamp(c * 255, 0, 255);
    }
    applyLumaMap(d, w, h, L);
    const teal = [64, 130, 140], orange = [232, 150, 80];
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const v = lumaOf(d[p], d[p + 1], d[p + 2]) / 255;
      if (v > 0.55) {
        const wgt = (v - 0.55) * 2 * 0.16 * amount;
        d[p] = clamp(lerp(d[p], orange[0], wgt), 0, 255);
        d[p + 1] = clamp(lerp(d[p + 1], orange[1], wgt), 0, 255);
        d[p + 2] = clamp(lerp(d[p + 2], orange[2], wgt), 0, 255);
      } else {
        const wgt = (0.55 - v) * 2 * 0.16 * amount;
        d[p] = clamp(lerp(d[p], teal[0], wgt), 0, 255);
        d[p + 1] = clamp(lerp(d[p + 1], teal[1], wgt), 0, 255);
        d[p + 2] = clamp(lerp(d[p + 2], teal[2], wgt), 0, 255);
      }
    }
    return d;
  }

  /* ---------------- 缩略 / 旋转检测 ---------------- */

  function downsample(d, w, h, maxSide) {
    if (Math.max(w, h) <= maxSide) return { data: d.slice(), width: w, height: h };
    const s = maxSide / Math.max(w, h);
    const nw = Math.max(2, Math.round(w * s));
    const nh = Math.max(2, Math.round(h * s));
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const sy0 = Math.floor(y / s), sy1 = Math.min(h - 1, Math.ceil((y + 1) / s));
      for (let x = 0; x < nw; x++) {
        const sx0 = Math.floor(x / s), sx1 = Math.min(w - 1, Math.ceil((x + 1) / s));
        let r = 0, g = 0, b = 0, a = 0, cnt = 0;
        for (let yy = sy0; yy <= sy1; yy++) {
          for (let xx = sx0; xx <= sx1; xx++) {
            const o = (yy * w + xx) * 4;
            r += d[o]; g += d[o + 1]; b += d[o + 2]; a += d[o + 3]; cnt++;
          }
        }
        const o = (y * nw + x) * 4;
        out[o] = r / cnt; out[o + 1] = g / cnt; out[o + 2] = b / cnt; out[o + 3] = a / cnt;
      }
    }
    return { data: out, width: nw, height: nh };
  }

  /* 水平倾斜检测：Sobel 梯度方向直方图，仅接受小角度 */
  function detectRotation(d, w, h) {
    const small = downsample(d, w, h, 480);
    const sd = small.data, sw = small.width, sh = small.height;
    const L = getLuma(sd, sw, sh);
    const bins = new Float64Array(181); // -9°..9° step 0.1
    let total = 0;
    for (let y = 1; y < sh - 1; y++) {
      for (let x = 1; x < sw - 1; x++) {
        const i = y * sw + x;
        const gx = -L[i - sw - 1] - 2 * L[i - 1] - L[i + sw - 1] + L[i - sw + 1] + 2 * L[i + 1] + L[i + sw + 1];
        const gy = -L[i - sw - 1] - 2 * L[i - sw] - L[i - sw + 1] + L[i + sw - 1] + 2 * L[i + sw] + L[i + sw + 1];
        const mag = Math.sqrt(gx * gx + gy * gy);
        if (mag < 40) continue;
        let ang = Math.atan2(gy, gx) * 180 / Math.PI;
        // 梯度方向 → 边缘方向（与梯度垂直）
        ang += 90;
        // 归一化到 [-90, 90)，近水平边取小角度
        while (ang < -90) ang += 180;
        while (ang >= 90) ang -= 180;
        if (Math.abs(ang) > 9) continue;
        const idx = Math.round((ang + 9) / 0.1);
        if (idx >= 0 && idx < 181) { bins[idx] += mag; total += mag; }
      }
    }
    if (total < 1) return { angle: 0, confidence: 0 };
    let best = 0, bestVal = 0;
    for (let i = 0; i < 181; i++) if (bins[i] > bestVal) { bestVal = bins[i]; best = i; }
    // 邻域窗口和（能量会散布到相邻 0.1° 分箱），用加权平均求更精确的角度
    const W = 5;
    let winSum = 0, winWsum = 0;
    for (let i = Math.max(0, best - W); i <= Math.min(180, best + W); i++) {
      const ang = (i / 10) - 9;
      winSum += bins[i];
      winWsum += bins[i] * ang;
    }
    const angle = winWsum / Math.max(1e-6, winSum);
    const confidence = winSum / total;
    // 只在角度合理且置信度足够时采用
    if (Math.abs(angle) < 0.35 || Math.abs(angle) > 7 || confidence < 0.22) {
      return { angle: 0, confidence };
    }
    return { angle, confidence };
  }

  /* ---------------- 导出 ---------------- */

  return {
    clamp, lerp, smooth, lumaOf,
    rgb2hsl, hsl2rgb, rgb2ycbcr, ycbcr2rgb,
    boxBlurRGBA, boxBlurLuma, getLuma, applyLumaMap,
    analyze, downsample, detectRotation,
    autoWhiteBalance, toneMap, sCurve, saturation,
    localContrast, dodgeBurn, splitTone, vignette,
    sharpen, denoise, restoreOld, portraitBokeh,
    grain, fadeRetro, airyHighKey, cinemaGrade
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = { Engine };
