---
name: "style-film-warm"
description: "图片风格「胶片暖调」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "胶片暖调"
    category: "摄影"
    summary: "35mm 胶片颗粒、暖色偏移、自然光。适合生活方式、人像、旅行和品牌情绪图。"
    tags:
      - "摄影"
      - "人像"
      - "生活"
    prompt: "{subject}。35mm 胶片摄影：细腻颗粒，暖色偏移，高光微微溢出，自然窗光或黄昏逆光，浅景深，轻微暗角，真实肤色与材质，像随手抓拍的瞬间"
    negative: "数码锐利感, HDR, 过度磨皮, 塑料皮肤, 完美对称摆拍"
    ratio: "4:5"
    prefer:
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 胶片暖调

35mm 胶片颗粒、暖色偏移、自然光。适合生活方式、人像、旅行和品牌情绪图。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
