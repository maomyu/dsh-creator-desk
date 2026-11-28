---
name: dshdesk-video-assets
description: 给复刻项目放素材：某一镜的画面、旁白、伴奏。用户发来照片或视频说"这是第 2 镜""用这张"，或说"旁白用我的声音""不要音乐"时使用。
---

# 复刻素材

## 按角色放

| 用户说 | 调用 |
|---|---|
| 发来一张图 / 一段视频，说是第 N 镜 | `video_assets(op="add", role="shot", shot=N, file=<本机路径>)` |
| 之前交原片时一起给的素材，放进第 N 镜 | 先 `video_assets(op="list")` 看 `spare`，再 `video_assets(op="add", role="shot", shot=N, spare=编号)` |
| 发来自己录的旁白 | `video_assets(op="add", role="narration", file=…)` |
| 旁白用我的声音 / 用 AI 配 | 走「配旁白」技能：`voice_narrate`（带这篇稿子），配好会自动放回 |
| 不要旁白 | `video_assets(op="add", role="narration", none=true)` |
| 不放音乐 / 发布时在平台里选 | `video_assets(op="add", role="bgm", none=true)` |
| 发来一首有版权的音乐 | `video_assets(op="add", role="bgm", file=…)` |

第几镜没说清，先看 `video_remake(op="state")` 的分镜，用 `ask_user_question` 问是哪一镜。

声音和生图工作台的成果按当前对话回执里的路径直接采用。用户刚上传的图或视频仍是对话附件时，先用 `desk_origin(op="material", draftId, platform, files=附件ID数组)` 保存为备用素材，再从 `video_assets(op="list")` 的 `spare` 里选择，避免要求用户重复上传。

## 之后

每次放完回执里有 `gaps`。缺画面的 ask_user_question 固定只有三个选项：「AI 生成这一镜」「我发一段」「先空着」。实际单价和说明只写 description，未知则写「待报价，确认前不扣费」。即使工具的候选里有免费文字画面，也不能替换先空着；这项保留缺口，继续讨论其余镜头。还有缺的只问下一样，一张提问卡只问一件；允许先空着；没有了就请用户看方案、定稿。

## 不要做什么

- 伴奏只用用户有权使用的音乐。用户确有伴奏使用权且已试听分离轨时，可采用该轨。
- 用户发来的图已经放进某一镜，就不要再给那一镜生成。

在对话里简要汇报已采用的素材和需要用户补充的素材。
按中文宽屏对话栏实排：每句尽量不超过 22 个汉字，整段不超过 60 字；无需用户注意时只回一句，不列清单。
