---
name: "style-ink-wash"
description: "图片风格「水墨写意」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "水墨写意"
    category: "插画"
    summary: "水墨晕染、留白、少量淡彩。适合国风海报、节气、诗词配图。"
    tags:
      - "插画"
      - "东方"
      - "国风"
    prompt: "{subject}。中国水墨写意：宣纸纹理，墨色浓淡干湿变化，晕染与飞白，大面积留白，少量花青或赭石淡彩，构图疏密有致，意在笔先"
    negative: "数码光效, 高饱和, 3D, 卡通描边, 西式油画笔触"
    ratio: "3:4"
    prefer:
      - "seedream"
      - "qwen"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 水墨写意

水墨晕染、留白、少量淡彩。适合国风海报、节气、诗词配图。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
