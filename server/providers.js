/* AI 提供方适配层
   - dashscope：阿里云百炼 qwen-image-edit 系列（异步任务：提交 → 轮询 → 下载）
   - mock：本地假提供方（MOCK_AI=1，用于测试/无密钥演示，返回固定图片）
   密钥只在此文件中使用，绝不返回给前端。 */

const path = require("path");

// 复用前端提示词构建器（仓库模板逐字实现，服务端重建，防止客户端篡改）
const { PromptBuilder } = require(path.join(__dirname, "..", "js", "prompts.js"));

const ALLOWED_TYPES = ["portrait", "landscape", "architecture", "museum", "product", "document", "oldphoto", "mixed"];
const ALLOWED_DIRECTIONS = ["grand_landscape", "romantic_portrait", "geometric_arch", "documentary", "premium_commercial", "warm_filmic", "dramatic_cinematic", "clean_natural", "quiet_minimal"];

/* 64x64 琥珀色占位图（MOCK_AI 模式返回） */
const MOCK_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAACU0lEQVR4nOXYaVYUMRiF4VooyCwqsAoa+C+ICIjMIjPKDkRERhERmUdBBXYAfJx8qXQq0HKsqtCp4uacu4Dn/dFdiedFPGcfqun0vVoV/Z3Q+zOu9oz3e0zvZFTsKe94RO/XsNoTOhoydzgoVsk7eKe3P6D2mKI6/uucT1aTmECrJQm/91Zvt1+tIn6U88kaSitebKdPDhovtt0bMsJDw2/3lvOg8Vs9ctB4sc3uf0RAwcuV3Y6AhN/ouhEADa9mBLCJp7kGvVm5pOGNADbwNN8glwNPs/VEX/SSgF/vzBEgH3jeTL1z/HpnqRkgn3iaqeO5xGcDuMLTZzlX+J9v5DyXeN50nTN8IED4X3tbeBnADX6tgwO4xdN0hq4+ZZzgOYCt//k4eBUg3/i1jhIdIMwXnm28mAv8j9d+gLCft7bxl1MZJ3gOEOXb3jZeBsg/PhAg3MXGNv5yqtYJfrWdA4S/1dnGi7nAZwOEvdLaxl98rHWCX20vJi/qff4h4I0AYR8zbOFVABf4721+gKgvOWnHc4C4z1hpxvsB4r/hpRW/0uoHsPGAmUb8SmsReffxepuk//m78EaApD5d3yf+2ys/ACqeAyDjAwEw8cstHAAXzwGQ8cstj8wAaPivLwMBEPHZAKh4DoCM9wPg4pea/QCo+KXmQvKQ8UYARPziCz8AKp4DIOMDATDxC00cABfPAcSBxqsAaPiFpgIdABE/33grABb+RgA8vBFAHGh8MAACfu55jgDiQON1BGC8OtB4daDxOgIwPnjSio8Nv+skDR/VcQ13KxxKS9zA3AAAAABJRU5ErkJggg==", "base64");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* 服务端重建提示词（类型/方向白名单校验） */
function buildPrompt(variant, type, direction) {
  const t = ALLOWED_TYPES.includes(type) ? type : "mixed";
  const dir = ALLOWED_DIRECTIONS.includes(direction) ? direction : "clean_natural";
  const pair = PromptBuilder.buildPair({ type: t, direction: dir });
  return variant === "ai_beauty" ? pair.aiBeauty : pair.aiNatural;
}

/* ---------------- mock ---------------- */

async function enhanceMock() {
  await sleep(400);
  return MOCK_PNG;
}

/* ---------------- dashscope ---------------- */

/* 百炼图像编辑：input.messages 格式（qwen-image-edit 系列统一格式）
   优先异步（X-DashScope-Async: enable），账号不支持异步时自动回退同步。 */
