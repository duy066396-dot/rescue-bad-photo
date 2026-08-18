/* Node 单元测试：引擎纯函数 / 分类器 / 构图 / 提示词 / markdown */
"use strict";

const { Engine } = require("../js/engine.js");
global.Engine = Engine;
const { Classifier } = require("../js/classify.js");
const { PromptBuilder } = require("../js/prompts.js");
const { renderMarkdown } = require("../js/markdown.js");

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name); }
}

/* ---- 合成图像：64x48，暗部 + 高光 + 肤色块 + 蓝色顶部 ---- */
function synthImage() {
  const w = 64, h = 48;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 70, g = 70, b = 70;
      if (y < 12) { r = 90; g = 130; b = 200; }          // 天空
      if (y > 30 && x > 20 && x < 44) { r = 210; g = 160; b = 140; } // 肤色块
      if (x > 50) { r = 230; g = 225; b = 215; }          // 高光
      if (y > 20 && y < 24 && x > 10 && x < 30) { r = 20; g = 20; b = 20; } // 暗部横条
      const p = (y * w + x) * 4;
      d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
    }
  }
  return { data: d, width: w, height: h };
}

function valid(d) {
  for (let i = 0; i < d.length; i++) {
    if (!Number.isFinite(d[i]) || d[i] < 0 || d[i] > 255) return false;
  }
  return true;
}

console.log("\n== Engine 基础 ==");
{
  const img = synthImage();
  ok(valid(img.data), "合成图像数据有效");
  const an = Engine.analyze(img.data, img.width, img.height);
  ok(an.p1 <= an.p99, "百分位单调 (p1<=p99)");
  ok(an.meanLuma > 50 && an.meanLuma < 200, "meanLuma 合理");
}

console.log("\n== Engine 操作（边界与行为）==");
{
  const img = synthImage();
  Engine.autoWhiteBalance(img.data, img.width, img.height, 1);
  ok(valid(img.data), "autoWhiteBalance 输出有效");

  const img2 = synthImage();
  Engine.toneMap(img2.data, img2.width, img2.height, { black: 12, white: 246, gamma: 0.9 });
  ok(valid(img2.data), "toneMap 输出有效");

  const img3 = synthImage();
  Engine.sCurve(img3.data, img3.width, img3.height, 0.5);
  ok(valid(img3.data), "sCurve 输出有效");

  const img4 = synthImage();
  Engine.saturation(img4.data, img4.width, img4.height, 1.3);
  ok(valid(img4.data), "saturation 输出有效");

  const img5 = synthImage();
  Engine.localContrast(img5.data, img5.width, img5.height, 4, 0.3);
  ok(valid(img5.data), "localContrast 输出有效");

  const img6 = synthImage();
  Engine.dodgeBurn(img6.data, img6.width, img6.height, 0.2, 0);
  ok(valid(img6.data), "dodgeBurn 输出有效");

  const img7 = synthImage();
  Engine.splitTone(img7.data, img7.width, img7.height, {});
  ok(valid(img7.data), "splitTone 输出有效");

  const img8 = synthImage();
  Engine.vignette(img8.data, img8.width, img8.height, 0.3);
  ok(valid(img8.data), "vignette 输出有效");

  const img9 = synthImage();
  Engine.sharpen(img9.data, img9.width, img9.height, 1, 0.5);
  ok(valid(img9.data), "sharpen 输出有效");

  const img10 = synthImage();
  Engine.denoise(img10.data, img10.width, img10.height, { chromaRadius: 2, lumaRadius: 1, edgeKeep: 0.25 });
  ok(valid(img10.data), "denoise 输出有效");

  const img11 = synthImage();
  Engine.restoreOld(img11.data, img11.width, img11.height, {});
  ok(valid(img11.data), "restoreOld 输出有效");

  const img12 = synthImage();
  Engine.portraitBokeh(img12.data, img12.width, img12.height, { cx: 32, cy: 20, rx: 16, ry: 12, strength: 0.5 });
  ok(valid(img12.data), "portraitBokeh 输出有效");

  // 行为：暗图 toneMap 后平均亮度应上升
  const dark = synthImage();
  for (let i = 0; i < dark.data.length; i += 4) { dark.data[i] *= 0.4; dark.data[i + 1] *= 0.4; dark.data[i + 2] *= 0.4; }
  const before = Engine.analyze(dark.data, dark.width, dark.height).meanLuma;
  Engine.toneMap(dark.data, dark.width, dark.height, { black: 8, white: 250, gamma: 0.85 });
  const after = Engine.analyze(dark.data, dark.width, dark.height).meanLuma;
  ok(after > before, `toneMap 提亮暗图 (${before.toFixed(0)} -> ${after.toFixed(0)})`);

  // 行为：sCurve 增强对比（暗/亮区域，非单像素离群）
  const flat = synthImage();
  for (let i = 0; i < flat.data.length; i += 4) {
    const v = 128; flat.data[i] = v; flat.data[i + 1] = v; flat.data[i + 2] = v;
  }
  for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) {
    const p = (y * 64 + x) * 4; flat.data[p] = 40; flat.data[p + 1] = 40; flat.data[p + 2] = 40;
  }
  for (let y = 32; y < 44; y++) for (let x = 48; x < 60; x++) {
    const p = (y * 64 + x) * 4; flat.data[p] = 220; flat.data[p + 1] = 220; flat.data[p + 2] = 220;
  }
  const cb = Engine.analyze(flat.data, flat.width, flat.height).contrast;
  Engine.sCurve(flat.data, flat.width, flat.height, 0.8);
  const ca = Engine.analyze(flat.data, flat.width, flat.height).contrast;
  ok(ca > cb, `sCurve 增强对比 (${cb.toFixed(0)} -> ${ca.toFixed(0)})`);
}

