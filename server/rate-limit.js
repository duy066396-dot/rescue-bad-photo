/* 严格限流（公开免费接口防刷）
   - 每 IP：滑动窗口（小时 / 天）
   - 全站：每日总上限 + 并发上限
   内存实现，进程重启后重置；如需持久化可换 Redis（接口不变）。 */

class RateLimiter {
  constructor(opts) {
    this.opts = opts;
    this.ipHits = new Map();        // ip -> { hour: number[], day: number[] }
    this.globalDay = [];            // 全站今日时间戳
    this.inFlight = 0;
    this.dayKey = todayKey();
  }

  _prune(ts, windowMs) {
    const cutoff = Date.now() - windowMs;
    return ts.filter((t) => t > cutoff);
  }

  _rollDay() {
    const k = todayKey();
    if (k !== this.dayKey) {
      this.dayKey = k;
      this.globalDay = [];
      this.ipHits.clear();
    }
  }

  /* 检查并记录一次命中。返回 { allowed, code, message, retryAfter } */
  hit(ip) {
    this._rollDay();
    const now = Date.now();
    const o = this.opts;

    // 并发
    if (this.inFlight >= o.concurrency) {
      return { allowed: false, code: "busy", message: "当前使用人数较多，请稍后再试。", retryAfter: 10 };
    }

    let rec = this.ipHits.get(ip);
    if (!rec) { rec = { hour: [], day: [] }; this.ipHits.set(ip, rec); }
    rec.hour = this._prune(rec.hour, 3600 * 1000);
    rec.day = this._prune(rec.day, 24 * 3600 * 1000);
    this.globalDay = this._prune(this.globalDay, 24 * 3600 * 1000);

    if (rec.hour.length >= o.ratePerHour) {
      const retry = 3600 * 1000 - (now - rec.hour[0]);
      return { allowed: false, code: "rate_limited", message: `操作太频繁，请 ${Math.ceil(retry / 60000)} 分钟后再试。`, retryAfter: Math.ceil(retry / 1000) };
    }
    if (rec.day.length >= o.ratePerDay) {
      return { allowed: false, code: "rate_limited", message: `今日个人额度（${o.ratePerDay} 张）已用完，明天再来吧。`, retryAfter: 3600 * 24 };
    }
    if (this.globalDay.length >= o.dailyCap) {
      return { allowed: false, code: "rate_limited", message: "今日全站额度已用完，明天再来吧。", retryAfter: 3600 * 24 };
    }

    rec.hour.push(now);
    rec.day.push(now);
    this.globalDay.push(now);
    return { allowed: true, code: "ok" };
  }

  /* 配额查询（不计数） */
  quota(ip) {
    this._rollDay();
    let rec = this.ipHits.get(ip);
    if (!rec) { rec = { hour: [], day: [] }; this.ipHits.set(ip, rec); }
    rec.hour = this._prune(rec.hour, 3600 * 1000);
    rec.day = this._prune(rec.day, 24 * 3600 * 1000);
    this.globalDay = this._prune(this.globalDay, 24 * 3600 * 1000);
    return {
      perIpRemaining: Math.max(0, this.opts.ratePerDay - rec.day.length),
      globalUsed: this.globalDay.length,
      globalRemaining: Math.max(0, this.opts.dailyCap - this.globalDay.length)
    };
  }

  acquire() {
    if (this.inFlight >= this.opts.concurrency) return false;
    this.inFlight++;
    return true;
  }
  release() {
    if (this.inFlight > 0) this.inFlight--;
  }
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

module.exports = { RateLimiter, todayKey };
