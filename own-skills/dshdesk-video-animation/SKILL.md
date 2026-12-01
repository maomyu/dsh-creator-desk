---
name: dshdesk-video-animation
description: 不出镜竖屏（1080×1920）讲解动画制作技能。从口播音频或逐字稿出发，支持 7 套内置竖屏风格选图、给参考图提取自定义风格、或纯文字描述生成 3 张同刻静帧比选，完成静帧定稿、逐帧渲染成片与画面丰富度/手机小屏验片。
---

# 讲解动画（原生竖屏 1080×1920）

本技能基于 `chuspeeism/dashi-animationstyle@aa620f3`（MIT, Dashi AI Lab）并全面重构为**原生竖屏 9:16（`1080×1920`, 30fps）**，适配抖音、小红书与视频号播放安全区，同时支持 `--size 1920x1080` 生成横屏成片。

## 何时使用

- 用户要做**不出镜**的知识讲解、原理拆解、科普图文动画、对比分析或方法论视频。
- 用户在视频工作台选择「讲解动画」管线，或在自媒体工作台把口播稿切到「讲解动画（不出镜）」。
- 真人出镜口播/录屏精剪、一比一复刻或 Hypit 报价走 `dshdesk-video-build`；AI 生视频走视频工作台生成能力。

## 三种风格入口

`SKILL` 指本技能目录，`WORK` 指本次作品目录。先运行 `node "$SKILL/pipeline/新建作品.mjs" --list` 查看全部可用风格（内置 7 套 + 用户保存的自定义风格 `~/.dsh/video-workbench/custom-styles/`）。

1. **选内置 7 套原生竖屏风格**：
   - `黑底科技`（科技感 · 深藏青金线映画）
   - `立体卡通`（立体插画 · 炭黑 3D 物件与杂志分栏）
   - `复古报刊`（报刊 · 白报纸刊头潜入深蓝海底）
   - `复古剪纸`（拼贴 · 皱奶油纸 15fps 定格剪纸）
   - `扁平流程图`（信息图 · 奶油琥珀自上而下垂直流程）
   - `手绘笔记`（手绘 · 米白纸面钢笔线稿与橙色马克笔）
   - `超现实拼贴`（拼贴 · 质感纸海报、石雕比喻与干笔刷）
   - 若用户尚未指定风格，向用户展示风格列表及各套 `styles/<风格>/静帧/` 样图供挑选；用户也可在工作台「画风库」直接预览 9:16 静帧。
2. **给参考图提取自定义风格**：
   - 读参考图配色、构图、字体与质感，运行 `node "$SKILL/pipeline/取色.mjs" <参考图>` 提取色板，按 `knowledge/风格卡模板.md` 写风格卡，并保存到 `~/.dsh/video-workbench/custom-styles/<风格名>/`（含 `风格卡.md`、`模板.html`、`静帧/`），下次自动出现在画风库中。
3. **只给文字描述定风格（三方向静帧比选）**：
   - 结合 `knowledge/风格词典.md` 设计 2–3 套有区分度的视觉方向，先用同一句口播在同一时刻（或 `--example token --no-audio`）各出 1 张 `1080×1920` 静帧 + 390px 手机检查图，让用户看图确认后再写整片。

## 标准制作流程

1. **读规则与风格卡**
   - 必读 `knowledge/讲解动画通用规则.md`、`knowledge/动效和画面变化.md` 和所选 `styles/<风格>/风格卡.md`（及对应 3 张竖屏静帧）。
2. **初始化竖屏工程（保留 MIT 许可）**
   ```sh
   node "$SKILL/pipeline/新建作品.mjs" "$WORK/动画" --style "$STYLE" --audio "$VOICE"
   cp "$SKILL/LICENSE" "$WORK/动画/Dashi-animationstyle-LICENSE.txt"
   ```
   - 默认在 `作品.json` 写入 `"size": [1080, 1920]`；如需横屏则追加 `--size 1920x1080`。
   - 纯文字比选或无配音草图阶段可加 `--example token` 并省略 `--audio`（后续 `render.mjs` 务必带 `--no-audio`；包内不含上游作者人声 `.wav`）。
3. **生成字幕、分镜与时间线**
   - 用 `node "$SKILL/pipeline/字幕.mjs" "$WORK/动画"` 从授权音轨生成带字级时间的 `字幕.json`（或复用声音工作台/上游已有词级时间戳）。
   - 写 `分镜.json`（列出每镜要讲清的事实、关键词、`highlights` 的 A/B 双主词与 `emphasis` 强调词），运行 `node "$SKILL/pipeline/生成timeline.mjs" "$WORK/动画"` 生成 `timeline.js`。
4. **编写原生竖屏画面（严守 9:16 安全区）**
   - 画布 `1080×1920`（30fps）：
     - **顶部安全留白**：`y = 0..180` 不放文字和关键视觉。
     - **主视觉创作区**：`x = 64..940, y = 180..1450`（视觉重心 `x ≈ 502`，自然避开右侧 `x > 940, y = 820..1460` 平台点赞/评论按钮列）。
     - **上移字幕安全带**：`y = 1480..1660`（居中 1–2 行，单行 ≤ 14 字，60–68px，对比度 ≥ 4.5:1；带 `?nosub=1` 时连字幕底带一起不画）。
     - **底部遮挡区**：`y = 1660..1920` 仅延展背景纹理，不放文字和主体。
   - **可读字号**：手机 390px 缩看下，画面标签字 ≥ 44px，主标题 ≥ 72–88px，绝不堆叠密密麻麻的小字。
   - **确定性规则**：每帧开头必须调用 `动效.resetCtx(g)`，全部随机走带种子的 PRNG（`mulberry32` / `动效.hash`），严禁依赖上一帧状态或 `Math.random()`。
5. **三张静帧先行确认（先审静帧，再渲整片）**
   ```sh
   node "$SKILL/pipeline/render.mjs" "$WORK/动画/index.html" --stills 7.6,13.75,20.9 --format jpeg --outdir "$WORK/动画/静帧"
   ```
   - `--stills` 会自动输出 3 张 `1080×1920` 静帧、1 张 390px 宽手机小屏检查图（`*_390宽检查.png`）并写入 `检查/qa-summary.json`。
   - 先把 3 张静帧交用户在工作台「审片 / 验片」里看图确认（或按授权自审）；确认后再跑全片渲染。
6. **确定性检查、卡点检查与成片渲染**
   ```sh
   node "$SKILL/pipeline/render.mjs" "$WORK/动画/index.html" --check-determinism auto
   node "$SKILL/pipeline/render.mjs" "$WORK/动画/index.html" --scan --check-marks
   node "$SKILL/pipeline/render.mjs" "$WORK/动画/index.html" --format jpeg
   ```
   - 渲染完成后必须对最终 MP4 跑一次丰富度扫片（竖屏默认自动排除 `y=1460..1680` 上移字幕带，输出 `丰富度_扫片.png`、`丰富度.txt`、`richness.json` 并合并写入 `检查/qa-summary.json`）：
   ```sh
   node "$SKILL/pipeline/丰富度检查.mjs" "$WORK/动画/成片.mp4" --outdir "$WORK/动画/检查"
   ```
   - 任何「几乎没变」或静止超 2 秒的段落，对照 `knowledge/动效和画面变化.md` 补次要动作或镜头节拍后再复测。

## 版权与交付规则

- 交付给用户的独立可编辑 HTML 工程必须随目录保留 `Dashi-animationstyle-LICENSE.txt`（MIT 许可全文）及页面顶部版权声明。
- 不得把上游未授权的示例人声混入任何交付产物。