console.log("\n== Engine.downsample / detectRotation ==");
{
  const big = synthImage();
  const sm = Engine.downsample(big.data, 64, 48, 24);
  ok(sm.width === 24 && sm.height === 18, `downsample 尺寸正确 (${sm.width}x${sm.height})`);
  ok(valid(sm.data), "downsample 数据有效");

  // 合成带 2° 倾斜亮线的图像（抗锯齿边缘，避免取整产生水平段）
  const w = 160, h = 120;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i++) d[i] = 40;
  const rad = 2 * Math.PI / 180;
  for (let x = 0; x < w; x++) {
    const yf = h / 2 + (x - w / 2) * Math.tan(rad);
    for (let dy = -1; dy <= 1; dy++) {
      const y = Math.round(yf) + dy;
      if (y < 0 || y >= h) continue;
      const cov = Math.max(0, 1 - Math.abs(y - yf));
      if (cov <= 0) continue;
      const p = (y * w + x) * 4;
      const v = Math.round(40 + (230 - 40) * cov);
      d[p] = v; d[p + 1] = v; d[p + 2] = v;
    }
  }
  const rot = Engine.detectRotation(d, w, h);
  ok(Math.abs(Math.abs(rot.angle) - 2) < 1.2, `detectRotation 检出倾斜 ${rot.angle.toFixed(2)}°（期望≈2°）`);
}

