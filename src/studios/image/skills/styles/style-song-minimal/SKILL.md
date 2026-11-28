---
name: "style-song-minimal"
description: "图片风格「宋体留白」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "宋体留白"
    category: "海报版式"
    summary: "大面积留白、细宋体竖排标题。适合茶、器物、节气、书店海报；不适合热闹促销。"
    tags:
      - "海报"
      - "东方"
      - "极简"
    prompt: "{subject}。东方极简海报：大面积米白或宣纸色留白，主体偏一侧，细宋体竖排标题、字距宽松，一枚小朱印点缀，低饱和自然色，柔和侧光，画面安静克制"
    negative: "霓虹, 渐变色块, 3D 字效, 拥挤排版, 过度锐化, 塑料质感"
    ratio: "3:4"
    prefer:
      - "qwen"
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 宋体留白

大面积留白、细宋体竖排标题。适合茶、器物、节气、书店海报；不适合热闹促销。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
