# 拯救废片 · 上线部署指南

网站 = 静态页面 + 服务端 AI 代理（一个 Node 服务，同源部署）。

> ✅ 已就绪：代码已提交（git 仓库），SSH 部署密钥已生成，`render.yaml` 已配置，唯一待办是你的账号侧操作。

## 一、开通 AI（阿里云百炼）

1. 注册/登录 [阿里云](https://www.aliyun.com)，搜索 **百炼（Model Studio）** 并开通。
2. 右上角头像 → **API-KEY** → 创建密钥（`sk-...`）。
3. 建议充值少量余额（通义万相按量计费，单张约几分钱；每日 300 张上限已内置，不会失控）。
4. 模型默认 `qwen-image-edit-plus`（图像编辑，性价比高）。如 429 提示额度，在百炼控制台「模型广场」开通该模型。

> 密钥只填在部署平台的「环境变量」里，网站代码中没有任何密钥，用户浏览器也拿不到。

## 二、推送到 GitHub（SSH 方式，免装 gh）

1. **添加部署公钥**：打开 https://github.com/settings/ssh/new ，Title 随意，粘贴本机 `~/.ssh/id_ed25519.pub` 的内容，Add SSH key。
2. **创建空仓库**：打开 https://github.com/new ，Repository name 填 `rescue-bad-photo`（Public，不要勾选 README/.gitignore 等初始化选项），Create repository。
3. 推送（本机执行，用户名换成你的）：

```bash
git remote add origin git@github.com:你的用户名/rescue-bad-photo.git
git branch -M main
git push -u origin main
```

> `repo/`、`.env`、`node_modules/`、`tools/` 已被 .gitignore 排除，不会上传，密钥不会进代码仓库。

## 三、Render 一键部署

1. 打开 [render.com](https://render.com) 注册登录（可用 GitHub 账号直接登录）。
2. New → **Blueprint** → 连接你的 GitHub → 选择 `rescue-bad-photo` 仓库。
3. Render 自动读取 `render.yaml`。在 Dashboard → 你的服务 → **Environment** 里添加：
   - `DASHSCOPE_API_KEY` = 你的百炼密钥
   - 其余限流变量用默认值即可
4. 部署完成后访问 `https://rescue-bad-photo.onrender.com`。
5. 验证：浏览器打开 `https://rescue-bad-photo.onrender.com/api/status`，看到 `"aiEnabled":true,"provider":"dashscope"` 即 AI 就绪。

> 免费实例闲置 15 分钟会休眠，首次访问需等 30-60 秒唤醒；长期公开使用建议升级到 Starter（约 $7/月，永不休眠）。

### 方式 B：Railway / 其他 Node 平台

- Railway：New Project → Deploy from GitHub repo → 自动识别 Node（Nixpacks）→ 在 Variables 里填 `DASHSCOPE_API_KEY` → Deploy。
- 任意 VPS：`docker build -t rescue . && docker run -p 8080:8080 --env DASHSCOPE_API_KEY=sk-... rescue`

### 国内访问优化（可选）

Render/Railway 国际节点在国内访问可能偏慢。若目标用户主要在国内，可把同一套代码部署到：
- **腾讯云 EdgeOne Pages**（Pages Functions 支持 Node 服务，国内节点、有免费额度）
- **阿里云函数计算 FC**（把 `server/index.js` 作为 HTTP 触发器函数）
- 或国内轻量服务器 + Docker

### 域名（可选）

Render/Railway 自带子域名。自定义域名在平台面板绑定即可；国内服务器域名需 ICP 备案。

## 三、验证上线

```bash
curl https://你的域名/api/status
# {"aiEnabled":true,"provider":"dashscope","model":"qwen-image-edit-plus",...}
```

`aiEnabled: true` 即 AI 已就绪。打开网站上传照片 → 四版本交付，其中 `ai_natural` / `ai_beauty` 由服务端生成。

## 四、推送到 GitHub

```bash
cd 废片拯救器
git init && git add -A && git commit -m "拯救废片网站 v2：服务端 AI 代理 + 移动端适配"
git branch -M main
git remote add origin https://github.com/你的用户名/你的仓库.git
git push -u origin main
```

> `repo/`（原始仓库克隆）和 `.env` 已被 .gitignore 排除，不会上传。

## 五、费用与风控

- **AI 成本**：每张 AI 图约 ¥0.05-0.2（视模型与分辨率），内置 `AI_DAILY_CAP=300` 全站上限，超限自动拒绝并提示。
- **限流**：每 IP 每小时 6 张、每天 15 张（`AI_RATE_PER_HOUR` / `AI_RATE_PER_DAY` 可调）。
- **隐私**：照片经你配置的百炼处理，本站不存储；服务端不写日志中的图片内容。
- 若流量暴涨，可在百炼控制台设置每日消费上限（更硬的一道保险）。
