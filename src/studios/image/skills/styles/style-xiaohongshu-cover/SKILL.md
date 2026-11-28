---
name: "style-xiaohongshu-cover"
description: "图片风格「小红书封面」。只在生图时、用户点名这个风格或描述明显吻合时使用；通过 image_generate 的 style 参数调用。"
disable-model-invocation: true
metadata:
  kind: "image-style"
  style:
    title: "小红书封面"
    category: "社媒封面"
    summary: "大字标题 + 真实场景、高点击感。适合笔记封面、干货清单、探店分享。"
    tags:
      - "封面"
      - "社媒"
      - "运营"
    prompt: "{subject}。小红书笔记封面：3:4 竖版，上方或中部超大粗体中文标题（两行以内，带描边或色块底），真实明亮的生活场景照片做底，少量贴纸式小标签，信息一眼看懂，干净不杂乱"
    negative: "小字密集, 英文为主, 暗沉画面, 模糊主体, 过多元素"
    ratio: "3:4"
    prefer:
      - "qwen"
      - "seedream"
    cover: "cover.jpg"
    version: 1
    author: "生图工作台"
---

# 小红书封面

大字标题 + 真实场景、高点击感。适合笔记封面、干货清单、探店分享。

## 怎么用

- 在生图工作台里选这个风格，或在对话里调用 `image_generate`，`style` 填本技能名。
- `{subject}` 会被替换成用户这次要画的内容；只写主体、用途和必要的文字，风格词交给本技能。
