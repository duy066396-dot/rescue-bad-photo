/* ============================================================
   拯救废片 · 工作台编排逻辑（爆款版 v2）
   ------------------------------------------------------------
   上传 → 自动分类 → 选风格 → 【一键出片】程序化秒出 →
   对比主舞台（废片 vs 大片，拖拽对比 + 四版本切换）→
   【AI 大片版】按需生成 → 下载 / 海报 / 爆款文案复制
   AI 密钥只存在服务端环境变量；前端仅调用同源 /api/enhance。
   ============================================================ */

(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const WORK_MAX = 2400;
  const AI_MAX_EDGE = 1536;

  /* 风格模板 → 方向 + 程序化参数 + 专属风格化 */
  const STYLE_PRESETS = {
    auto:   { label: "自动",   dir: null },
    film:   { label: "胶片感", dir: "warm_filmic",        sat: 0.96, sCurve: 0.34, vignette: 0.16, gamma: 0.95, grain: 10,  split: { hiHue: 0.09, loHue: 0.09, sat: 0.16, balance: 0.5 } },
    cinema: { label: "电影感", dir: "dramatic_cinematic", sat: 1.08, sCurve: 0.4,  vignette: 0.2,  cinema: 0.8,  split: { hiHue: 0.10, loHue: 0.58, sat: 0.18, balance: 0.42 } },
    fresh:  { label: "清新",   dir: "clean_natural",      sat: 1.05, sCurve: 0.2,  vignette: 0.05, fresh: 0.8,  split: { hiHue: 0.06, loHue: 0.55, sat: 0.08, balance: 0.35 } },
    retro:  { label: "复古",   dir: "warm_filmic",        sat: 0.9,  sCurve: 0.3,  vignette: 0.24, gamma: 0.93, retro: 0.7, grain: 14, split: { hiHue: 0.10, loHue: 0.08, sat: 0.2, balance: 0.5 } },
    epic:   { label: "大片感", dir: "grand_landscape",    sat: 1.18, sCurve: 0.44, vignette: 0.18, lc: 1.25,    split: { hiHue: 0.09, loHue: 0.58, sat: 0.2, balance: 0.42 } },
    warm:   { label: "暖阳",   dir: "warm_filmic",        sat: 1.2,  sCurve: 0.3,  vignette: 0.1,  gamma: 0.98, split: { hiHue: 0.08, loHue: 0.14, sat: 0.18, balance: 0.5 } }
  };

  let state = {
    file: null,
    baseName: "rescue",
    srcCanvas: null,
    classification: null,
    results: {},
    cropInfo: null,
    processing: false,
    style: "auto",
    direction: null,
    current: "program_beauty",   // 对比舞台当前版本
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
        provider: j.provider, model: j.model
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
      el.innerHTML = `<span class="dot ok"></span>AI 已启用（今日剩余 <b>${rem}</b> 张 · ${esc(state.ai.provider)})`;
    } else {
      el.innerHTML = `<span class="dot off"></span>AI 未启用（仅程序化版本 + 提示词）`;
    }
  }

  /* ---------------- 风格模板 ---------------- */

  function bindStylePicker() {
    const picker = $("stylePicker");
    if (!picker) return;
    picker.addEventListener("click", (e) => {
      const chip = e.target.closest(".style-chip");
      if (!chip) return;
      picker.querySelectorAll(".style-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.style = chip.dataset.style;
    });
  }

  function effectivePreset() {
    return STYLE_PRESETS[state.style] || STYLE_PRESETS.auto;
  }

  function effectiveDirection() {
    const preset = effectivePreset();
    if (preset.dir && state.classification) return preset.dir;
    return state.classification ? state.classification.direction : "clean_natural";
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
    state.current = "program_beauty";
    $("btnRun").disabled = true;
    $("btnAiUpgrade").style.display = "none";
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
      toast("照片就绪，选个风格，一键出片 ✨");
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
    denoise: "降噪与色彩校正", wb: "自动白平衡", tone: "影调映射", curve: "S 曲线",
    sat: "饱和度", contrast: "局部对比", light: "光影塑形", tone2: "分区调色",
    vignette: "暗角收尾", sharpen: "锐化质感", restore: "老照片修复", bokeh: "背景分离",
    style: "风格化处理", crop: "构图裁切", export: "导出成片"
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
    const imgData = getImageData(state.srcCanvas);
    const d = imgData.data, w = imgData.width, h = imgData.height;
    const t = c.type;
    const beauty = variant === "beauty";
    const R = bigRadius(w, h);
    const st = effectivePreset();

    const step = (key, fn) => { onProgress(STAGE_LABELS[key], 0.1); fn(); };

    step("denoise", () => Engine.denoise(d, w, h, beauty ? { chromaRadius: 2, lumaRadius: 1, edgeKeep: 0.26 } : { chromaRadius: 1, lumaRadius: 0 }));
    step("wb", () => Engine.autoWhiteBalance(d, w, h, beauty ? 1 : 0.8));

    if (t === "oldphoto") {
      step("restore", () => Engine.restoreOld(d, w, h, { contrast: beauty ? 1.3 : 1.22, tint: beauty ? 0.14 : 0.1 }));
      if (beauty) {
        step("curve", () => Engine.sCurve(d, w, h, st.sCurve || 0.18));
        step("vignette", () => Engine.vignette(d, w, h, st.vignette != null ? st.vignette : 0.12));
      }
    } else {
      const tone = beauty ? { black: 14, white: 246, gamma: st.gamma != null ? st.gamma : 0.93 } : { black: 10, white: 250, gamma: st.gamma != null ? st.gamma : 0.97 };
      step("tone", () => Engine.toneMap(d, w, h, tone));

      const typeCurve = beauty ? (t === "landscape" ? 0.42 : t === "document" ? 0.1 : 0.34) : (t === "document" ? 0.08 : 0.2);
      step("curve", () => Engine.sCurve(d, w, h, st.sCurve != null ? st.sCurve : typeCurve));

      const typeSat = beauty
        ? (t === "product" ? 1.22 : t === "landscape" ? 1.16 : t === "portrait" ? 1.1 : t === "document" ? 1.0 : 1.12)
        : (t === "product" ? 1.1 : t === "document" ? 1.0 : 1.05);
      step("sat", () => Engine.saturation(d, w, h, typeSat * (st.sat != null ? st.sat : 1)));

      step("contrast", () => Engine.localContrast(d, w, h, R, (beauty ? 0.32 : 0.2) * (st.lc != null ? st.lc : 1)));

      if (beauty) {
        const doSplit = (fb) => step("tone2", () => Engine.splitTone(d, w, h, st.split || fb));
        if (t === "landscape") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.15, -24));
          doSplit({ hiHue: 0.09, loHue: 0.58, sat: 0.2, balance: 0.42 });
        } else if (t === "portrait") {
          const skin = skinCentroid(d, w, h);
          step("light", () => Engine.dodgeBurn(d, w, h, 0.17, 0));
          doSplit({ hiHue: 0.07, loHue: 0.62, sat: 0.13, balance: 0.5 });
          step("bokeh", () => Engine.portraitBokeh(d, w, h, { cx: skin.cx, cy: skin.cy, rx: w * 0.34, ry: h * 0.36, strength: 0.5 }));
        } else if (t === "architecture") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.12, 0));
          doSplit({ hiHue: 0.11, loHue: 0.62, sat: 0.1, balance: 0.35 });
        } else if (t === "museum") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.1, 0));
        } else if (t === "product") {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.13, 12));
          doSplit({ hiHue: 0.09, loHue: 0.6, sat: 0.12, balance: 0.45 });
        } else {
          step("light", () => Engine.dodgeBurn(d, w, h, 0.14, 0));
          doSplit({ hiHue: 0.09, loHue: 0.6, sat: 0.14, balance: 0.4 });
        }
        // 风格专属处理（差异肉眼可见）
        if (st.grain) step("style", () => Engine.grain(d, w, h, st.grain, 20260818));
        if (st.retro) step("style", () => Engine.fadeRetro(d, w, h, st.retro));
        if (st.fresh) step("style", () => Engine.airyHighKey(d, w, h, st.fresh));
        if (st.cinema) step("style", () => Engine.cinemaGrade(d, w, h, st.cinema));
        step("vignette", () => Engine.vignette(d, w, h, st.vignette != null ? st.vignette : (t === "landscape" ? 0.17 : 0.12)));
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

  /* ---------------- 一键出片（快速） ---------------- */

  $("btnRun").addEventListener("click", async () => {
    if (state.processing || !state.srcCanvas) return;
    state.processing = true;
    $("btnRun").disabled = true;
    $("btnAiUpgrade").style.display = "none";
    $("resultsPane").style.display = "none";
    $("emptyPane").style.display = "none";
    $("progressWrap").style.display = "block";
    setProgress(0, "一键出片中…");

    try {
      state.direction = effectiveDirection();
      const natural = runVariant("natural", (label, frac) => setProgress(frac * 0.5, label));
      await yieldFrame();
      const beauty = runVariant("beauty", (label, frac) => setProgress(0.5 + frac * 0.5, label));
      await yieldFrame();

      const out = {};
      out.program_natural = await exportCanvas(natural.canvas, "program_natural");
      await yieldFrame();
      out.program_beauty = await exportCanvas(beauty.canvas, "program_beauty");
      state.cropInfo = beauty.cropInfo;
      out._prompts = PromptBuilder.buildPair({ type: state.classification.type, direction: state.direction });

      // AI 版本占位（待升级）
      out.ai_natural = { prompt: out._prompts.aiNatural, waiting: true };
      out.ai_beauty = { prompt: out._prompts.aiBeauty, waiting: true };

      state.results = out;
      renderResults(out);
      setProgress(1, "完成");
      toast("🎉 出片完成！试试 AI 大片版？");
    } catch (err) {
      console.error(err);
      toast("处理失败：" + err.message);
    } finally {
      state.processing = false;
      $("btnRun").disabled = false;
    }
  });

  /* ---------------- AI 大片版（按需升级） ---------------- */

  $("btnAiUpgrade").addEventListener("click", async () => {
    if (state.processing) return;
    if (!state.ai.enabled) { toast("AI 服务未启用"); return; }
    state.processing = true;
    $("btnAiUpgrade").disabled = true;
    $("btnAiUpgrade").textContent = "⏳ AI 大片版生成中（约 10-40 秒）…";
    try {
      const prompts = state.results._prompts;
      setProgress(0.3, "ai_natural · 生成式修复中…");
      try {
        const blob = await aiEnhance("ai_natural");
        state.results.ai_natural = { blob, url: URL.createObjectURL(blob), name: `${state.baseName}_ai_natural.png`, ok: true };
      } catch (err) {
        state.results.ai_natural = { error: err.message, prompt: prompts.aiNatural };
        console.error(err);
      }
      await yieldFrame();
      await loadAiStatus();
      setProgress(0.65, "ai_beauty · 生成式美化中…");
      try {
        const blob = await aiEnhance("ai_beauty");
        state.results.ai_beauty = { blob, url: URL.createObjectURL(blob), name: `${state.baseName}_ai_beauty.png`, ok: true };
      } catch (err) {
        state.results.ai_beauty = { error: err.message, prompt: prompts.aiBeauty };
        console.error(err);
      }
      renderResults(state.results);
      setProgress(1, "完成");
      toast("🎉 AI 大片版已生成！");
    } finally {
      state.processing = false;
      $("btnAiUpgrade").disabled = false;
      $("btnAiUpgrade").textContent = "🚀 AI 大片版（再生成一次）";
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
        direction: state.direction || state.classification.direction
      })
    });
    if (!res.ok) {
      let msg = "AI 服务暂时不可用（" + res.status + "）";
      try { const j = await res.json(); if (j.error && j.error.message) msg = j.error.message; } catch (e) { /* ignore */ }
      throw new Error(msg);
    }
    return res.blob();
  }

  /* ---------------- 渲染：对比主舞台 + 版本选择 ---------------- */

  const DESC = {
    program_natural: { zh: "自然修复", meta: "忠实 · 干净 · 克制" },
    program_beauty: { zh: "摄影级美化", meta: "光影 · 色彩 · 构图 · 成片感" },
    ai_natural: { zh: "AI 翻新", meta: "生成式修复 · 克制可信" },
    ai_beauty: { zh: "AI 大片感", meta: "生成式美化 · 最具冲击力" }
  };

  function renderResults(out) {
    // 对比主舞台
    const stage = $("stage");
    if (stage) {
      stage.style.display = "block";
      const beforeUrl = URL.createObjectURL(state.file);
      const cur = currentItem(out);
      stage.querySelector(".st-before").src = beforeUrl;
      stage.querySelector(".st-after").src = cur && cur.url ? cur.url : "";
      initCompareSlider(stage.querySelector(".ba-wrap"));
      renderStageTabs(out);
      renderStageActions(out);
    }

    // 版本缩略卡
    const grid = $("resultsGrid");
    grid.innerHTML = "";
    for (const label of ["program_natural", "program_beauty", "ai_natural", "ai_beauty"]) {
      const item = out[label];
      const d = DESC[label];
      const card = document.createElement("div");
      card.className = "result-card" + (state.current === label ? " active" : "");
      card.dataset.label = label;

      let head = `<div class="rc-head"><span class="rc-label">${label}</span><span class="rc-desc">${d.zh}</span></div>`;
      let body = "";

      if (item.error) {
        body = `<div class="rc-body"><p class="small" style="color:var(--bad)">AI 失败：${esc(item.error)}</p>
                <button class="btn btn-ghost btn-sm copy-btn" data-copy="${label}">复制提示词</button></div>`;
      } else if (item.waiting) {
        body = `<div class="rc-body"><p class="small muted">AI 大片版待生成</p>
                <div class="rc-actions"><button class="btn btn-ghost btn-sm copy-btn" data-copy="${label}">复制提示词</button></div></div>`;
      } else {
        body = `<div class="rc-img"><img src="${item.url}" alt="${label}" loading="lazy"></div>
                <div class="rc-body">
                  <p class="small muted" style="margin:0 0 8px">${d.meta}${item.w ? " · " + item.w + "×" + item.h : ""}</p>
                  <div class="rc-actions">
                    <button class="btn btn-ghost btn-sm" data-download="${label}">💾 下载</button>
                    <button class="btn btn-ghost btn-sm copy-btn" data-copy="${label}">复制提示词</button>
                  </div>
                </div>`;
      }
      card.innerHTML = head + body;
      card.addEventListener("click", () => selectVersion(label));
      grid.appendChild(card);
    }

    grid.querySelectorAll("[data-download]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const item = out[btn.dataset.download];
        const a = document.createElement("a");
        a.href = item.url;
        a.download = item.name;
        a.click();
      });
    });
    grid.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        copyText(out._prompts[btn.dataset.copy], "提示词");
      });
    });

    // AI 升级按钮
    const aiBar = $("btnAiUpgrade");
    if (aiBar) {
      const hasRealAi = !!(out.ai_natural.ok || out.ai_beauty.ok);
      aiBar.style.display = state.ai.enabled ? "flex" : "none";
      aiBar.textContent = hasRealAi ? "🚀 AI 大片版（再生成一次）" : "🚀 一键升级 AI 大片版";
    }

    // 海报按钮
    const posterBar = $("posterBar");
    const hasImage = !!currentItem(out);
    if (posterBar) posterBar.style.display = hasImage ? "flex" : "none";
    renderStageActions();

    renderNote(out);
    $("resMeta").textContent = `· ${state.classification.typeZh} · ${effectivePreset().label}风格`;
    $("resultsPane").style.display = "block";
    $("progressWrap").style.display = "none";
    if (state.current !== "program_beauty" || !stage) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function currentItem(out) {
    const labels = ["ai_beauty", "ai_natural", "program_beauty", "program_natural"];
    const sel = labels.find((l) => out[l] && out[l].url);
    return sel ? out[sel] : null;
  }

  function selectVersion(label) {
    state.current = label;
    const item = state.results[label];
    const stage = $("stage");
    if (stage && item && item.url) {
      stage.querySelector(".st-after").src = item.url;
    }
    document.querySelectorAll(".result-card").forEach((c) => c.classList.toggle("active", c.dataset.label === label));
    document.querySelectorAll(".stage-tab").forEach((t) => t.classList.toggle("active", t.dataset.label === label));
    renderStageActions(state.results);
  }

  function renderStageTabs(out) {
    const wrap = document.querySelector(".stage-tabs");
    if (!wrap) return;
    wrap.innerHTML = "";
    for (const label of ["program_natural", "program_beauty", "ai_natural", "ai_beauty"]) {
      const item = out[label];
      const d = DESC[label];
      const tab = document.createElement("button");
      tab.className = "stage-tab" + (state.current === label ? " active" : "");
      tab.dataset.label = label;
      tab.innerHTML = `<span class="st-thumb">${item && item.url ? `<img src="${item.url}" alt="">` : (item && item.waiting ? "⏳" : item && item.error ? "⚠️" : "—")}</span>
                       <span class="st-name">${d.zh}</span>`;
      tab.addEventListener("click", () => selectVersion(label));
      wrap.appendChild(tab);
    }
  }

  function renderStageActions() {
    const wrap = document.querySelector(".stage-actions");
    if (!wrap) return;
    const item = state.results[state.current];
    const hasImg = !!(item && item.url);
    const dl = wrap.querySelector("[data-act='download']");
    if (dl) dl.style.display = hasImg ? "" : "none";
    const poster = wrap.querySelector("[data-act='poster']");
    if (poster) poster.style.display = hasImg ? "" : "none";
    const xhs = wrap.querySelector("[data-act='xhs']");
    if (xhs) xhs.style.display = hasImg ? "" : "none";
    const pyq = wrap.querySelector("[data-act='pyq']");
    if (pyq) pyq.style.display = hasImg ? "" : "none";
  }

  /* ---------------- 分享文案 ---------------- */

  function shareCopy(kind) {
    const st = effectivePreset();
    const type = state.classification ? state.classification.typeZh : "";
    if (kind === "xhs") {
      return `拯救了一张废片 ✨\n随手一拍也能变大片！\n\n📸 ${type}废片 → ${st.label}风格 · AI 一键出片\n🎨 四个版本：自然修复 / 摄影级美化 / AI 翻新 / AI 大片感\n\n评论区聊聊你的废片故事～\n#废片拯救 #手机摄影 #AI修图 #朋友圈大片 #拯救废片`;
    }
    return `📸 废片拯救计划\n随手一拍也能变大片，AI 一键出片真的强\n左滑看拯救前后 →\n\n#废片拯救 #AI修图 #朋友圈大片`;
  }

  function bindStageActions() {
    const wrap = document.querySelector(".stage-actions");
    if (!wrap) return;
    wrap.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "download") {
        const item = state.results[state.current];
        if (!item || !item.url) return;
        const a = document.createElement("a");
        a.href = item.url;
        a.download = item.name;
        a.click();
      } else if (act === "poster") {
        makePoster().then((blob) => {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = `${state.baseName}_poster.png`;
          a.click();
          toast("海报已保存，去发朋友圈吧！📲");
        }).catch((err) => { console.error(err); toast("海报生成失败：" + err.message); });
      } else if (act === "xhs" || act === "pyq") {
        copyText(shareCopy(act), act === "xhs" ? "小红书文案" : "朋友圈文案");
      }
    });
  }

  /* ---------------- 分享海报 ---------------- */

  function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawCover(ctx, img, x, y, w, h, r) {
    ctx.save();
    drawRoundRect(ctx, x, y, w, h, r);
    ctx.clip();
    const ir = img.naturalWidth / img.naturalHeight;
    const br = w / h;
    let dw = w, dh = h, dx = x, dy = y;
    if (ir > br) { dw = h * ir; dx = x - (dw - w) / 2; }
    else { dh = w / ir; dy = y - (dh - h) / 2; }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  function drawQR(ctx, url, x, y, size) {
    if (typeof qrcode !== "function") return;
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    const cell = size / (n + 8);
    const off = 4 * cell;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 8, y - 8, size + 16, size + 16);
    ctx.fillStyle = "#2b2118";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(x + off + c * cell, y + off + r * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }

  async function makePoster() {
    const st = effectivePreset();
    const after = state.results[state.current] && state.results[state.current].url ? state.results[state.current]
      : (state.results.ai_beauty && state.results.ai_beauty.url ? state.results.ai_beauty : state.results.program_beauty);
    if (!after || !state.file) { toast("先完成一次拯救再生成海报"); return; }

    const W = 1080, H = 1350;
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#FFF8EF";
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#2B2118";
    ctx.font = "900 46px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("✨ 拯救废片", 60, 96);
    ctx.fillStyle = "#B3A48C";
    ctx.font = "700 28px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("废片拯救计划 · 随手一拍 → 朋友圈爆款", 60, 148);

    const before = await loadImage(URL.createObjectURL(state.file));
    const afterImg = await loadImage(after.url);
    const iw = 460, ih = 600, ix = 60, iy = 190, gap = 40;
    ctx.save();
    ctx.shadowColor = "rgba(180,120,60,0.25)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    drawCover(ctx, before, ix, iy, iw, ih, 26);
    drawCover(ctx, afterImg, ix + iw + gap, iy, iw, ih, 26);
    ctx.restore();

    const tag = (text, x, y, bg) => {
      ctx.font = "800 24px 'PingFang SC',sans-serif";
      const tw = ctx.measureText(text).width + 40;
      ctx.fillStyle = bg;
      drawRoundRect(ctx, x, y, tw, 54, 27);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(text, x + 20, y + 37);
    };
    tag("废片", ix + 16, iy + 16, "rgba(43,33,24,0.75)");
    tag("爆款", ix + iw + gap + 16, iy + 16, "#FF4236");

    ctx.font = "800 26px 'PingFang SC',sans-serif";
    const sl = "风格 · " + st.label;
    const sw = ctx.measureText(sl).width + 56;
    ctx.fillStyle = "#FFE9D8";
    drawRoundRect(ctx, (W - sw) / 2, 850, sw, 60, 30);
    ctx.fill();
    ctx.fillStyle = "#FF4236";
    ctx.fillText(sl, (W - ctx.measureText(sl).width) / 2, 891);

    ctx.fillStyle = "#2B2118";
    ctx.font = "900 58px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("废片变大片", (W - ctx.measureText("废片变大片").width) / 2, 980);
    ctx.fillStyle = "#7D6F5C";
    ctx.font = "700 30px 'PingFang SC',sans-serif";
    ctx.fillText("你的废片，也可以这样被拯救", (W - ctx.measureText("你的废片，也可以这样被拯救").width) / 2, 1032);

    const qrSize = 200;
    drawQR(ctx, location.origin, 60, 1090, qrSize);
    ctx.fillStyle = "#2B2118";
    ctx.font = "900 32px 'PingFang SC',sans-serif";
    ctx.fillText("扫码，拯救你的废片", 300, 1160);
    ctx.fillStyle = "#7D6F5C";
    ctx.font = "600 24px 'PingFang SC',sans-serif";
    const host = location.origin.replace(/^https?:\/\//, "");
    ctx.fillText(host.length > 34 ? host.slice(0, 34) + "…" : host, 300, 1206);
    ctx.fillText("免费 · AI 一键出片", 300, 1246);

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("海报导出失败")), "image/png");
    });
  }

  /* ---------------- 交付说明 ---------------- */

  function renderNote(out) {
    const c = state.classification;
    const prompts = out._prompts;
    const st = effectivePreset();
    let html = "";

    html += `<div class="np-row"><b>检测照片类型：</b>${esc(c.typeZh)}（置信度 ${c.confidence}%）</div>`;
    c.reasons.forEach((r) => { html += `<div class="np-row muted small">· ${esc(r)}</div>`; });
    if (c.rotation) html += `<div class="np-row muted small">· 检测到水平倾斜 ${c.rotation.toFixed(2)}°，已自动矫正</div>`;
    html += `<div class="np-row"><b>出片风格：</b>${esc(st.label)}</div>`;
    html += `<div class="np-row"><b>构图决策（program_beauty）：</b>${esc(state.cropInfo.reason)}</div>`;
    html += `<div class="np-row"><b>处理分辨率：</b>${state.srcCanvas.width}×${state.srcCanvas.height}px（AI 源图 ${AI_MAX_EDGE}px 长边）</div>`;

    if (c.type === "oldphoto") {
      html += `<div class="np-row small muted">· 老照片：AI 版颜色为推测性还原，不声称历史准确性。</div>`;
    }
    if (!state.ai.enabled) {
      html += `<div class="np-row"><b>AI 说明：</b><span class="small">AI 未启用，已按《SKILL.md · Output Standard》交付两个程序化版本及两组 AI 提示词。</span></div>`;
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

  bindStylePicker();
  bindStageActions();
  loadAiStatus();
})();
