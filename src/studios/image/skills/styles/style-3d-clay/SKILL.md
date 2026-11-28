---
name: "style-3d-clay"
description: "图片风格「黏土 3D」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "黏土 3D"
    category: "3D 与信息图"
    summary: "圆润黏土质感、柔和全局光。适合图标、吉祥物、活动 KV 和表情包。"
    tags:
      - "3D"
      - "可爱"
      - "运营"
    prompt: "{subject}。黏土 3D 渲染：圆润饱满的造型，哑光黏土材质带细微指纹纹理，柔和全局光与软阴影，粉彩色调，简洁浅色背景，可爱治愈"
    negative: "写实皮肤, 金属反光, 暗黑, 复杂背景, 线稿"
    ratio: "1:1"
    prefer:
      - "seedream"
      - "minimax"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 黏土 3D

圆润黏土质感、柔和全局光。适合图标、吉祥物、活动 KV 和表情包。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
