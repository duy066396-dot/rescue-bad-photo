# 拯救废片 · Rescue Bad Photo — 网站版

把 [github.com/justlovemaki/LumaRescue](https://github.com/justlovemaki/LumaRescue)（`rescue-bad-photo` 照片增强技能）**1:1 复刻**为一个可直接使用的静态网站：原仓库的全部文档、示例照片、四版本输出规则、AI 提示词模板，全部按原文呈现；并在浏览器里实现了技能的程序化修复流水线。

## 页面

| 页面 | 说明 |
| --- | --- |
| `index.html` | 首页 = `README.md` 原文 1:1（适用场景 / 核心原则 / 默认输出 / 自动工作流 / 目录结构 / 效果对比 / 关键参考文件 / 使用方式 / 注意事项），含三个可拖拽的前后对比滑块（原图 vs `ai_beauty`，素材取自 `photos/`）。 |
| `rescue.html` | 拯救工作台：上传照片 → 自动分类 → 自动执行完整流程 → 默认交付四个标注版本，并输出交付说明与所用 AI 提示词。 |
| `docs.html` | 参考文档 = 仓库内全部 Markdown 原文 1:1（`SKILL.md`、`photo-rescue-guide.md`、`photographic-style-playbook.md`）+ `agents/openai.yaml`。 |

## 与仓库的 1:1 对应关系

- `assets/photos/` ← 仓库 `photos/`（六张示例原图与 ai_beauty 成片，逐字节复制）。
- `docs/` ← 仓库 `SKILL.md` / `README.md` / `references/*.md` / `agents/openai.yaml`（原文复制，未改动）。
- `js/docs-data.js` ← 由上述 Markdown 生成的嵌入数据（离线可打开，不依赖 fetch）。
- 首页的「默认输出」「核心原则」「注意事项」等小节逐条对应 README 原文；`agents/openai.yaml` 的 `display_name: "拯救废片"` 即网站名称。
- 工作台严格遵守 `SKILL.md` 的输出标准：只交付四个标注版本（`program_natural` / `program_beauty` / `ai_natural` / `ai_beauty`），不输出原图、中间图、对比图；交付说明必含 `AI natural prompt used:` 与 `AI beauty prompt used:`。

## 拯救工作台做了什么（对应技能规则）

1. **Autopilot Default**：上传即自动判断照片类型（人像 / 风景 / 建筑 / 博物馆展览 / 产品食物 / 文档 / 老照片 / 混合），不追问偏好。
2. **Light And Shadow First**：程序化流水线先做影调（自动白平衡 → 黑/白点拉伸 → S 曲线 → 饱和度 → 局部对比），再做光影塑形（dodge/burn）与分区调色（高光暖 / 阴影冷），最后锐化、降噪、暗角。
3. **Master Composition Rule**：显著性引导的构图评估，比较多种画幅（原始精修 / 4:5 人像 / 16:9 全景 / 主体紧裁），默认交付最强构图并说明裁切理由；文档/展品类自动保守。
4. **AI 提示词**：按 `photo-rescue-guide.md` 的 Prompt template 与 AI beauty prompt baseline 逐字生成，含检测类型、审美方向、硬锚点、软锚点、构图目标与负面约束。
5. **Output Standard**：未配置 AI 服务时，按技能规定交付两个程序化版本 + 两组 AI 提示词；在「⚙ AI 图像服务设置」填入 OpenAI 兼容接口后即可生成 `ai_natural` / `ai_beauty`（图片仅发送到你配置的服务）。

## 运行

无需构建，任意静态服务器即可：

```bash
python3 -m http.server 8123
# 打开 http://127.0.0.1:8123
```

程序化处理全部在本机浏览器完成（Canvas 像素运算，处理分辨率上限 2400px 长边）。

## 测试

```bash
node test/unit.test.js   # 引擎纯函数 / 分类器 / 构图 / 提示词 / markdown（42 项）
node test/e2e.test.js    # CDP 驱动无头 Chromium 全流程（16 项，含像素级差异验证）
```

## 目录结构

```text
.
├── index.html            # 首页（README 1:1）
├── rescue.html           # 拯救工作台
├── docs.html             # 参考文档（原文 1:1）
├── css/style.css         # 摄影实验室暗色主题
├── js/
│   ├── engine.js         # 图像处理引擎（纯像素运算，可 Node 单测）
│   ├── classify.js       # 自动分类 + 大师级构图裁切
│   ├── prompts.js        # AI 提示词构建器（仓库模板逐字实现）
│   ├── rescue.js         # 工作台编排（流水线 / AI 调用 / 交付说明）
│   ├── markdown.js       # 迷你 Markdown 渲染器
│   ├── docs-data.js      # 文档数据（由 docs/*.md 生成）
│   └── common.js         # 滑块 / toast / 复制
├── assets/photos/        # 仓库示例照片（原图 + ai_beauty）
├── docs/                 # 仓库文档原文
└── test/                 # 单元测试 + E2E 测试
```
