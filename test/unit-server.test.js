/* 服务端单元测试：限流器 / 图片校验 / 提示词重建 */
"use strict";

const { RateLimiter } = require("../server/rate-limit.js");
const { validateImage, getImageSize, decodeDataUrl } = require("../server/validate.js");
const { buildPrompt } = require("../server/providers.js");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✗ " + n)); };

console.log("== RateLimiter ==");
{
  const rl = new RateLimiter({ ratePerHour: 3, ratePerDay: 5, dailyCap: 100, concurrency: 2 });
  ok(rl.hit("1.1.1.1").allowed, "第 1 次放行");
  ok(rl.hit("1.1.1.1").allowed, "第 2 次放行");
  ok(rl.hit("1.1.1.1").allowed, "第 3 次放行");
  const r4 = rl.hit("1.1.1.1");
  ok(!r4.allowed && r4.code === "rate_limited", "第 4 次被小时限流拦截");
  ok(rl.hit("2.2.2.2").allowed, "其他 IP 不受影响");
  const q = rl.quota("1.1.1.1");
  ok(q.perIpRemaining === 2, `该 IP 今日剩余 ${q.perIpRemaining}（5-3）`);

  // 每日上限
  const rl2 = new RateLimiter({ ratePerHour: 100, ratePerDay: 2, dailyCap: 100, concurrency: 2 });
  rl2.hit("9.9.9.9");
  rl2.hit("9.9.9.9");
  const b = rl2.hit("9.9.9.9");
  ok(!b.allowed && b.code === "rate_limited", "每日个人上限拦截");

  // 全站上限
  const rl3 = new RateLimiter({ ratePerHour: 100, ratePerDay: 100, dailyCap: 2, concurrency: 2 });
  rl3.hit("a"); rl3.hit("b");
  const c3 = rl3.hit("c");
  ok(!c3.allowed && c3.code === "rate_limited", "全站每日上限拦截");

  // 并发
  const rl4 = new RateLimiter({ ratePerHour: 100, ratePerDay: 100, dailyCap: 100, concurrency: 1 });
  rl4.acquire();
  const c4 = rl4.hit("d");
  ok(!c4.allowed && c4.code === "busy", "并发满时拒绝");
  rl4.release();
  ok(rl4.hit("d").allowed, "释放后放行");
}

console.log("== validate / decode ==");
{
  const opts = { maxImageBytes: 8 * 1024 * 1024, maxLongEdge: 1536 };
  // 真实 JPEG
  const fs = require("fs");
  const b64 = fs.readFileSync(__dirname + "/../assets/photos/2.jpg").toString("base64");
  const v = validateImage("data:image/jpeg;base64," + b64, opts);
  ok(v.ok === false && /尺寸过大/.test(v.reason), "4096px JPEG 被尺寸校验拦截");
  const sz = getImageSize(fs.readFileSync(__dirname + "/../assets/photos/2.jpg"));
  ok(sz && sz.width === 3072 && sz.height === 4096, `JPEG 头部尺寸解析 ${sz.width}x${sz.height}`);

  // 假 base64
  const bad = validateImage("data:image/jpeg;base64,AAAA", opts);
  ok(!bad.ok && /无效/.test(bad.reason), "伪造图片被拒");

  // 超长字符串
  const huge = "data:image/png;base64," + "A".repeat(9 * 1024 * 1024);
  ok(!validateImage(huge, opts).ok, "超过大小上限被拒");

  // 非 dataURL
  ok(!validateImage("https://evil.com/x.png", opts).ok, "非 dataURL 被拒");
  ok(decodeDataUrl(null, opts.maxImageBytes) === null, "null 输入安全");
}

console.log("== buildPrompt（服务端重建，防篡改）==");
{
  const p1 = buildPrompt("ai_beauty", "landscape", "grand_landscape");
  ok(p1.includes("high-impact photographic beauty version"), "beauty 高冲击模板");
  ok(p1.includes("landform") && p1.includes("no fake HDR"), "beauty 含风景硬锚点与负面约束");
  const p2 = buildPrompt("ai_natural", "portrait", "romantic_portrait");
  ok(p2.includes("Enhance the uploaded photo as a portrait"), "natural 模板");
  // 白名单：非法输入回落默认
  const p3 = buildPrompt("ai_natural", "not_a_type", "hack");
  ok(p3.includes("mixed scene"), "非法类型回落 mixed");
  ok(!p3.includes("hack"), "不注入非法输入");
}

console.log("\n----------------------------------------");
console.log(`通过 ${pass} / ${pass + fail}`);
if (fail > 0) process.exit(1);
