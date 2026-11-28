---
name: dshdesk-voice-separate
description: 声音工作台在本机分离视频或录音的人声和伴奏。用于提取人声、从原片取去人声轨、为已授权音色准备样本。
---

# 分离人声

1. 复刻稿用 `voice_separate(op="start", draftId=本稿编号, platform=当前平台)`。同时有参考原片和本人录制时，按意图传 `sourceRole="reference"` 或 `sourceRole="take"`。独立分离可用 `voice_separate(op="start", file=附件ID, fileName=上传时的文件名)`，也支持已有本机路径。
2. 提交后交还对话，宿主将通知结果；用户追问时用 `voice_separate(op="state", id=本次分离编号)`。`vocals` 是人声，`background` 是去人声轨，`mix` 是原音频。关联稿件的分离成果可在成稿区试听；准备做伴奏时先试听 `background`。
3. 用户确认采用去人声轨后，用 `desk_origin(op="use-background", draftId=本稿编号, platform=当前平台, separationId=刚试听的分离编号)`；已指定 `sourceRole` 时保持一致。用户另发已授权的伴奏时，按复刻素材技能采用新文件。
4. 要建「我的声音」时，从人声轨中选一段，接着用声音工作台的音色技能。

用户要求停止时：`voice_separate(op="cancel", id=本次分离编号)`；再用同一编号查询终态。取消只停止本机处理，原文件保留。查询时带回原 id，不能拿别的任务结果代替。

## 本机没装分离工具

回执会给出安装命令（`pip3 install --user "audio-separator[cpu]"`），原样告诉用户，请他在终端里装好再试。用户已经用别的软件分好了，就直接 `voice_separate(op="import", vocals=<人声文件>)`。

## 不要做什么

- 缺原片时请用户把原视频发到当前对话。伴奏采用用户有权使用的音轨。
