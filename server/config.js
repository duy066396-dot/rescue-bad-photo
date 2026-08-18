/* 服务端配置 — 全部来自环境变量，密钥永不进入前端代码 */

/* 极简 .env 加载（不引入 dotenv 依赖；.env 已被 .gitignore 排除） */
(function loadDotEnv() {
  try {
    const fs = require("fs");
    const path = require("path");
    const file = path.join(__dirname, "..", ".env");
    if (!fs.existsSync(file)) return;
    const lines = fs.readFileSync(file, "utf8").split("\n");
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq < 1) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (k && process.env[k] === undefined) process.env[k] = v;
    }
  } catch (e) { /* .env 缺失时静默 */ }
})();

module.exports = {
  port: parseInt(process.env.PORT || "8080", 10),

  dashscope: {
    apiKey: process.env.DASHSCOPE_API_KEY || "",
    baseUrl: (process.env.DASHSCOPE_BASE_URL || "https://dashscope.aliyuncs.com").replace(/\/+$/, ""),
    model: process.env.DASHSCOPE_MODEL || "qwen-image-edit-plus",
    taskTimeoutMs: parseInt(process.env.DASHSCOPE_TASK_TIMEOUT_MS || "200000", 10)
  },

  ai: {
    mock: process.env.MOCK_AI === "1",
    // 每 IP 限流
    ratePerHour: parseInt(process.env.AI_RATE_PER_HOUR || "6", 10),
    ratePerDay: parseInt(process.env.AI_RATE_PER_DAY || "15", 10),
    // 全站每日上限（防刷）
    dailyCap: parseInt(process.env.AI_DAILY_CAP || "300", 10),
    // 并发上限
    concurrency: parseInt(process.env.AI_CONCURRENCY || "2", 10),
    // 上传限制
    maxImageBytes: parseInt(process.env.AI_MAX_IMAGE_BYTES || String(8 * 1024 * 1024), 10),
    maxLongEdge: parseInt(process.env.AI_MAX_LONG_EDGE || "1536", 10)
  },

  trustProxy: process.env.TRUST_PROXY !== "0"
};
