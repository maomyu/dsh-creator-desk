"""Translate free-positioned scene elements into native PowerPoint objects."""

from PIL import Image
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION, XL_TICK_LABEL_POSITION
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Inches, Pt
from scene import CANVAS


def coord(n):
    return Inches(n / 120)


def rgb(scene, name):
    return RGBColor.from_string(scene.color(name))


def solid(fill, color):
    fill.solid()
    fill.fore_color.rgb = color


def set_font(font, name, size, color, bold=False):
    font.name = name
    font.size = Pt(size)
    font.bold = bold
    font.color.rgb = color
    # PowerPoint selects East Asian glyphs separately from the Latin typeface.
    props = font._rPr
    east = props.find(qn("a:ea"))
    if east is None:
        east = OxmlElement("a:ea")
        props.append(east)
    east.set("typeface", name)


def write_text(frame, text, el, scene):
    frame.clear()
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.word_wrap = True
    frame.vertical_anchor = MSO_ANCHOR.MIDDLE
    frame.text = text
    font = scene.style["fonts"][el.get("font", "body")]
    align = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT}
    for p in frame.paragraphs:
        p.alignment = align[el.get("align", "left")]
        p.space_before = p.space_after = Pt(0)
        for run in p.runs:
            set_font(
                run.font,
                font,
                el.get("size", 24),
                rgb(scene, el.get("color", "ink")),
                el.get("bold", False),
            )


def picture(slide, el, scene):
    path = scene.image(el)
    x, y, w, h = el["box"]
    with Image.open(path) as im:
        iw, ih = im.size
    if el.get("fit", "contain") == "contain":
        scale = min(w / iw, h / ih)
        nw, nh = iw * scale, ih * scale
        return slide.shapes.add_picture(
            str(path), coord(x + (w - nw) / 2), coord(y + (h - nh) / 2), coord(nw), coord(nh)
        )
    shape = slide.shapes.add_picture(str(path), coord(x), coord(y), coord(w), coord(h))
    fx, fy = el.get("focus", [0.5, 0.5])
    dx = max(0, 1 - (w / h) / (iw / ih))
    dy = max(0, 1 - (iw / ih) / (w / h))
    shape.crop_left, shape.crop_right = dx * fx, dx * (1 - fx)
    shape.crop_top, shape.crop_bottom = dy * fy, dy * (1 - fy)
    return shape


def chart_shape(slide, el, scene, bounds):
    types = {
        "column": XL_CHART_TYPE.COLUMN_CLUSTERED,
        "bar": XL_CHART_TYPE.BAR_CLUSTERED,
        "line": XL_CHART_TYPE.LINE,
    }
    data = CategoryChartData()
    data.categories = [scene.fill(k) for k in el["categories"]]
    for s in el["series"]:
        data.add_series(scene.fill(s["name"]), [scene.values[k] for k in s["refs"]])
    kind = el.get("chartType", "column")
    shape = slide.shapes.add_chart(types[kind], *bounds, data)
    chart = shape.chart
    chart.has_title = False
    area = OxmlElement("c:spPr")
    area.append(OxmlElement("a:noFill"))
    outline = OxmlElement("a:ln")
    outline.append(OxmlElement("a:noFill"))
    area.append(outline)
    chart.element.find(qn("c:chart")).addnext(area)
    set_font(chart.font, scene.style["fonts"]["body"], el.get("size", 14), rgb(scene, "ink"))
    chart.has_legend = len(el["series"]) > 1
    if chart.has_legend:
        chart.legend.position = XL_LEGEND_POSITION.BOTTOM
        chart.legend.include_in_layout = False
    if all(scene.values[k] >= 0 for s in el["series"] for k in s["refs"]):
        chart.value_axis.minimum_scale = 0.0
    cat, val = chart.category_axis, chart.value_axis
    for axis in (cat, val):
        axis.format.line.color.rgb = rgb(scene, "line")
        axis.tick_label_position = XL_TICK_LABEL_POSITION.LOW
        set_font(
            axis.tick_labels.font, scene.style["fonts"]["body"], el.get("size", 14), rgb(scene, "muted")
        )
    val.has_major_gridlines = True
    val.major_gridlines.format.line.color.rgb = rgb(scene, "line")
    for series, s in zip(chart.series, el["series"]):
        color = rgb(scene, s.get("color", "accent"))
        if kind == "line":
            series.format.line.color.rgb = color
            series.format.line.width = Pt(2.5)
        else:
            solid(series.format.fill, color)
            series.format.line.fill.background()
    plot = chart.plots[0]
    if el.get("labels", True):
        plot.has_data_labels = True
        plot.data_labels.show_value = True
        set_font(
            plot.data_labels.font,
            scene.style["fonts"]["number"],
            el.get("size", 14),
            rgb(scene, "ink"),
            True,
        )
    return shape


