---
name: dshdesk-video-build
description: 复刻视频的报价、确认制作、查进度、看成片和采用。用户询价、确认开始或追问进度时使用。
---

# 复刻制作

## 实录剪辑

剪竖屏软件演示时，加载本技能的剪辑工具。先确定一张本片风格卡，列出参考画面、字体和强调色、字幕安全区、实录焦点、推近和停留节拍。用定位、操作特写、结果停留组织镜头；每次切镜要能指出观众新看到的事实。产品画面做主体，关键字跟随实录里的对象。收音或编程验收用的试听段放在故事合适的位置。用户另有拍法时以本片要求为准。

在已有 Hypit 项目里按实际口播整理字幕和镜头，用以下命令把两者编译成同一条时间线。命令中的脚本相对本技能目录；输入、输出取本次项目路径，输出使用新版本文件名。

```sh
node scripts/screen-edit.mjs 字幕.json 分镜.json edit-v1.json
node scripts/screen-edit.mjs --caption-page edit-v1.json > captions-v1.html
```

- 字幕文件含 `cues` 和 `chars`。每条字幕给出 `id,text,start,end`（秒），可用 `show,hide` 指定显示区间。字词记录给出 `cue,text,start,end`；可直接使用转写得到的词组，需卡点的词组应有可核对的时间。无口播或纯音乐片段可留白。
- 分镜文件给出 `fps,frames,shots`。每镜使用唯一 `id`、连续的 `from,until`（成片帧，左闭右开）、`sourceIn,sourceOut`（原始素材秒数），记录源文件、实际取景及要展示的状态。可填 `marks:[{name,phrase,cue}]`，镜头用 `anchors:["名称"]` 绑定对应口播。每镜可给 `move:{lead:3,push:12,hold:8}`（帧），固定起手与推近，余下时间留给观众读结果。静态镜头省略 move。
- 让输出的 `shots[].progress`（0 至 1）实际驱动原始取景到目标取景的逐帧插值。使用配套的 Dashi 马克笔字幕时，在分镜的 `highlights` 中填写要标记的词（字符串数组）；打开字幕页，调用 `window.seek(成片秒数)`，取透明 canvas 放入 Hypit 的字幕层。两句间需要留白时，显式给前一句的 `hide`。其他已选风格可直接读取同一 `cues`、`marks`。
- 渲染前核对源文件和区间。用户指定的旁白、分离伴奏各自接入 Film。先取开头、操作转折、结果三帧，缩到手机宽度核对；导出后检查实际 MP4 中关键字出现时的对象、结果停留和两轨混音。已授权整片时，剪辑者自行过样并继续制作。
- 收到已有配音时，先用本机可用的转写模型并对听疑似错词，结合实际控件名称核字。对照人声波形确定句子起点；当两句间有纯伴奏展示时，在那段留白，下一句字幕从下一句人声开始显示。记录参考片伴奏实际取用的起点。
- 指定 Hypit 交付时，在本次工程保存可执行的 `.svrun` 和它引用的作者文件。对同一清单实际执行 `hypit check <run.svrun>`、`hypit plan <run.svrun>`、`hypit build <run.svrun> --follow`。确认目标结果为 `complete`，再用 `hypit get <build-id> --output final.video --to <新文件.mp4>` 取回并检查完整音画。把实际 Build ID、清单、取得的文件交给原稿。手写的制作笔记可随工程归档。
- 已锁定的实录画面可作为无声画轨沿用，已有旁白和伴奏各自作为音频素材编入 Run。从源音乐中段开始的窗口要同时校准目标时间与源采样起点。用纯伴奏停顿和开头至少两处比对最终声音，核实没有错段、静音或人声串入。
- 独立剪辑的验收样片留给审核者。交付前从新 Run 导出的 MP4 抽查声画，用 present 交付该文件，附件说明标明「最终成片」，并在回执里写明本次工程和 Run；原有素材和旧成片继续保留原件。

## 画风（看图选）

用户要选或换画风，且已经给出画风时直接沿用。需要用户挑时，先 `video_build(op="styles")` 读画风和封面，用 `ask_user_question` 给出合适的选项。有预览时在 description 末尾加「 · 图：<preview 路径>」。用户选定后继续报价。

## 报价


先确认当前方案已定稿、没有待补镜头。调用 `video_build(op="quote", draftId, platform)`；只询价时带 `quoteOnly=true`。准备中就交还对话，宿主会主动把报价准备结果送回原会话。遇 GAPS 只问下一个缺口，NOT_FINAL 先用原生提问卡确认方案，CHECK_FAILED 说明具体原因和可行的处理方式。

拿到 quoteId 后，以 summary、items 的实际费率、数量和币种说明本次价格和免费环节。结合当前方案说清上传素材、生成镜头、旁白和伴奏。价格不完整、canBuild=false 或没有有效 quoteId 时不制作。回执有 decision 时用 `ask_user_question` 询问可行的下一步，例如补自己的素材、在内容适合时改用本地文字画面，或暂停等待生成服务。只有一项客观前提时，直接说明需要完成什么。不得搜索或改动账号凭据，不推算替代报价。

用户只询价时交付真实报价。用户要制作时用一张 `ask_user_question` 确认。header 写价格和预计用时，question 写「开始制作？」。使用素材写在问题前的一句话或选项描述里。没有耗时依据写「暂未提供」。选项是「按本次报价开始」「先不做」。只有用户明确接受本版报价才能 `video_build(op="start", quoteId, confirmed=true)`。改动后重报。发布另行授权。

简要汇报进度，需要的确认在对话里完成。生成的成片在成稿区预览。
按中文宽屏对话栏实排：每句尽量不超过 22 个汉字，整段不超过 60 字；无需用户注意时只回一句，不列清单。

## 后台制作与采用

用户明确接受本版报价，才调用 `video_build(op="start", quoteId, confirmed=true)`。工具立即返回任务编号；同一报价只提交一次。
用户追问只查 `video_build(op="state")`，完成或失败会在原会话主动汇报。成片自动回到稿子供审看。采用用 `video_build(op="accept", buildId, output)`；首次返回预览时，等用户看过再采用。

对话和回执只说片名和结果，不显示 quoteId、jobId、draftId、项目目录名。只有两个或更多真实选项才提问。原片分析和制作都在后台，提交后立即结束本轮，让用户继续说话；宿主会主动送回结果，不用 wait_agent 或反复 state。

## 确认卡示例

示例价格、用时及素材只演示字段布局。

```json
{"questions":[{"id":"style","question":"画风用哪套？","multi_select":false,"options":[{"label":"暖色杂志","description":"讲生活方式最稳 · 图：/Applications/x/vendor/wanggan/previews/warm.png"},{"label":"冷调极简","description":"干货清单更清楚 · 图：/Applications/x/vendor/wanggan/previews/cold.png"},{"label":"手绘便签","description":"轻松、有亲切感 · 图：/Applications/x/vendor/wanggan/previews/note.png"}]}]}
```

```json
{"questions":[{"id":"build","header":"价格：约 ¥6.40｜用时：4 分钟左右","question":"开始制作？","detail":"旁白用「我的声音」1.1 倍速 · 伴奏用原片去人声 · AI 镜头 3 张 · 合成 0:34","multi_select":false,"options":[{"label":"按本次报价开始","description":"在后台做，好了在这里说一声"},{"label":"先不做","description":"方案和素材都留着"}]}]}
```
