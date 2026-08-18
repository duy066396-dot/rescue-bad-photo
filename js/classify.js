/* ============================================================
   拯救废片 · 自动工作流 — 照片类型判断 + 大师级构图裁切
   ------------------------------------------------------------
   对应 SKILL.md「Autopilot Default」与「Master Composition Rule」：
   - 自动分类：人像 / 风景 / 建筑 / 博物馆展览 / 产品食物 / 文档 /
     老照片(黑白/受损) / 混合场景
   - 自动选择审美方向
   - 构图评估：至少比较三种候选画幅，选择最强的画面
   ============================================================ */

const Classifier = (() => {
  "use strict";

  const E = (typeof Engine !== "undefined") ? Engine : null;

  /* ---------------- 统计 ---------------- */

  function computeStats(d, w, h) {
    const n = w * h;
    let sumL = 0, sumS = 0, skin = 0, sky = 0, warm = 0, dark = 0, bright = 0, bw = 0;
    let edgeDensity = 0, vertEdges = 0, horiEdges = 0, edgeTotal = 0;
    let topL = 0, topCnt = 0;
    let centerL = 0, centerCnt = 0;

    const L = E.getLuma(d, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, p = i * 4;
        const r = d[p], g = d[p + 1], b = d[p + 2];
        const l = L[i];
        sumL += l;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        sumS += sat;
        if (sat < 0.08) bw++;

        // 肤色（YCbCr 经典区间）
        if (r > 95 && g > 40 && b > 20 && r > g && r > b && (r - g) > 15) {
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          if (cr >= 133 && cr <= 180 && cb >= 77 && cb <= 130) skin++;
        }
        // 天空：上部偏蓝且亮
        if (y < h * 0.4 && b > r * 1.06 && b > 120 && l > 110) { sky++; topL += l; topCnt++; }
        // 暖色
        if (r - b > 30) warm++;
        if (l < 76) dark++;
        if (l > 190) bright++;
        // 边缘
        if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
          const gx = -L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1] + L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1];
          const gy = -L[i - w - 1] - 2 * L[i - w] - L[i - w + 1] + L[i + w - 1] + 2 * L[i + w] + L[i + w + 1];
          const mag = Math.sqrt(gx * gx + gy * gy);
          if (mag > 60) {
            edgeTotal++;
            const ang = Math.atan2(gy, gx) * 180 / Math.PI;
            const a = Math.abs(((ang % 180) + 180) % 180 - 90);
            if (a < 22.5) vertEdges++; else if (a > 67.5) horiEdges++;
          }
        }
        // 中央亮度
        const nx = (x / w - 0.5) * 2, ny = (y / h - 0.5) * 2;
        if (nx * nx + ny * ny < 0.28) { centerL += l; centerCnt++; }
      }
    }

    const pct = (v) => v / n;
    return {
      meanLuma: sumL / n,
      meanSat: sumS / n,
      skinRatio: pct(skin),
      skyRatio: pct(sky),
      warmRatio: pct(warm),
      darkRatio: pct(dark),
      brightRatio: pct(bright),
      bwScore: pct(bw),
      edgeDensity: edgeTotal / Math.max(1, n),
      verticalEdgeRatio: vertEdges / Math.max(1, edgeTotal),
      horizontalEdgeRatio: horiEdges / Math.max(1, edgeTotal),
      centerBrightness: centerCnt ? centerL / centerCnt : 0,
      topBrightness: topCnt ? topL / topCnt : 0,
      aspect: w / h
    };
  }

  /* ---------------- 类型 ---------------- */

  const TYPE_ZH = {
    portrait: "人像",
    landscape: "风景 / 旅行",
    architecture: "建筑 / 室内",
    museum: "博物馆展览",
    product: "产品 / 食物",
    document: "文档 / 艺术品",
    oldphoto: "老照片（黑白 / 受损）",
    mixed: "混合场景"
  };

  const TYPE_EN = {
    portrait: "portrait",
    landscape: "landscape/travel",
    architecture: "architecture/interior",
    museum: "museum/gallery exhibit",
    product: "product/food",
    document: "document/artwork",
    oldphoto: "black-and-white/old/damaged photo",
    mixed: "mixed scene"
  };

  const DIRECTION_ZH = {
    grand_landscape: "宏大风景 · 大片感",
    romantic_portrait: "浪漫人像 · 编辑感",
    geometric_arch: "几何建筑 · 秩序感",
    documentary: "纪实端正 · 克制可信",
    premium_commercial: "商业质感 · 高级成片",
    warm_filmic: "暖调胶片 · 复古氛围",
    dramatic_cinematic: "戏剧化电影感",
    clean_natural: "自然干净 · 克制",
    quiet_minimal: "极简安静"
  };

  function classify(d, w, h) {
    const small = E.downsample(d, w, h, 170);
    const s = computeStats(small.data, small.width, small.height);
    const reasons = [];
    let type = "mixed";
    let confidence = 0.5;
    let direction = "clean_natural";

    // 1) 黑白/老照片
    if (s.bwScore > 0.72 && s.meanSat < 0.07) {
      type = "oldphoto"; confidence = 0.9;
      reasons.push("全图饱和度极低，判定为黑白/老照片，优先做结构与对比修复");
      direction = "warm_filmic";
    }
    // 2) 人像（优先于风景：主体为人时天空只是背景）
    else if (s.skinRatio > 0.1 || (s.skinRatio > 0.06 && s.aspect < 0.9)) {
      type = "portrait"; confidence = 0.88;
      reasons.push("肤色区域占比高，判定为人像，采用人像修图配方");
      direction = "romantic_portrait";
    }
    // 3) 风景
    else if (s.skyRatio > 0.2 && s.skinRatio < 0.08) {
      type = "landscape"; confidence = 0.85;
      reasons.push("上部天空/高光占比高，判定为风景，采用史诗风景配方");
      direction = "grand_landscape";
    }
    // 4) 建筑
    else if (s.edgeDensity > 0.16 && s.verticalEdgeRatio > 0.5 && s.meanSat < 0.32) {
      type = "architecture"; confidence = 0.78;
      reasons.push("垂直线条与结构边缘密集，判定为建筑，优先矫正透视与几何");
      direction = "geometric_arch";
    }
    // 5) 博物馆展览（暗光 + 暖调 + 高细节）
    else if (s.darkRatio > 0.5 && s.meanLuma < 100 && s.warmRatio > 0.4 && s.edgeDensity > 0.1) {
      type = "museum"; confidence = 0.72;
      reasons.push("暗光暖调且细节丰富，判定为博物馆/展品照片，保持纪实可信");
      direction = "documentary";
    }
    // 6) 产品/食物（高饱和 + 中央亮主体）
    else if (s.meanSat > 0.3 && s.centerBrightness > 120) {
      type = "product"; confidence = 0.7;
      reasons.push("高饱和度且中央主体明亮，判定为产品/食物，强调质感与食欲");
      direction = "premium_commercial";
    }
    // 7) 文档/艺术品（低饱和 + 高边缘 + 明亮）
    else if (s.bwScore > 0.5 && s.edgeDensity > 0.12 && s.meanLuma > 130) {
      type = "document"; confidence = 0.68;
      reasons.push("低饱和、边缘密集、画面明亮，判定为文档/艺术品，优先保真与可读性");
      direction = "documentary";
    }
    // 8) 混合
    else {
      type = "mixed"; confidence = 0.5;
      reasons.push("未找到压倒性主体特征，按混合场景采用最克制的美化");
      direction = "clean_natural";
    }

    // 附加审美微调：低光高对比 → 电影感；暖调 → 胶片
    if (type !== "document" && type !== "museum" && type !== "oldphoto") {
      if (s.darkRatio > 0.45) {
        direction = "dramatic_cinematic";
      } else if (s.warmRatio > 0.55) {
        direction = "warm_filmic";
      }
    }

    return {
      type,
      typeZh: TYPE_ZH[type],
      typeEn: TYPE_EN[type],
      confidence: Math.round(confidence * 100),
      direction,
      directionZh: DIRECTION_ZH[direction] || DIRECTION_ZH.clean_natural,
      reasons,
      stats: s
    };
  }

  /* ---------------- 构图裁切 ---------------- */

  /* 返回 { x, y, width, height, aspectLabel, reason }，单位为像素 */
  function smartCrop(d, w, h, opts) {
    const type = (opts && opts.type) || "mixed";
    const strength = opts && opts.strength != null ? opts.strength : 0.5;
    const aspect = w / h;

    // --- 显著性网格（48 格，高反差 + 边缘 + 暖色/肤色加权） ---
    const G = 48;
    const small = E.downsample(d, w, h, 96);
    const L = E.getLuma(small.data, small.width, small.height);
    const blur = E.boxBlurLuma(L, small.width, small.height, 2);
    const sal = new Float32Array(small.width * small.height);
    for (let i = 0; i < sal.length; i++) {
      sal[i] = Math.abs(L[i] - blur[i]) + 0.4 * Math.min(L[i], 255 - L[i]);
    }
    // 皮肤/暖色权重
    const sd = small.data;
    for (let y = 0; y < small.height; y++) {
      for (let x = 0; x < small.width; x++) {
        const i = y * small.width + x, p = i * 4;
        const r = sd[p], g = sd[p + 1], b = sd[p + 2];
        if (r > g && r > b && (r - b) > 25) sal[i] *= 1.6;
      }
    }

    const gw = G, gh = Math.max(12, Math.round(G / aspect));
    const cell = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      const sy = Math.min(small.height - 1, Math.round((y + 0.5) * small.height / gh));
      for (let x = 0; x < gw; x++) {
        const sx = Math.min(small.width - 1, Math.round((x + 0.5) * small.width / gw));
        cell[y * gw + x] = sal[sy * small.width + sx];
      }
    }

    // 积分图
    const I = new Float32Array((gw + 1) * (gh + 1));
    for (let y = 1; y <= gh; y++) {
      for (let x = 1; x <= gw; x++) {
        I[y * (gw + 1) + x] = cell[(y - 1) * gw + (x - 1)] + I[(y - 1) * (gw + 1) + x] + I[y * (gw + 1) + (x - 1)] - I[(y - 1) * (gw + 1) + (x - 1)];
      }
    }
    const region = (x0, y0, x1, y1) => { // x1,y1 exclusive
      return I[y1 * (gw + 1) + x1] - I[y0 * (gw + 1) + x1] - I[y1 * (gw + 1) + x0] + I[y0 * (gw + 1) + x0];
    };

    // 加权质心（主体位置）
    let cx = gw / 2, cy = gh / 2, swsum = 0, sxsum = 0, sysum = 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const v = cell[y * gw + x];
        sxsum += v * x; sysum += v * y; swsum += v;
      }
    }
    if (swsum > 0) { cx = sxsum / swsum; cy = sysum / swsum; }
    // 人像：主体重心略上移（眼睛在上三分之一）
    if (type === "portrait") cy = cy * 0.78;

    const totalSal = region(0, 0, gw, gh);

    // 候选画幅
    const candidates = [];
    const docLike = (type === "document" || type === "museum");
    // 每类的最小保留比例（线性 frac）：文档几乎不裁，展品轻度，其余按强度
    const minFrac = type === "document" ? 0.97 : type === "museum" ? 0.9 : (1 - (0.06 + strength * 0.14));

    const addAspect = (label, targetAspect, fracs) => {
      for (const frac of fracs) {
        if (frac < minFrac) continue;
        // 窗口尺寸（格子）
        let cw = gw * frac;
        let ch = cw / targetAspect;
        if (ch > gh * 1.001) { ch = gh * frac; cw = ch * targetAspect; }
        if (cw > gw || ch > gh) continue;
        const iw = Math.round(cw), ih = Math.round(ch);
        if (iw < 8 || ih < 8) continue;
        candidates.push({ label, iw, ih, frac });
      }
    };

    addAspect("原始比例精修", aspect, [1, 0.96, 0.9]);
    if (type === "portrait") addAspect("竖幅 4:5 主体强化", 0.8, [0.92, 0.85, 0.76]);
    else if (type === "landscape") addAspect("宽幅 16:9 全景感", 16 / 9, [0.95, 0.88, 0.8]);
    else if (type === "architecture" || type === "product") addAspect("方形/紧裁", 1, [0.9, 0.8]);
    else addAspect("主体紧裁", aspect, [0.92, 0.85, 0.78]);

    let best = null, bestScore = -Infinity;
    const thirds = (v, size) => {
      const t = (v / size);
      const d1 = Math.abs(t - 1 / 3), d2 = Math.abs(t - 2 / 3);
      return 1 - Math.min(d1, d2) * 3;
    };

    for (const cand of candidates) {
      const iw = cand.iw, ih = cand.ih;
      const x0 = Math.round(cx - iw / 2), y0 = Math.round(cy - ih / 2);
      const xMin = Math.max(0, Math.round(cx - iw * 0.9)), xMax = Math.min(gw - iw, Math.round(cx - iw * 0.1));
      const yMin = Math.max(0, Math.round(cy - ih * 0.9)), yMax = Math.min(gh - ih, Math.round(cy - ih * 0.1));
      if (xMax < xMin || yMax < yMin) continue;

      for (let y = yMin; y <= yMax; y++) {
        for (let x = xMin; x <= xMax; x++) {
          const inside = region(x, y, x + iw, y + ih);
          const insideMean = inside / (iw * ih);
          // 边框一圈的显著性（切到主体会受罚）
          const border = region(x, y, x + iw, y + 1) + region(x, y + ih - 1, x + iw, y + ih) +
                         region(x, y + 1, x + 1, y + ih - 1) + region(x + iw - 1, y + 1, x + iw, y + ih - 1);
          const borderMean = border / Math.max(1, 2 * (iw + ih) - 4);
          const tScore = (thirds(cx - x, iw) + thirds(cy - y, ih)) / 2;
          let score = insideMean * (1 + 0.45 * tScore) - 1.1 * borderMean;
          // 温和裁切优先
          score -= (1 - cand.frac) * 0.25;
          // 主体必须被包含
          const cxIn = cx >= x && cx <= x + iw, cyIn = cy >= y && cy <= y + ih;
          if (!cxIn || !cyIn) score -= 0.5;
          if (score > bestScore) { bestScore = score; best = { x, y, iw, ih, label: cand.label }; }
        }
      }
    }

    if (!best) {
      return { x: 0, y: 0, width: w, height: h, aspectLabel: "原始比例", reason: "未找到更有力的构图，保留原始画幅。", cropped: false };
    }

    // 缩放到原分辨率
    const rx = w / gw, ry = h / gh;
    const rect = {
      x: Math.max(0, Math.round(best.x * rx)),
      y: Math.max(0, Math.round(best.y * ry)),
      width: Math.min(w, Math.round(best.iw * rx)),
      height: Math.min(h, Math.round(best.ih * ry))
    };
    const trimmed = 1 - (rect.width * rect.height) / (w * h);
    const cropped = trimmed > 0.015;

    let reason;
    if (!cropped) {
      reason = "原构图已是候选中最强画面（主体位置与三分线契合），保留原始画幅。";
    } else {
      const dir = trimmed > 0.12 ? "大幅" : trimmed > 0.05 ? "中等" : "轻度";
      reason = `采用「${best.label}」构图：${dir}收紧画面（裁切约 ${Math.round(trimmed * 100)}%），` +
        (type === "portrait" ? "主体置于上三分线，强化情绪与眼神。" :
         type === "landscape" ? "强化地平线与尺度感，突出景深层次。" :
         type === "museum" ? "展品更居中突出，背景干扰更少，保持纪实完整。" :
         "主体更突出，边缘干扰更少，视觉层级更清晰。");
    }
    rect.aspectLabel = best.label;
    rect.reason = reason;
    rect.cropped = cropped;
    rect.trimRatio = trimmed;
    return rect;
  }

  return { classify, smartCrop, computeStats, TYPE_ZH, TYPE_EN, DIRECTION_ZH };
})();

if (typeof module !== "undefined" && module.exports) module.exports = { Classifier };