def element(slide, el, scene, page_number):
    kind = el["type"]
    x, y, w, h = el["box"]
    bounds = tuple(coord(n) for n in (x, y, w, h))
    if kind == "text":
        shape = slide.shapes.add_textbox(*bounds)
        text = (
            el["text"]
            .replace("%PAGE%", str(page_number))
            .replace("%PAGES%", str(len(scene.doc["slides"])))
        )
        write_text(shape.text_frame, scene.fill(text), el, scene)
    elif kind in ("rect", "ellipse"):
        shape = slide.shapes.add_shape(
            MSO_SHAPE.RECTANGLE if kind == "rect" else MSO_SHAPE.OVAL, *bounds
        )
        solid(shape.fill, rgb(scene, el.get("fill", "panel")))
        if "stroke" in el:
            shape.line.color.rgb = rgb(scene, el["stroke"])
            shape.line.width = Pt(el.get("width", 1))
        else:
            shape.line.fill.background()
    elif kind == "line":
        shape = slide.shapes.add_connector(
            MSO_CONNECTOR.STRAIGHT, coord(x), coord(y), coord(x + w), coord(y + h)
        )
        shape.line.color.rgb = rgb(scene, el.get("color", "line"))
        shape.line.width = Pt(el.get("width", 1))
    elif kind == "image":
        shape = picture(slide, el, scene)
    elif kind == "chart":
        shape = chart_shape(slide, el, scene, bounds)
    else:
        rows = el["rows"]
        shape = slide.shapes.add_table(len(rows), len(rows[0]), *bounds)
        for i, row in enumerate(rows):
            for j, value in enumerate(row):
                cell = shape.table.cell(i, j)
                solid(cell.fill, rgb(scene, "line" if i == 0 else "panel"))
                write_text(cell.text_frame, scene.fill(value), dict(el, bold=(i == 0)), scene)
                cell.margin_left = cell.margin_right = Pt(6)
    if kind in ("rect", "ellipse", "line"):
        shape.shadow.inherit = False
    shape.name = el["id"]


def write_pptx(scene, path, stepped=True):
    prs = Presentation()
    prs.slide_width, prs.slide_height = (coord(n) for n in CANVAS)
    prs.core_properties.title = scene.doc["title"]
    prs.core_properties.subject = scene.doc.get("brief", {}).get("goal", "")
    prs.core_properties.author = "展页"
    mapping = []
    for page_number, pg in enumerate(scene.doc["slides"], start=1):
        for step in scene.states(pg, stepped):
            slide = prs.slides.add_slide(prs.slide_layouts[6])
            solid(slide.background.fill, rgb(scene, pg.get("background", "paper")))
            for el in pg["elements"]:
                if el.get("step", 0) <= step and ("until" not in el or step < el["until"]):
                    element(slide, el, scene, page_number)
            slide.notes_slide.notes_text_frame.text = scene.fill(pg.get("notes", ""))
            mapping.append({"page": len(mapping) + 1, "slide": pg["id"], "step": step})
    prs.save(path)
    return mapping
