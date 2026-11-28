---
name: dshdesk-voice-narrate
description: 把字配成旁白音频。用户说"配个旁白""用我的声音念这段""给《…》配音"时使用。可以按自媒体工作台的稿子配（复刻方案或口播稿的台词），配好会放回那篇稿子。
---

# 配旁白

## 念什么

- 用户给了字：`text`（或一句一段 `lines`）。
- 说的是某篇稿子：`draftId` 或 `title`（标题里的字），必要时指定 `platform`。按当前视频做法读取：口播读当前口播稿，复刻读当前方案；图文不读取旧视频台词。多个标题匹配时先选定 ID。

## 用谁的声音

- 用户说「我的声音」：`voice="mine"`。还没有就先走「我的声音」技能建一个。用自己的声音配只走 Fish Audio，**不需要** fal.ai 或 Deck 的密钥，别让用户去填。
- 说了音色名：传名字或 ID。
- 没说：用声音工作台的默认音色，并在报价时告诉他。需要选音色时先查 `voice_narrate(op="voices")`。
- **音色先听再选**：用户要挑音色，或者没说音色而可选的不止一个时，先 `voice_narrate(op="voices")`。返回的 `candidates` 已排好序（可用的「我的声音」在第一个），每个带 `label`、`description`、`preview`。挑最合适的 2–4 个，用一张 `ask_user_question` 摆出来：question 写「用哪个声音？」，label 写音色名，description 写一句适合什么（不超过 16 字）；`preview` 不为空就在末尾接「 · 试听：<preview>」，路径原样照抄，工作台会给每个选项一个 ▶ 试听。`preview` 为空就只写文字，不要为了试听去配音。用户点了哪个就用哪个，再报价。
- 用户明确要先听某个公共音色：`voice_narrate(op="preview", voice=…)` 会配一句十几个字的试听（按字数计费），先问过再带 `confirmed=true`。「我的声音」的试听用授权样本，不花钱。

## 步骤

1. `voice_narrate(op="quote", …)`：返回段数、字数、音色、通道。不花钱。
2. 尚未获得该次制作授权时，用 `ask_user_question`问：「N 段、M 字，用「某音色」配，按字数计费，开始吗？」用户已明确授权本次完整制作或实测时，报告报价并沿用授权，不重复问。
3. 用户同意：`voice_narrate(op="start", …, confirmed=true, requestId=<新的 UUID>)`。重试同一意图用原来的 requestId。**start 之后本轮就结束**：配好或失败时，声音工作台会在这段对话里通知，不要循环查进度。
4. 用户之后问起，或通知来了要说结果时，`voice_narrate(op="state", projectId=…)`：配好后返回合成好的 WAV（`file`）、时长和 `version`（第几版整段旁白）。
5. 检查 `placed`：稿件台词未变才自动放回稿子的旁白。稿件已改会保留旧配音文件并提示，不覆盖当前稿件。没带稿子的，把 `file` 交给要用的地方，比如 `video_assets(role="narration", file=…)`。

同一 requestId 必须保持台词、音色、语速、稿件和账号一致。变更输入代表新意图，需用新编号；不能拿新的编号来规避结果不明的旧任务。

## 改字、重读、换版本

- 用户在对话里说「第 3 段读得太平了，重读」：先 `voice_narrate(op="quote", projectId=…, segments=[3])` 报这几段的字数，用 `ask_user_question` 确认后 `op="redo"`（`segments`、`confirmed=true`、新的 `requestId`）。只重读这几段，旧音频都留着。
- 整段旁白每配好一次就多一版，旧版都保留。用户要换回某一版：`voice_narrate(op="adopt", projectId=…, version=N)`，不花钱、不用确认；挂在稿子上的会把这一版放回稿子，别的版本不删。

## 结果不明

某段显示"待核对"时，可能已经扣费。不要直接重配；告诉用户，请他到声音工作台核对。

## 不要做什么

- 没确认不配。
- 不用别人的声音冒充本人。

## 选音色示例

```json
{"questions":[{"id":"voice","question":"用哪个声音？","multi_select":false,"options":[{"label":"我的声音","description":"已训练好，最像你 · 试听：/Users/me/.dsh/voice-workbench/samples/mine.mp3"},{"label":"温柔女声","description":"适合种草、情绪 · 试听：/Users/me/.dsh/voice-workbench/samples/soft.mp3"},{"label":"沉稳男声","description":"适合干货、讲解"}]}]}
```
