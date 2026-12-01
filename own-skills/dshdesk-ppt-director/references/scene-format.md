# 项目与命令契约 · schema 1

新建项目由 Agent 编写，编译器解释其场景。画布为 1600 × 900 设计单位，导出为 13⅓ × 7½ 英寸。所有元素按数组顺序叠放，从左上角计算 `box: [x, y, width, height]`。字号用 PowerPoint 磅。尽量用宽松的文字框，特别是混合中英文的标题。以下是完整可编译的一页：

```json
{
  "schema": 1, "revision": 1, "title": "看清候修时间",
  "brief": {"audience":"活动组织者","goal":"决定下一期怎样记录"},
  "style":"grid","styleVersion":1,
  "sources":{"log":"现场记录.md · 第三期"},
  "facts":{"wait":{"value":22,"unit":"分钟","source":"log"}},
  "slides":[{"id":"wait-page","title":"候修中位数为 {{wait}} 分钟",
    "notes":"第三期登记至接诊的中位数是 {{wait}} 分钟。",
    "elements":[
      {"id":"title","type":"text","box":[80,90,1400,100],"text":"候修中位数","font":"display","size":42,"bold":true},
      {"id":"metric","type":"text","box":[80,240,1400,310],"text":"{{wait}} 分钟","size":88,"color":"accent"}
    ]}]
}
```

## 场景元素

| type | 必需内容 | 可选项 |
|---|---|---|
| text | text，可含换行和 `{{factId}}` | font 为 display/body/number，size、bold、align 为 left/center/right、color |
| rect、ellipse | box | fill、stroke、width（线宽磅） |
| line | box 给出起点与到终点的偏移量，支持水平、垂直与任意斜向 | color、width |
| image | path 为项目内相对图片路径 | fit 为 contain/cover，cover 时 focus 为 [0..1,0..1] |
| chart | categories、series，各数据序列提供 name 与 refs，refs 按类别引用数值事实 | chartType 为 column/bar/line，labels 控制数值标签，size 控制图表字体；每个 series 可设置 color |
| table | rows 为等长的文字行，可含事实引用，首行是表头 | size、font、color、align |

每个元素需要 id、type、box。元素 ID 在页内唯一，页 ID 在项目内唯一。文本框里用 `%PAGE%`、`%PAGES%` 表示当前逻辑页码与总页数，重排后随之更新。形状与文字可叠放。若须在讲者操作后逐步出现，给新增元素设置整数 `step: 1`、`step: 2` 等；默认 0。元素可选 `until` 表示从哪一步开始消失，例如只在第一步可见的遮挡层用 `step: 0, until: 1`。PPTX 与离线 HTML 每种状态生成一幅完整画面，按出现与退出时刻合成，讲者可停留与倒回。PDF 每页只保留最终状态。需要移位或替换整幅构图时，由 Agent 另作状态页。演示默认可编辑文本、图片、图形、表格与图表；HTML 是由同一 PPTX 渲染出的离线画面。

`facts` 的输入事实提供 `value`（文字或数值）、`source`（sources 中的键），可存 `unit`。语义单位由编排者写入呈现文字与图表名，以免重复单位。派生事实用 `{"op":"subtract","args":["first","last"],"unit":"分钟"}`，还支持 `sum`（至少两个值）、`percent`（分子／分母 × 100）。`digits` 控制派生数值的小数位上限。图表保存原生数据和可编辑工作簿，适合从记录重新出稿。

## 风格与素材

用 `styles --project-dir 项目目录` 按家族发现内置风格与项目风格。每个包的 `artDirection` 提供字体层次、图像处理和讲演节奏建议，由 Agent 按该页目的选择。颜色可引用 `paper, ink, accent, muted, line, panel` 或六位十六进制值。需要换风格的设计尽量使用语义颜色与字体角色。允许每页设置 `background`。增加项目品牌时从 `assets/styles/` 复制一个 JSON 到项目的 `styles/<id>.json`，调整 id、version、colors、fonts、family 和 direction。编译时优先取项目资源。保留客户原风格版本；需要长期复现时把使用的风格包随项目归档。原始资料路径与图像出处可放 `sources`，图片文件与项目一起交接。

## 改稿与版本

为现有项目编写补丁。例如 `{"baseRevision":1,"requestId":"shorten-heading","ops":[{"op":"set_text","slide":"wait-page","element":"title","text":"等候多久？"}]}`。使用稳定的英文 ID，不用会随翻页变化的序号定位。

| op | 其他字段 |
|---|---|
| set_fact | id、value；可用 source 记录更正出处。派生值由公式自动重算 |
| set_source | id、text，登记来源或更新来源说明 |
| set_style | style、version |
| set_text / set_notes | slide、text；set_text 另有 element |
| insert_slide | value 为完整页，at 是从 0 开始的插入位置，默认置于末尾 |
| replace_slide / move_slide / remove_slide | slide；replace_slide 还需同一 ID 的完整 value；move_slide 另有移动后的索引 at |
| lock / unlock | slide。锁定保护该页内容及其事实绑定；用户明确要求解锁后可在同一补丁继续修改 |

`inspect` 返回 revision、已解析事实和页标识。`revise` 验证整批改动才原子写回；过期版本须取得当前版本，核对改动后再提交。重试相同请求会返回原回执。项目写入与导出是独立步骤；重新导出后才交付新文件。`build` 在输出根目录下生成独立版本子目录和 manifest，保留以往导出；manifest 给出逻辑页、放映状态与实际文件名。来源材料或图片须一并保留以继续制作。
