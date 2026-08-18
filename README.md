# 拯救废片 · Rescue Bad Photo — 网站版

把 [github.com/justlovemaki/LumaRescue](https://github.com/justlovemaki/LumaRescue)（`rescue-bad-photo` 照片增强技能）**1:1 复刻**为一个可直接使用、可上线的网站：原仓库的全部文档、示例照片、四版本输出规则、AI 提示词模板全部按原文呈现；程序化修复在浏览器本地完成，AI 版本由**你自己的服务端代理**调用阿里云百炼生成式图像模型，**密钥只存在服务器环境变量中，绝不暴露给前端**。

## 页面

| 页面 | 说明 |
| --- | --- |
| `index.html` | 首页 = `README.md` 原文 1:1，含三个可拖拽前后对比滑块（原图 vs `ai_beauty`）。 |
| `rescue.html` | 拯救工作台：上传 → 自动分类 → 四版本交付（`program_natural` / `program_beauty` 浏览器本地；`ai_natural` / `ai_beauty` 服务端 AI）+ 交付说明与所用提示词。 |
| `docs.html` | 参考文档 = 仓库 Markdown 原文 1:1 + `agents/openai.yaml`。 |

移动端完美适配：响应式布局、触控目标 ≥44px、工作台主按钮吸底、PWA（可添加到主屏幕）、无横向溢出（已用 iPhone 视口 E2E 验证）。

## 架构

```text
浏览器（前端）                      你的服务器（Node / Express）
─────────────────────              ────────────────────────────
上传照片 → 自动分类（本地）            ┌ 托管静态页面（同源）
程序化四版本（Canvas 本地算）          ├ GET  /api/status   ← 状态/剩余额度
图片压缩到 1536px → POST /api/enhance ├ POST /api/enhance  ← 限流→校验→调百炼
                                       └ 环境变量 DASHSCOPE_API_KEY（前端不可见）
```

- **程序化**：白平衡、影调、S 曲线、局部对比、光影塑形（dodge/burn）、分区调色、锐化、降噪、大师级构图裁切 —— 全部在浏览器 Canvas 完成，不占服务器资源。
- **AI**：服务端按仓库模板重建提示词（类型/方向白名单，客户端无法篡改），调用百炼 `qwen-image-edit` 系列（异步任务），结果流式返回前端。
- **安全**：密钥在服务端 env；`/api/status` 不返回任何密钥字段；上传校验魔数 + 大小 + 尺寸；服务端不落盘、不记录图片内容。

## 限流（公开免费，严格防刷）

| 项 | 默认 | 环境变量 |
| --- | --- | --- |
| 每 IP 每小时 | 6 张 | `AI_RATE_PER_HOUR` |
| 每 IP 每天 | 15 张 | `AI_RATE_PER_DAY` |
| 全站每日上限 | 300 张 | `AI_DAILY_CAP` |
| 并发上限 | 2 | `AI_CONCURRENCY` |
| 上传大小 / 长边 | 8MB / 1536px | `AI_MAX_IMAGE_BYTES` / `AI_MAX_LONG_EDGE` |

## 本地运行

```bash
npm install
# 启用 AI：先创建 .env（参考 .env.example），填入 DASHSCOPE_API_KEY
# 无密钥预览完整流程：MOCK_AI=1 npm start（AI 版返回占位图）
npm start
# 打开 http://127.0.0.1:8080
```

## 上线部署

见 [`DEPLOY.md`](DEPLOY.md)：开通阿里云百炼 → 推送到 GitHub → Render/Railway 一键部署 → 填 `DASHSCOPE_API_KEY` 环境变量。国内用户可选腾讯云 EdgeOne Pages / 阿里云函数计算。

## 测试

```bash
npm test            # 单元测试：引擎/分类/构图/提示词/markdown（42）+ 服务端限流/校验/提示词（21）
npm run test:e2e    # CDP 无头浏览器：桌面 + 手机视口全流程（19，含 AI mock 与移动端溢出检查）
```

## 目录结构

```text
├── index.html / rescue.html / docs.html
├── css/style.css              # 摄影实验室暗色主题 + 移动端适配
├── js/                        # engine(像素引擎) / classify(分类+构图) / prompts(提示词) / rescue(工作台)
├── server/                    # index(服务) / providers(百炼适配) / rate-limit(限流) / validate(校验) / config
├── assets/photos/             # 仓库示例照片（原图 + ai_beauty）
├── assets/icons/              # PWA 图标（scripts/gen-icons.js 生成）
├── docs/                      # 仓库文档原文
├── manifest.webmanifest       # PWA
├── render.yaml / Dockerfile   # 部署
├── .env.example               # 环境变量模板（密钥只在这里/部署面板）
└── test/                      # 单元测试 + E2E
```
