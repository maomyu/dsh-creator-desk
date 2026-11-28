---
name: "style-isometric"
description: "图片风格「等距信息图」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "等距信息图"
    category: "3D 与信息图"
    summary: "等距视角、模块化小场景。适合产品架构、流程说明、科技发布配图。"
    tags:
      - "信息图"
      - "科技"
      - "3D"
    prompt: "{subject}。等距视角信息插画：30° 等距投影，模块化小场景与小人物，干净的浅色背景，统一的品牌色系，柔和投影，元素对齐整齐，清楚表达结构与流程"
    negative: "透视畸变, 写实照片, 杂乱元素, 暗黑配色, 大段文字"
    ratio: "16:9"
    prefer:
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 等距信息图

等距视角、模块化小场景。适合产品架构、流程说明、科技发布配图。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
