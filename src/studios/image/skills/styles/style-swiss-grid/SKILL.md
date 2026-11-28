---
name: "style-swiss-grid"
description: "图片风格「瑞士网格」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "瑞士网格"
    category: "海报版式"
    summary: "严格网格、无衬线大字、色块分割。适合展览、讲座、科技活动海报和信息图封面。"
    tags:
      - "海报"
      - "版式"
      - "现代"
    prompt: "{subject}。国际主义瑞士平面风格：严格模块网格，大号粗体无衬线标题左对齐，一到两个高纯度色块（红/黑/白），细线分割，信息层级清楚，大量负空间，平面印刷质感"
    negative: "手写字体, 花哨装饰, 渐变, 写实照片拼贴, 阴影浮雕"
    ratio: "3:4"
    prefer:
      - "qwen"
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 瑞士网格

严格网格、无衬线大字、色块分割。适合展览、讲座、科技活动海报和信息图封面。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
