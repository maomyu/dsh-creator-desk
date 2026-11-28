---
name: dshdesk-voice-clone
description: 用用户本人（或说话人明确授权）的声音建私有音色。用户说"用我的声音""克隆我的声音""建一个我的音色"时使用。之后「配旁白」用 voice="mine"。
---

# 我的声音

只能用**用户本人**的声音，或**说话人明确授权**用的声音。不确定就不建。

已有同一用途的明确授权时，沿用会话里的授权，不要重复提问。用户已授权完整制作和实测时，继续完成其已授权的上传、配音和验证。

## 已有私有音色

用户给出 Fish 音色 ID，或本机已有创建回执时，先复用：`voice_clone(op="import", voiceId=…, speaker="self"|"authorised", name=说话人, purpose=用途)`。工具在线验证私有状态并记录授权；不会新建重复音色。`voice_narrate` 报价与提交前会重新查训练和私有状态。

凭据变更后不要把原请求直接换账号重发。核对该账号的音色，再明确导入；旧任务保留原编号供核对。

## 步骤

1. **要一段人声**：用户发来的录音或视频。有背景音乐就先「分离人声」。
2. **选样本**：10–30 秒最好；只有一个人在说话、没有配乐、少回声，从句子开头剪到句子结尾。
   `voice_clone(op="sample", file=<人声>, start=秒, end=秒)`，请用户先听 `file`。
3. **问授权**：用 `ask_user_question`问「这是你本人的声音，还是说话人授权你用的？」选项：本人 / 已获授权 / 都不是。
   - 本人或已获授权：`voice_clone(op="consent", sample=…, speaker="self"|"authorised", name=说话人, purpose=用途)`。
   - 都不是：停下，说明不能建。
4. **问上传**：建音色要把这段样本上传到 Fish Audio。使用 `ask_user_question` 获得同意后：
   `voice_clone(op="create", sample=…, title=…, confirmed=true, requestId=<新的 UUID>)`。
5. **等训练**：`voice_clone(op="state")`，通常一两分钟。`trained` 就能用了。
6. **听像不像（可选）**：用新音色配一句原录音里说过的话（「配旁白」），再 `voice_clone(op="ab", original=<原声那一段>, generated=<配好的>)`，请用户自己听。

没有 Fish Audio 密钥时，回执会说去「设置 → 接口与密钥 → 语音与音频」填。

## 不要做什么

- 不用别人的声音，除非他明确授权。
- 不冒充任何人说话。
- 没问过授权和上传，不建。