async function enhanceDashscope({ imageDataUrl, prompt, cfg }) {
  const base = cfg.dashscope.baseUrl;
  const body = {
    model: cfg.dashscope.model,
    input: {
      messages: [
        { role: "user", content: [{ image: imageDataUrl }, { text: prompt }] }
      ]
    },
    parameters: { n: 1 }
  };

  // 1) 先尝试异步提交
  let res = await fetch(`${base}/api/v1/services/aigc/multimodal-generation/generation`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.dashscope.apiKey}`,
      "X-DashScope-Async": "enable"
    },
    body: JSON.stringify(body)
  });

  // 账号不支持异步 → 回退同步
  if (res.status === 403 || res.status === 429) {
    let errText = "";
    try { errText = JSON.stringify(await res.json()); } catch (e) { /* ignore */ }
    if (/asynchronous|异步/i.test(errText) || /X-DashScope-Async/i.test(errText)) {
      return syncEnhance(base, body, cfg);
    }
    throw new Error(await apiError(res, "提交任务失败"));
  }
  if (!res.ok) throw new Error(await apiError(res, "提交任务失败"));

  const submitted = await res.json();
  const taskId = submitted && submitted.output && submitted.output.task_id;
  if (!taskId) {
    // 异步请求但直接返回了结果（某些账号行为）
    const direct = extractImageUrl(submitted);
    if (direct) return downloadResult(direct);
    throw new Error("百炼未返回任务 ID：" + JSON.stringify(submitted).slice(0, 300));
  }

  // 2) 轮询任务
  const deadline = Date.now() + cfg.dashscope.taskTimeoutMs;
  for (;;) {
    await sleep(2000);
    if (Date.now() > deadline) throw new Error("AI 生成超时，请稍后重试。");
    const r = await fetch(`${base}/api/v1/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${cfg.dashscope.apiKey}` }
    });
    if (!r.ok) throw new Error(await apiError(r, "查询任务失败"));
    const j = await r.json();
    const st = j.output && j.output.task_status;
    if (st === "SUCCEEDED") {
      const url = extractImageUrl(j);
      if (!url) throw new Error("百炼成功但缺少结果图片");
      return downloadResult(url);
    }
    if (st === "FAILED" || st === "CANCELED" || st === "UNKNOWN") {
      const msg = (j.output && (j.output.message || j.output.code)) || st;
      throw new Error(`AI 生成失败：${msg}`);
    }
    // PENDING / RUNNING → 继续轮询
  }
}

/* 同步调用（不带 X-DashScope-Async；响应直接包含结果） */
async function syncEnhance(base, body, cfg) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.dashscope.taskTimeoutMs);
  try {
    const res = await fetch(`${base}/api/v1/services/aigc/multimodal-generation/generation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.dashscope.apiKey}`
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    if (!res.ok) {
      if (res.status === 403) {
        throw new Error("该 API Key 不支持异步调用，且同步调用也被拒绝。请检查百炼控制台的密钥类型（建议使用主账号 API-KEY）。");
      }
      throw new Error(await apiError(res, "同步调用失败"));
    }
    const j = await res.json();
    const url = extractImageUrl(j);
    if (!url) throw new Error("百炼同步调用未返回图片：" + JSON.stringify(j).slice(0, 300));
    return downloadResult(url);
  } catch (e) {
    if (e.name === "AbortError") throw new Error("AI 生成超时，请稍后重试。");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* 兼容异步(results[].url) 与同步(choices[].message.content[].image) 两种结构 */
function extractImageUrl(j) {
  const out = j && j.output;
  if (!out) return null;
  if (out.results && out.results[0] && out.results[0].url) return out.results[0].url;
  const choices = out.choices || [];
  for (const c of choices) {
    const content = c.message && c.message.content;
    if (Array.isArray(content)) {
      for (const item of content) {
        if (item && item.image) return item.image;
      }
    } else if (typeof content === "string" && /^https?:\/\//.test(content)) {
      return content;
    }
  }
  return null;
}

async function downloadResult(url) {
  const img = await fetch(url);
  if (!img.ok) throw new Error("下载结果图片失败（HTTP " + img.status + "）");
  const buf = Buffer.from(await img.arrayBuffer());
  if (buf.length === 0) throw new Error("结果图片为空");
  return buf;
}

async function apiError(res, prefix) {
  let detail = `HTTP ${res.status}`;
  try {
    const j = await res.json();
    if (j.message) detail = j.message;
    else if (j.error && j.error.message) detail = j.error.message;
    else if (j.code) detail = `${j.code}: ${JSON.stringify(j).slice(0, 200)}`;
  } catch (e) { /* ignore */ }
  return `${prefix}（${detail}）`;
}

/* 入口 */
async function enhanceImage({ imageDataUrl, variant, type, direction, cfg }) {
  const prompt = buildPrompt(variant, type, direction);
  if (cfg.ai.mock) return enhanceMock();
  if (!cfg.dashscope.apiKey) throw new Error("服务端未配置 DASHSCOPE_API_KEY。");
  return enhanceDashscope({ imageDataUrl, prompt, cfg });
}

module.exports = { enhanceImage, buildPrompt, MOCK_PNG };
