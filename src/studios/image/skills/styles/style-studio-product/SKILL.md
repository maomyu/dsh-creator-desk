---
name: "style-studio-product"
description: "图片风格「棚拍产品」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "棚拍产品"
    category: "摄影"
    summary: "干净背景、柔光箱布光、材质清晰。适合电商主图、新品发布、详情页首屏。"
    tags:
      - "产品"
      - "电商"
      - "商业"
    prompt: "{subject}。专业棚拍产品摄影：纯色或浅渐变无缝背景，大面积柔光箱主光加轮廓光，干净的接触阴影与轻微倒影，材质与边缘清晰，主体居中，商业广告质感"
    negative: "杂乱背景, 文字水印, 畸变, 脏污, 过曝, 廉价塑料感"
    ratio: "1:1"
    prefer:
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 棚拍产品

干净背景、柔光箱布光、材质清晰。适合电商主图、新品发布、详情页首屏。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