console.log("\n== Classifier ==");
{
  // 人像
  const img = synthImage();
  const c1 = Classifier.classify(img.data, img.width, img.height);
  ok(["portrait", "mixed"].includes(c1.type), `合成图（肤色块）分类: ${c1.typeZh}`);
  ok(c1.confidence >= 50, "置信度有效");

  // 风景：蓝色顶部
  const w2 = 96, h2 = 64;
  const d2 = new Uint8ClampedArray(w2 * h2 * 4);
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const p = (y * w2 + x) * 4;
      if (y < h2 * 0.45) { d2[p] = 70; d2[p + 1] = 140; d2[p + 2] = 230; }
      else if (y < h2 * 0.75) { d2[p] = 120; d2[p + 1] = 110; d2[p + 2] = 90; }
      else { d2[p] = 60; d2[p + 1] = 80; d2[p + 2] = 50; }
      d2[p + 3] = 255;
    }
  }
  const c2 = Classifier.classify(d2, w2, h2);
  ok(c2.type === "landscape", `风景分类: ${c2.typeZh}`);
  ok(c2.directionZh.length > 0, "审美方向已选择");

  // 老照片：低饱和
  const w3 = 80, h3 = 60;
  const d3 = new Uint8ClampedArray(w3 * h3 * 4);
  for (let i = 0; i < d3.length; i += 4) { const v = 100 + ((i / 4) % 60); d3[i] = v; d3[i + 1] = v; d3[i + 2] = v; d3[i + 3] = 255; }
  const c3 = Classifier.classify(d3, w3, h3);
  ok(c3.type === "oldphoto", `老照片分类: ${c3.typeZh}`);
}

console.log("\n== Classifier.smartCrop ==");
{
  const img = synthImage();
  const rect = Classifier.smartCrop(img.data, img.width, img.height, { type: "portrait", strength: 0.8 });
  ok(rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0, "裁切矩形有效");
  ok(rect.x + rect.width <= img.width && rect.y + rect.height <= img.height, "裁切矩形在界内");
  ok(rect.reason.length > 4, "有构图理由");
  const rect2 = Classifier.smartCrop(img.data, img.width, img.height, { type: "document", strength: 0.8 });
  const areaKeep = (rect2.width * rect2.height) / (img.width * img.height);
  ok(areaKeep > 0.93, `文档类保留完整画面 (保留 ${(areaKeep * 100).toFixed(0)}%)`);
}

console.log("\n== PromptBuilder ==");
{
  const c = { type: "landscape", direction: "grand_landscape" };
  const p = PromptBuilder.buildPair(c);
  ok(p.aiNatural.includes("Enhance the uploaded photo as a landscape"), "aiNatural 使用仓库模板");
  ok(p.aiBeauty.includes("high-impact photographic beauty version"), "aiBeauty 使用高冲击基线");
  ok(p.aiBeauty.includes("no fake HDR"), "beauty 包含负面约束");
  const p2 = PromptBuilder.buildPair({ type: "portrait", direction: "romantic_portrait" });
  ok(p2.aiNatural.includes("exact identity") && p2.aiNatural.includes("no face reshaping"), "人像提示词包含硬锚点与负约束");
  const p3 = PromptBuilder.buildPair({ type: "museum", direction: "documentary" });
  ok(p3.aiBeauty.includes("artifact") && p3.aiBeauty.includes("no rewritten text"), "展品提示词包含文物保真约束");
}

console.log("\n== markdown 渲染 ==");
{
  const md = [
    "# Title",
    "",
    "Paragraph with **bold** and `code`.",
    "",
    "## H2",
    "",
    "- item one",
    "- item two",
    "",
    "1. first",
    "2. second",
    "",
    "```",
    "code block",
    "```",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    "> quote"
  ].join("\n");
  const html = renderMarkdown(md);
  ok(html.includes("<h1>Title</h1>"), "h1 渲染");
  ok(html.includes("<strong>bold</strong>"), "bold 渲染");
  ok(html.includes("<code class=\"inline\">code</code>"), "inline code 渲染");
  ok(html.includes("<ul><li>item one</li>"), "无序列表渲染");
  ok(html.includes("<ol><li>first</li>"), "有序列表渲染");
  ok(html.includes("<pre class=\"code\">code block</pre>"), "代码块渲染");
  ok(html.includes("<table><thead>"), "表格渲染");
  ok(html.includes("<blockquote>"), "引用渲染");
}

console.log("\n----------------------------------------");
console.log(`通过 ${pass} / ${pass + fail}`);
if (fail > 0) process.exit(1);
