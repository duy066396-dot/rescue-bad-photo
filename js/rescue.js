/* ============================================================
   拯救废片 · 工作台编排逻辑
   ------------------------------------------------------------
   上传 → 自动分类 → 旋转矫正 → 程序化流水线（natural/beauty）
   → 大师级构图裁切 → 导出 PNG → AI 版本（服务端代理）→ 交付说明
   AI 密钥只存在于服务端环境变量；前端仅调用同源 /api/enhance。
   ============================================================ */

(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const WORK_MAX = 2400;   // 程序化处理分辨率上限（长边）
  const AI_MAX_EDGE = 1536; // 发送给 AI 服务的图片长边上限

  /* ---------------- 状态 ---------------- */

  let state = {
    file: null,
    baseName: "rescue",
    srcCanvas: null,
    classification: null,
    results: {},
    cropInfo: null,
    processing: false,
    ai: { enabled: false, remainingToday: -1 }
  };

  /* ---------------- 服务端状态 ---------------- */

  async function loadAiStatus() {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      if (!res.ok) throw new Error("status " + res.status);
      const j = await res.json();
      state.ai = {
        enabled: !!j.aiEnabled,
        remainingToday: typeof j.remainingToday === "number" ? j.remainingToday : -1,
        provider: j.provider,
        model: j.model
      };
    } catch (e) {
      state.ai = { enabled: false, remainingToday: -1 };
    }
    renderAiStatus();
  }

  function renderAiStatus() {
    const el = $("aiStatus");
    if (!el) return;
    if (state.ai.enabled) {
      const rem = state.ai.remainingToday >= 0 ? state.ai.remainingToday : "?";
      el.innerHTML = `<span class="dot ok"></span>AI 服务已启用（今日剩余 <b>${rem}</b> 张 · ${esc(state.ai.provider)})`;
    } else {
      el.innerHTML = `<span class="dot off"></span>AI 服务未启用（仅程序化版本 + 提示词）`;
    }
  }

  /* ---------------- 上传 ---------------- */

  const dz = $("dropzone");
  const fileInput = $("fileInput");

  dz.addEventListener("click", () => fileInput.click());
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("drag");
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files.length) handleFile(fileInput.files[0]);
  });

  async function handleFile(file) {
    if (!file.type.startsWith("image/")) { toast("请选择图片文件"); return; }
    state.file = file;
    state.baseName = (file.name.replace(/\.[^.]+$/, "") || "rescue").replace(/[^\w\u4e00-\u9fa5-]+/g, "_");
    state.results = {};
    $("btnRun").disabled = true;
    $("resultsPane").style.display = "none";
    $("emptyPane").style.display = "block";
    $("progressWrap").style.display = "none";

    const url = URL.createObjectURL(file);
    $("dzPreview").innerHTML = `<img src="${url}" alt="预览">`;
    $("dzPreview").style.display = "block";

    try {
      const img = await loadImage(url);
      state.srcCanvas = makeWorkCanvas(img);
      state.classification = Classifier.classify(
        state.srcCanvas.getContext("2d").getImageData(0, 0, state.srcCanvas.width, state.srcCanvas.height)
      );

      const imgData = state.srcCanvas.getContext("2d").getImageData(0, 0, state.srcCanvas.width, state.srcCanvas.height);
      const rot = Engine.detectRotation(imgData.data, imgData.width, imgData.height);
      if (Math.abs(rot.angle) >= 0.35) {
        state.srcCanvas = rotateCanvas(state.srcCanvas, rot.angle);
        state.classification.rotation = rot.angle;
      }

      showClassification();
      $("btnRun").disabled = false;
      toast("照片已就绪，自动分类完成");
    } catch (err) {
      console.error(err);
      toast("图片读取失败：" + err.message);
    }
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("无法解码该图片"));
      img.src = url;
    });
  }

  function makeWorkCanvas(img) {
    const scale = Math.min(1, WORK_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(2, Math.round(img.naturalWidth * scale));
    const h = Math.max(2, Math.round(img.naturalHeight * scale));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  }

  function rotateCanvas(canvas, angleDeg) {
    const rad = angleDeg * Math.PI / 180;
    const w = canvas.width, h = canvas.height;
    const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    const nw = Math.max(2, Math.round(w * cos + h * sin));
    const nh = Math.max(2, Math.round(w * sin + h * cos));
    const nc = document.createElement("canvas");
    nc.width = nw; nc.height = nh;
    const ctx = nc.getContext("2d");
    ctx.translate(nw / 2, nh / 2);
    ctx.rotate(rad);
    ctx.drawImage(canvas, -w / 2, -h / 2);
    return nc;
  }

  function cropCanvas(canvas, rect) {
    const nc = document.createElement("canvas");
    nc.width = Math.max(2, rect.width);
    nc.height = Math.max(2, rect.height);
    nc.getContext("2d").drawImage(canvas, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
    return nc;
  }

  function showClassification() {
    const c = state.classification;
    $("chipType").textContent = c.typeZh;
    $("chipConf").textContent = `（置信度 ${c.confidence}%）`;
    $("chipDir").textContent = c.directionZh;
    $("classifyChip").style.display = "flex";
  }

  /* ---------------- 程序化流水线 ---------------- */

  const STAGE_LABELS = {
    denoise: "降噪与色彩校正",
    wb: "自动白平衡",
    tone: "影调映射",
    curve: "S 曲线对比",
    sat: "饱和度与色彩",
    contrast: "局部对比",
    light: "光影塑形",
    tone2: "分区调色",
    vignette: "暗角与收尾",
    sharpen: "锐化与质感",
    restore: "老照片修复",
    bokeh: "背景分离",
    crop: "大师级构图裁切",
    export: "导出成片"
  };

  function getImageData(canvas) {
    return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  }

  function toCanvas(imgData) {
    const c = document.createElement("canvas");
    c.width = imgData.width; c.height = imgData.height;
    c.getContext("2d").putImageData(imgData, 0, 0);
    return c;
  }

  function bigRadius(w, h) {
    return Math.max(2, Math.round(Math.max(w, h) * 0.008));
  }

  function runVariant(variant, onProgress) {
    const c = state.classification;
    const src = state.srcCanvas;
    const imgData = getImageData(src);
    const d = imgData.data, w = imgData.width, h = imgData.height;
    const t = c.type;
    const beauty = variant === "beauty";
    const R = bigRadius(w, h);

    const step = (key, fn) => { onProgress(STAGE_LABELS[key], 0.12); fn(); };

    step("denoise", () => Engine.denoise(d, w, h, beauty ? { chromaRadius: 2, lumaRadius: 1, edgeKeep: 0.26 } : { chromaRadius: 1, lumaRadius: 0 }));
    step("wb", () => Engine.autoWhiteBalance(d, w, h, beauty ? 1 : 0.8));

    if (t === "oldphoto") {
      step("restore", () => Engine.restoreOld(d, w, h, { contrast: beauty ? 1.3 : 1.22, tint: beauty ? 0.14 : 0.1 }));
      if (beauty) {
        step("curve", () => Engine.sCurve(d, w, h, 0.18));
        step("vignette", () => Engine.vignette(d, w, h, 0.12));
      }
    } else {
      const tone = beauty ? { black: 14, white: 246, gamma: 0.93 } : { black: 10, white: 250, gamma: 0.97 };
      step("tone", () => Engine.toneMap(d, w, h, tone));

      const curve = beauty ? (t === "landscape" ? 0.42 : t === "document" ? 0.1 : 0.34) : (t === "document" ? 0.08 : 0.2);
      step("curve", () => Engine.sCurve(d, w, h, curve));

      const sat = beauty
        ? (t === "product" ? 1.22 : t === "landscape" ? 1.16 : t === "portrait" ? 1.1 : t === "document" ? 1.0 : 1.12)
        : (t === "product" ? 1.1 : t === "document" ? 1.0 : 1.05);
      step("sat", () => Engine.saturation(d, w, h, sat));

      const lc = beauty ? 0.32 : 0.2;
      step("contrast", () => Engine.localContrast(d, w, h, R, lc));

      if (beauty) {
        if (t === "landscape") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.15, -24));
          step("tone2", () => Engine.splitTone(d, w, h, { hiHue: 0.09, loHue: 0.58, sat: 0.2, balance: 0.42 }));
          step("vignette", () => Engine.vignette(d, w, h, 0.17));
        } else if (t === "portrait") {
          const skin = skinCentroid(d, w, h);
          step("light", () => Engine.dodgeBurn(d, w, h, 0.17, 0));
          step("tone2", () => Engine.splitTone(d, w, h, { hiHue: 0.07, loHue: 0.62, sat: 0.13, balance: 0.5 }));
          step("bokeh", () => Engine.portraitBokeh(d, w, h, {
            cx: skin.cx, cy: skin.cy,
            rx: w * 0.34, ry: h * 0.36,
            strength: 0.5
          }));
          step("vignette", () => Engine.vignette(d, w, h, 0.11));
        } else if (t === "architecture") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.12, 0));
          step("tone2", () => Engine.splitTone(d, w, h, { hiHue: 0.11, loHue: 0.62, sat: 0.1, balance: 0.35 }));
          step("vignette", () => Engine.vignette(d, w, h, 0.11));
        } else if (t === "museum") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.1, 0));
          step("vignette", () => Engine.vignette(d, w, h, 0.09));
        } else if (t === "product") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.13, 12));
          step("tone2", () => Engine.splitTone(d, w, h, { hiHue: 0.09, loHue: 0.6, sat: 0.12, balance: 0.45 }));
          step("vignette", () => Engine.vignette(d, w, h, 0.12));
        } else {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.14, 0));
          step("tone2", () => Engine.splitTone(d, w, h, { hiHue: 0.09, loHue: 0.6, sat: 0.14, balance: 0.4 }));
          step("vignette", () => Engine.vignette(d, w, h, 0.13));
        }
      }
    }

    step("sharpen", () => Engine.sharpen(d, w, h, beauty ? 1.2 : 1, beauty ? 0.45 : 0.3));

    onProgress(STAGE_LABELS.crop, 0.9);
    const cropRect = Classifier.smartCrop(d, w, h, { type: t, strength: beauty ? 0.8 : 0.35 });
    let canvas = toCanvas(imgData);
    if (cropRect.cropped) {
      canvas = cropCanvas(canvas, { x: cropRect.x, y: cropRect.y, width: cropRect.width, height: cropRect.height });
    }
    onProgress(STAGE_LABELS.export, 1);
    return { canvas, cropInfo: cropRect };
  }

  function skinCentroid(d, w, h) {
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < h; y += 3) {
      for (let x = 0; x < w; x += 3) {
        const p = (y * w + x) * 4;
        const r = d[p], g = d[p + 1], b = d[p + 2];
        if (r > 95 && g > 40 && b > 20 && r > g && r > b && (r - g) > 15) {
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          if (cr >= 133 && cr <= 180 && cb >= 77 && cb <= 130) { sx += x; sy += y; n++; }
        }
      }
    }
    if (n === 0) return { cx: w / 2, cy: h / 3 };
    return { cx: sx / n, cy: sy / n };
  }

  /* ---------------- 运行 ---------------- */

  $("btnRun").addEventListener("click", async () => {
    if (state.processing || !state.srcCanvas) return;
    state.processing = true;
    $("btnRun").disabled = true;
    $("resultsPane").style.display = "none";
    $("emptyPane").style.display = "none";
    $("progressWrap").style.display = "block";
    setProgress(0, "开始…");

    try {
      const natural = runVariant("natural", (label, frac) => setProgress(frac * 0.4, "program_natural · " + label));
      await yieldFrame();
      const beauty = runVariant("beauty", (label, frac) => setProgress(0.4 + frac * 0.35, "program_beauty · " + label));
      await yieldFrame();

      const out = {};
      out.program_natural = await exportCanvas(natural.canvas, "program_natural");
      await yieldFrame();
      out.program_beauty = await exportCanvas(beauty.canvas, "program_beauty");
      await yieldFrame();

      state.cropInfo = beauty.cropInfo;
      const prompts = PromptBuilder.buildPair(state.classification);
      out._prompts = prompts;

      // AI 版本（服务端代理）
      if (state.ai.enabled) {
        setProgress(0.78, "ai_natural · 生成式编辑中（约 30-60 秒）…");
        try {
          const blob = await aiEnhance("ai_natural");
          out.ai_natural = { blob, url: URL.createObjectURL(blob), name: `${state.baseName}_ai_natural.png`, ok: true };
        } catch (err) {
          out.ai_natural = { error: err.message, prompt: prompts.aiNatural };
          console.error(err);
        }
        await yieldFrame();
        await refreshStatus();
        setProgress(0.89, "ai_beauty · 生成式美化中（约 30-60 秒）…");
        try {
          const blob = await aiEnhance("ai_beauty");
          out.ai_beauty = { blob, url: URL.createObjectURL(blob), name: `${state.baseName}_ai_beauty.png`, ok: true };
        } catch (err) {
          out.ai_beauty = { error: err.message, prompt: prompts.aiBeauty };
          console.error(err);
        }
      } else {
        out.ai_natural = { prompt: prompts.aiNatural, skipped: true };
        out.ai_beauty = { prompt: prompts.aiBeauty, skipped: true };
      }

      state.results = out;
      renderResults(out);
      setProgress(1, "完成");
      toast("拯救完成：四个版本已交付");
    } catch (err) {
      console.error(err);
      toast("处理失败：" + err.message);
      setProgress(0, "失败");
    } finally {
      state.processing = false;
      $("btnRun").disabled = false;
    }
  });

  function setProgress(frac, label) {
    $("progressFill").style.width = Math.round(frac * 100) + "%";
    $("progressLabel").textContent = label + (frac < 1 ? " · " + Math.round(frac * 100) + "%" : "");
  }

  const yieldFrame = () => new Promise((r) => setTimeout(r, 16));

  function exportCanvas(canvas, label) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) return reject(new Error("导出失败"));
        resolve({ blob, url: URL.createObjectURL(blob), name: `${state.baseName}_${label}.png`, w: canvas.width, h: canvas.height });
      }, "image/png");
    });
  }

  /* ---------------- AI 服务（同源代理） ---------------- */

  async function refreshStatus() {
    await loadAiStatus();
  }

  /* 生成发送给 AI 的源图：旋转矫正后的原图，缩小到长边 ≤ AI_MAX_EDGE，JPEG */
  function aiSourceDataUrl() {
    return new Promise((resolve, reject) => {
      const src = state.srcCanvas;
      const scale = Math.min(1, AI_MAX_EDGE / Math.max(src.width, src.height));
      const w = Math.max(2, Math.round(src.width * scale));
      const h = Math.max(2, Math.round(src.height * scale));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(src, 0, 0, w, h);
      c.toBlob((blob) => {
        if (!blob) return reject(new Error("图片编码失败"));
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(new Error("图片编码失败"));
        fr.readAsDataURL(blob);
      }, "image/jpeg", 0.92);
    });
  }

  async function aiEnhance(variant) {
    const dataUrl = await aiSourceDataUrl();
    const res = await fetch("/api/enhance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image: dataUrl,
        variant,
        type: state.classification.type,
        direction: state.classification.direction
      })
    });
    if (!res.ok) {
      let msg = "AI 服务暂时不可用（" + res.status + "）";
      try { const j = await res.json(); if (j.error && j.error.message) msg = j.error.message; } catch (e) { /* ignore */ }
      throw new Error(msg);
    }
    return res.blob();
  }

  /* ---------------- 结果渲染 ---------------- */

  const DESC = {
    program_natural: { zh: "程序化自然版", meta: "忠实 · 干净 · 克制" },
    program_beauty: { zh: "程序化美化版", meta: "光影 · 色彩 · 构图 · 成片感" },
    ai_natural: { zh: "AI 自然版", meta: "生成式修复 · 克制可信" },
    ai_beauty: { zh: "AI 美化版", meta: "生成式美化 · 最具冲击力" }
  };

  function renderResults(out) {
    const grid = $("resultsGrid");
    grid.innerHTML = "";
    const order = ["program_natural", "program_beauty", "ai_natural", "ai_beauty"];

    for (const label of order) {
      const item = out[label];
      const d = DESC[label];
      const card = document.createElement("div");
      card.className = "result-card";

      let head = `<div class="rc-head"><span class="rc-label">${label}</span><span class="rc-desc">${d.zh}</span></div>`;
      let body = "";

      if (item.error) {
        body = `<div class="rc-body"><p class="small" style="color:var(--bad)">AI 生成失败：${esc(item.error)}</p>
                <button class="btn btn-ghost btn-sm copy-btn" data-copy="${label}">复制提示词</button></div>`;
      } else if (item.skipped) {
        body = `<div class="rc-body"><p class="small muted">AI 服务未启用。按技能输出标准，此处交付所用 AI 提示词（可复制到任意生成式图像工具使用）。</p>
                <button class="btn btn-ghost btn-sm copy-btn" data-copy="${label}">复制提示词</button></div>`;
      } else {
        const wh = item.w ? ` · ${item.w}×${item.h}` : "";
        body = `<div class="rc-img"><img src="${item.url}" alt="${label}"></div>
                <div class="rc-body">
                  <p class="small muted" style="margin:0 0 10px">${d.meta}${wh}</p>
                  <div class="rc-actions">
                    <button class="btn btn-ghost btn-sm" data-download="${label}">下载 PNG</button>
                    <button class="btn btn-ghost btn-sm copy-btn" data-copy="${label}">复制提示词</button>
                  </div>
                </div>`;
      }
      card.innerHTML = head + body;
      grid.appendChild(card);
    }

    grid.querySelectorAll("[data-download]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = out[btn.dataset.download];
        const a = document.createElement("a");
        a.href = item.url;
        a.download = item.name;
        a.click();
      });
    });
    grid.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => copyText(out._prompts[btn.dataset.copy], "提示词"));
    });

    renderNote(out);
    $("resMeta").textContent = `· ${state.classification.typeZh} · ${state.srcCanvas.width}×${state.srcCanvas.height}px`;
    $("resultsPane").style.display = "block";
    $("progressWrap").style.display = "none";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderNote(out) {
    const c = state.classification;
    const prompts = out._prompts;
    let html = "";

    html += `<div class="np-row"><b>检测照片类型：</b>${esc(c.typeZh)}（置信度 ${c.confidence}%）</div>`;
    c.reasons.forEach((r) => { html += `<div class="np-row muted small">· ${esc(r)}</div>`; });
    if (c.rotation) html += `<div class="np-row muted small">· 检测到水平倾斜 ${c.rotation.toFixed(2)}°，已自动矫正</div>`;
    html += `<div class="np-row"><b>审美方向：</b>${esc(c.directionZh)}</div>`;
    html += `<div class="np-row"><b>构图决策（program_beauty）：</b>${esc(state.cropInfo.reason)}</div>`;
    html += `<div class="np-row"><b>处理分辨率：</b>${state.srcCanvas.width}×${state.srcCanvas.height}px（程序化处理上限 ${WORK_MAX}px 长边；AI 源图 ${AI_MAX_EDGE}px 长边）</div>`;

    html += `<div class="np-row"><b>版本差异：</b></div>
      <ul class="tight small">
        <li><code class="inline">program_natural</code>：自动白平衡、影调拉伸、S 曲线、轻度饱和、局部对比、锐化、${state.cropInfo.cropped ? "构图精修" : "保留原构图"}。</li>
        <li><code class="inline">program_beauty</code>：在自然版基础上追加光影塑形（dodge/burn）、分区调色（高光暖/阴影冷）、${c.type === "portrait" ? "背景柔化分离、暗角" : "暗角"}，并执行更强构图裁切。</li>
        <li><code class="inline">ai_natural</code> / <code class="inline">ai_beauty</code>：生成式版本（服务端 ${esc(state.ai.provider || "AI")} 处理），提示词见下。</li>
      </ul>`;

    if (c.type === "oldphoto") {
      html += `<div class="np-row small muted">· 老照片：AI 版颜色为推测性还原，不声称历史准确性。</div>`;
    }

    if (!state.ai.enabled) {
      html += `<div class="np-row"><b>AI 说明：</b><span class="small">AI 服务未启用，已按《SKILL.md · Output Standard》交付两个程序化版本及两组 AI 提示词；站点管理员在服务端配置 DASHSCOPE_API_KEY 后即可生成 AI 版本。</span></div>`;
    }

    html += `<div class="np-row" style="margin-top:18px"><b>AI natural prompt used:</b></div>
      <div class="prompt-box" id="promptNatural">${esc(prompts.aiNatural)}</div>
      <div style="margin:-6px 0 6px"><button class="btn btn-ghost btn-sm copy-btn" onclick="copyText(document.getElementById('promptNatural').textContent, 'AI natural prompt')">复制</button></div>`;
    html += `<div class="np-row"><b>AI beauty prompt used:</b></div>
      <div class="prompt-box" id="promptBeauty">${esc(prompts.aiBeauty)}</div>
      <div style="margin:-6px 0 0"><button class="btn btn-ghost btn-sm copy-btn" onclick="copyText(document.getElementById('promptBeauty').textContent, 'AI beauty prompt')">复制</button></div>`;

    $("noteBody").innerHTML = html;
  }

  /* ---------------- 工具 ---------------- */

  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => e.preventDefault());

  loadAiStatus();
})();
