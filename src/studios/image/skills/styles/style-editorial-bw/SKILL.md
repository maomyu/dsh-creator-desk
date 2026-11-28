---
name: "style-editorial-bw"
description: "图片风格「杂志黑白」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "杂志黑白"
    category: "摄影"
    summary: "高反差黑白、硬光、杂志封面构图。适合人物专访、品牌大片、时尚封面。"
    tags:
      - "摄影"
      - "人像"
      - "时尚"
    prompt: "{subject}。时尚杂志黑白摄影：高反差单色，硬质侧光勾勒轮廓，深黑背景，颗粒细腻，构图大胆留出刊头位置，冷静有张力"
    negative: "彩色, 柔焦梦幻, 滤镜感, 杂乱背景, 过度修图"
    ratio: "3:4"
    prefer:
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 杂志黑白

高反差黑白、硬光、杂志封面构图。适合人物专访、品牌大片、时尚封面。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
