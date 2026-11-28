---
name: dshdesk-video-quote
description: 只查当前复刻方案的报价。用户说“多少钱”“先估一下制作成本”时使用。
---

# 复刻报价

1. 沿用当前对话的稿件与版本，调用 `video_build(op="quote", draftId, platform, quoteOnly=true)`。报价准备中就交还对话，结果会回到原对话。
2. 有报价时，根据回执说明费用、币种、免费环节和已知用时。报价暂不可用时，说明回执里的具体原因。方案或素材变更后以新报价为准。
3. 用户后来明确要制作时，按 `dshdesk-video-build` 在原对话报价和确认。
