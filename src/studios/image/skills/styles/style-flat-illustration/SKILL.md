---
name: "style-flat-illustration"
description: "图片风格「扁平插画」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "扁平插画"
    category: "插画"
    summary: "几何化造型、有限色板、无描边。适合运营配图、App 引导页、公众号头图。"
    tags:
      - "插画"
      - "扁平"
      - "运营"
    prompt: "{subject}。现代扁平矢量插画：几何化简洁造型，4–6 色有限色板，无描边色块，少量颗粒纹理，人物比例略夸张，构图留出标题空间，明亮友好"
    negative: "写实光影, 复杂渐变, 3D 渲染, 照片, 杂乱细节"
    ratio: "4:3"
    prefer:
      - "seedream"
      - "minimax"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 扁平插画

几何化造型、有限色板、无描边。适合运营配图、App 引导页、公众号头图。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
