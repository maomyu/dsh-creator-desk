---
name: "style-risograph"
description: "图片风格「孔版印刷」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "孔版印刷"
    category: "海报版式"
    summary: "Risograph 双色套印、错版与颗粒。适合独立活动、文创、唱片和杂志封面。"
    tags:
      - "海报"
      - "印刷"
      - "复古"
    prompt: "{subject}。Risograph 孔版印刷风格：两到三色专色套印（荧光粉、蓝、黄），轻微套版错位，粗颗粒网点，纸张纤维质感，图形化简化造型，复古独立出版气质"
    negative: "照片写实, 平滑渐变, 高清锐利, 3D, 金属质感"
    ratio: "3:4"
    prefer:
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 孔版印刷

Risograph 双色套印、错版与颗粒。适合独立活动、文创、唱片和杂志封面。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
