---
name: dshdesk-video-build
description: 实录精剪（口播与录屏）与一比一复刻制作技能：用 Dashi 分镜、时间线与统一验片精剪实录；处理复刻视频报价、确认制作、查进度、看成片和采用。
---

# 实录精剪与复刻制作

## 四条管线分工

1. **讲解动画（不出镜，原生竖屏 1080×1920）**：交给 `dshdesk-video-animation` 技能（内置 7 套竖屏风格 + 参考图提取 + 三方向静帧比选）。
2. **实录剪辑（口播与软件录屏）**：先在视频工作台用 `video_edit` 完成本地转写与逐句粗剪，需要字级卡点、推近特写、动效字幕与成片验片时，按本技能完成精剪。
3. **一比一复刻**：按本技能的 Hypit 报价、确认、后台制作与采用流程执行。
4. **AI 生视频与成片交付**：由视频工作台生成能力或既有成片交付流程处理。

四条管线共用统一验片标准（`qa-summary.json`、`richness.json`、`phone-390.jpg` 与逐镜/卡点核验），产物落在工程目录的 `qa/` 或 `检查/`，由视频工作台右侧「验片」页签直接展示。

## 实录精剪与共用验片流程

接到剪实录、返修镜头的单子，先读派单里允许的画面区间、音轨用途和已确认的风格卡；若是粗剪后的口播实录，直接读取粗剪输出的 MP4 与保留的词级时间戳 `words[]`。在作品目录保存逐镜表，每行写旁白、观众该看见的对象和动作、允许的来源与参考。

以下 `SKILL` 指本技能的资源目录，`ANIM_SKILL` 指 `dshdesk-video-animation` 技能目录（或其 `pipeline/`），`WORK` 指本次作品目录。若环境尚未安装 `dshdesk-video-animation`，本技能包仍保留 `references/dashi-animationstyle.tar.gz` 作为离线兼容备份（许可在包内 `LICENSE`）。

1. **定风格卡与逐镜表。** 实录以真实人物或真实软件界面为主体，一镜写清「看哪个控件、发生什么、哪里看结果」。列出字体、强调色、竖屏字幕安全区（`y=1480..1660`，避开右侧 `x>940` 互动栏与底部 `y>1660` 遮挡区）、推近和停留节拍。保留风格卡、镜号与源区间，返修沿用本片工程。
2. **编译实录时间线与字幕层。** 在项目里按实际口播整理 `字幕.json` 与 `分镜.json`，编译为同一条时间线：

```sh
node "$SKILL/scripts/screen-edit.mjs" 字幕.json 分镜.json edit-v1.json
node "$SKILL/scripts/screen-edit.mjs" --caption-page edit-v1.json > captions-v1.html
```

- 字幕文件含 `cues` 和 `chars`。每条字幕给出 `id,text,start,end`（秒），可用 `show,hide` 指定显示区间。字词记录给出 `cue,text,start,end`，优先直接承接 `video_edit` 粗剪保留的词级时间戳 `words[]`，影响操作和切镜的估算词须对听核准。无口播或纯音乐片段留白。
- 分镜文件给出 `fps,frames,shots`。每镜使用唯一 `id`、连续的 `from,until`（成片帧，左闭右开）、`sourceIn,sourceOut`（原始素材秒数），记录源文件、实际取景及要展示的状态。可填 `marks:[{name,phrase,cue}]`，镜头用 `anchors:["名称"]` 绑定对应口播。每镜可给 `move:{lead:3,push:12,hold:8}`（帧），固定起手与推近，余下时间留给观众读结果。
- 渲染前核对源文件和区间；用户指定的旁白、分离伴奏各自接入 Film。

3. **统一成片验片（逐镜抽帧 + 390px 手机实看 + 2.5 秒丰富度扫片）。** 从**最终交付 MP4** 生成词前 0.10 秒、词后 0.35 秒、句末三帧，以及无锚镜头的首中末三帧、390px 手机检查图 `phone-390.jpg` 与 `qa-summary.json`；再跑丰富度扫片输出 `richness.json` 与拼图：

```sh
# 实录用已编译的 edit.json 对照最终画面（同时生成 phone-390.jpg 和 qa-summary.json）
node "$SKILL/scripts/review-cut.mjs" "$FINAL_MP4" "$EDIT_JSON" "$WORK/qa/成片验片-v1"

# 竖屏成片扫片（默认自动排除 y=1460..1680 上移字幕带，输出 richness.json 与 qa-summary.json）
node "$SKILL/scripts/dashi-scan.mjs" "$ANIM_SKILL/pipeline" "$FINAL_MP4" "$WORK/qa/扫片" --sub-band 1460,1680
```

- 横屏视频省略 `--sub-band`，按默认底部 170 像素排除；长片由 `dashi-scan.mjs` 自动分段并重叠 2.5 秒，汇总输出顶层 `richness.json` 和 `qa-summary.json`。
- 逐项核对「通过」或「返修」、时间点与理由：两处同名按钮要能认出所指的一枚，结果在观众读完时仍可见，390px 手机宽下字幕与关键标签清晰无遮挡。

4. **Hypit 执行与交付。** 指定 Hypit 交付时，在本次工程保存可执行的 `.svrun` 和它引用的作者文件。对同一清单实际执行 `hypit check <run.svrun>`、`hypit plan <run.svrun>`、`hypit build <run.svrun> --follow`。确认目标结果为 `complete`，再用 `hypit get <build-id> --output final.video --to <新文件.mp4>` 取回并检查完整音画。已锁定的实录画面可作为无声画轨沿用，已有旁白和伴奏各自作为音频素材编入 Run。

5. **返修与归档。** 反馈按「秒数、对象、要改什么」回到原镜。复核同一组时刻、使用新版本目录。交付回执关联可编辑的逐镜工程、时间线、最终 MP4 和验片目录。

## 复刻报价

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
{"questions":[{"id":"build","header":"价格：约 ¥6.40｜用时：4 分钟左右","question":"开始制作？","detail":"旁白用「我的声音」1.1 倍速 · 伴奏用原片去人声 · AI 镜头 3 张 · 合成 0:34","multi_select":false,"options":[{"label":"按本次报价开始","description":"在后台做，好了在这里说一声"},{"label":"先不做","description":"方案和素材都留着"}]}]}
```
