---
name: "style-anime-cel"
description: "图片风格「日系赛璐璐」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "日系赛璐璐"
    category: "插画"
    summary: "清晰线稿、平涂上色、通透天空。适合角色设定、轻小说封面、动画感海报。"
    tags:
      - "插画"
      - "动漫"
      - "角色"
    prompt: "{subject}。日系动画赛璐璐风格：干净流畅的线稿，平涂加两阶硬阴影，通透的蓝天与积云，高光清晰，色彩明快，电影感构图"
    negative: "写实摄影, 3D 渲染, 粗糙笔触, 灰暗脏色, 崩坏手指"
    ratio: "2:3"
    prefer:
      - "seedream"
      - "minimax"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 日系赛璐璐

清晰线稿、平涂上色、通透天空。适合角色设定、轻小说封面、动画感海报。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
