/* 拯救废片 · 服务端
   - 托管静态网站（同一服务，同源，无 CORS 问题）
   - GET  /api/status   → AI 服务状态与今日剩余额度（无任何密钥信息）
   - POST /api/enhance  → 校验 + 限流 + 调用 AI 提供方，返回生成图片
   密钥只存在环境变量（DASHSCOPE_API_KEY），永不进入前端代码。 */

const path = require("path");
const express = require("express");
const cfg = require("./config");
const { RateLimiter } = require("./rate-limit");
const { enhanceImage } = require("./providers");
const { validateImage } = require("./validate");

const app = express();
app.disable("x-powered-by");
if (cfg.trustProxy) app.set("trust proxy", 1);

// base64 dataURL 的 JSON 体积约为原图 1.35 倍，留足余量
app.use(express.json({ limit: Math.round(cfg.ai.maxImageBytes * 1.6) }));

const limiter = new RateLimiter(cfg.ai);

function clientIp(req) {
  return req.ip || req.socket.remoteAddress || "unknown";
}

/* ---------- 状态（不暴露密钥） ---------- */
app.get("/api/status", (req, res) => {
  const q = limiter.quota(clientIp(req));
  const enabled = cfg.ai.mock || !!cfg.dashscope.apiKey;
  res.json({
    aiEnabled: enabled,
    provider: cfg.ai.mock ? "mock" : "dashscope",
    model: cfg.ai.mock ? "mock" : cfg.dashscope.model,
    imageMaxBytes: cfg.ai.maxImageBytes,
    maxLongEdge: cfg.ai.maxLongEdge,
    dailyCap: cfg.ai.dailyCap,
    perIpRemaining: q.perIpRemaining,
    usedToday: q.globalUsed,
    remainingToday: q.globalRemaining
  });
});

/* ---------- AI 增强 ---------- */
app.post("/api/enhance", async (req, res) => {
  const ip = clientIp(req);
  try {
    // 1) 限流（计数）
    const rl = limiter.hit(ip);
    if (!rl.allowed) {
      return res.status(429).json({ error: { code: rl.code, message: rl.message } });
    }

    // 2) 参数校验
    const { image, variant, type, direction } = req.body || {};
    if (!["ai_natural", "ai_beauty"].includes(variant)) {
      return res.status(400).json({ error: { code: "bad_request", message: "variant 参数不合法。" } });
    }
    const v = validateImage(image, cfg.ai);
    if (!v.ok) {
      return res.status(400).json({ error: { code: "bad_image", message: v.reason } });
    }

    // 3) 并发控制
    if (!limiter.acquire()) {
      return res.status(429).json({ error: { code: "busy", message: "当前使用人数较多，请稍后再试。" } });
    }

    try {
      const buf = await enhanceImage({
        imageDataUrl: image,
        variant,
        type: typeof type === "string" ? type : "mixed",
        direction: typeof direction === "string" ? direction : "clean_natural",
        cfg
      });
      res.set("Content-Type", "image/png");
      res.set("Cache-Control", "no-store");
      res.send(buf);
    } finally {
      limiter.release();
    }
  } catch (err) {
    console.error("[enhance]", new Date().toISOString(), ip, err.message);
    const friendly = /AI 生成失败|超时|失败：/.test(err.message)
      ? err.message
      : "AI 服务暂时不可用，请稍后再试。";
    res.status(502).json({ error: { code: "provider_error", message: friendly } });
  }
});

/* ---------- 静态站点 ---------- */
const siteRoot = path.join(__dirname, "..");
app.use(express.static(siteRoot, { index: "index.html", maxAge: "1h", etag: true }));
app.get("/", (req, res) => res.sendFile(path.join(siteRoot, "index.html")));

/* 404 → index（前端锚点路由友好） */
app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: { code: "not_found", message: "接口不存在。" } });
  }
  res.status(404).sendFile(path.join(siteRoot, "index.html"));
});

app.listen(cfg.port, () => {
  console.log(`[拯救废片] http://127.0.0.1:${cfg.port}`);
  console.log(`[拯救废片] AI: ${cfg.ai.mock ? "MOCK 模式（测试）" : cfg.dashscope.apiKey ? `dashscope (${cfg.dashscope.model})` : "未启用（仅程序化版本）"}`);
});
