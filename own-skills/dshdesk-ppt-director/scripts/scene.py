"""Load the authored scene and resolve shared facts, style tokens and media."""

import json
import math
import re
from pathlib import Path

CANVAS = (1600, 900)
STYLE_ROOT = Path(__file__).resolve().parents[1] / "assets" / "styles"
IDENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]*")
REF = re.compile(r"\{\{([A-Za-z0-9_.-]+)\}\}")
HEX = re.compile(r"[0-9a-fA-F]{6}")
TYPES = {"text", "rect", "ellipse", "line", "image", "chart", "table"}


class SceneError(ValueError):
    pass


def demand(test, message):
    if not test:
        raise SceneError(message)


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def finite(n):
    return type(n) in (float, int) and math.isfinite(n)


def check_id(value, what):
    demand(
        isinstance(value, str) and IDENT.fullmatch(value),
        f"{what} 需要稳定 ID（字母、数字、点、横线或下划线）",
    )


def unique_ids(items, what):
    demand(isinstance(items, list) and items, f"{what} 不能为空")
    ids = set()
    for item in items:
        demand(isinstance(item, dict), f"{what} 元素需为对象")
        key = item.get("id")
        check_id(key, what)
        demand(key not in ids, f"{what} ID 重复：{key}")
        ids.add(key)


def load_style(doc, root):
    key = doc.get("style", "grid")
    check_id(key, "风格")
    custom = root / "styles" / (key + ".json")
    path = custom if custom.is_file() else STYLE_ROOT / (key + ".json")
    demand(path.is_file(), f"找不到风格 {key}")
    style = read(path)
    demand(
        style.get("id") == key and style.get("version") == doc.get("styleVersion", 1),
        f"风格 ID 或版本不匹配：{key}",
    )
    for token in ("paper", "ink", "accent", "muted", "line", "panel"):
        demand(HEX.fullmatch(style["colors"].get(token, "")), f"调色缺失或无效：{token}")
    for role in ("display", "body", "number"):
        demand(bool(style["fonts"].get(role)), f"字体角色缺失：{role}")
    return style


class Scene:
    def __init__(self, doc, root):
        self.doc, self.root = doc, Path(root)
        demand(
            doc.get("schema") == 1 and type(doc.get("revision")) is int and doc["revision"] > 0,
            "需要 schema: 1 和正整数 revision",
        )
        demand(isinstance(doc.get("title"), str) and doc["title"].strip(), "需要演示标题")
        self.style = load_style(doc, self.root)
        self.values = {}
        for key in doc.get("facts", {}):
            check_id(key, "事实")
            self.resolve(key, ())
        unique_ids(doc.get("slides"), "逻辑页")
        for slide in doc["slides"]:
            unique_ids(slide.get("elements"), f"页 {slide['id']} 的对象")
            demand(isinstance(slide.get("locked", False), bool), "locked 应为布尔值")
            self.fill(slide.get("notes", ""))
            self.fill(slide.get("title", ""))
            self.color(slide.get("background", "paper"))
            for element in slide["elements"]:
                self.check_element(slide["id"], element)

    def resolve(self, key, chain):
        if key in self.values:
            return self.values[key]
        facts = self.doc.get("facts", {})
        demand(key in facts, f"不存在的事实：{key}")
        demand(key not in chain, "事实存在循环：" + " → ".join((*chain, key)))
        fact = facts[key]
        if "op" not in fact:
            value = fact.get("value")
            demand(finite(value) or isinstance(value, str), f"事实 {key} 需要文字或有限数值")
            sources = self.doc.get("sources", {})
            demand(
                fact.get("source") in sources
                and isinstance(sources[fact["source"]], str)
                and sources[fact["source"]].strip(),
                f"事实 {key} 缺少来源",
            )
        else:
            op, operands = fact["op"], fact.get("args", [])
            demand(
                op in ("subtract", "sum", "percent")
                and isinstance(operands, list)
                and len(operands) >= 2,
                f"无效公式 {key}",
            )
            vals = [self.resolve(k, (*chain, key)) for k in operands]
            demand(all(finite(n) for n in vals), f"公式 {key} 引用了非数值")
            if op == "sum":
                value = sum(vals)
            else:
                demand(len(vals) == 2, f"{key} 需要两个操作数")
                if op == "subtract":
                    value = vals[0] - vals[1]
                else:
                    demand(vals[1] != 0, f"{key} 的分母为零")
                    value = 100 * vals[0] / vals[1]
            digits = fact.get("digits", 2)
            demand(type(digits) is int and 0 <= digits <= 10, f"{key} 的 digits 无效")
            value = round(value, digits)
            demand(finite(value), f"公式 {key} 产生非有限数值")
        self.values[key] = value
        return value

    def fill(self, text):
        demand(isinstance(text, str), "文字必须是字符串")

        def value(match):
            v = self.resolve(match[1], ())
            return str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)

        result = REF.sub(value, text)
        demand("{{" not in result and "}}" not in result, f"无效事实引用：{text}")
        return result

    def color(self, value):
        value = self.style["colors"].get(value, value)
        demand(isinstance(value, str) and HEX.fullmatch(value), f"无效颜色：{value}")
        return value.upper()

    def image(self, el):
        name = el.get("path", "")
        demand(
            isinstance(name, str) and bool(name) and not Path(name).is_absolute(),
            "图片路径须相对于项目目录",
        )
        root = self.root.resolve()
        path = (root / name).resolve()
        demand(path.is_relative_to(root) and path.is_file(), f"图片不存在或超出项目：{name}")
        return path

    def check_element(self, slide_id, el):
        tag = f"{slide_id}/{el['id']}"
        kind, box = el.get("type"), el.get("box", [])
        demand(kind in TYPES, f"{tag} 类型无效：{kind}")
        demand(
            isinstance(box, list) and len(box) == 4 and all(finite(n) for n in box),
            f"{tag} 需要 [x,y,w,h]",
        )
        x, y, w, h = box
        demand(
            all(
                0 <= px <= CANVAS[0] + 0.001 and 0 <= py <= CANVAS[1] + 0.001
                for px, py in ((x, y), (x + w, y + h))
            ),
            f"{tag} 超出画布",
        )
        demand((w != 0 or h != 0) if kind == "line" else (w > 0 and h > 0), f"{tag} 尺寸无效")
        step = el.get("step", 0)
        demand(type(step) is int and step >= 0, f"{tag} step 需为非负整数")
        if "until" in el:
            demand(type(el["until"]) is int and el["until"] > step, f"{tag} until 需要大于起始 step")
        for k in ("fill", "color", "stroke"):
            if k in el:
                self.color(el[k])
        if "size" in el:
            demand(finite(el["size"]) and el["size"] > 0, f"{tag} 字号必须大于零")
        if "width" in el:
            demand(finite(el["width"]) and el["width"] > 0, f"{tag} 线宽必须大于零")
        if kind == "text":
            self.fill(el["text"])
            demand(
                el.get("font", "body") in self.style["fonts"]
                and el.get("align", "left") in ("left", "center", "right"),
                f"{tag} 字体或对齐方式无效",
            )
        elif kind == "image":
            self.image(el)
            demand(el.get("fit", "contain") in ("cover", "contain"), f"{tag} 图片 fit 无效")
            focus = el.get("focus", [0.5, 0.5])
            demand(
                isinstance(focus, list)
                and len(focus) == 2
                and all(finite(v) and 0 <= v <= 1 for v in focus),
                f"{tag} 焦点无效",
            )
        elif kind == "chart":
            cats, series = el.get("categories"), el.get("series")
            demand(el.get("chartType", "column") in ("column", "bar", "line"), f"{tag} 图表类型无效")
            demand(
                isinstance(cats, list) and cats and isinstance(series, list) and series,
                f"{tag} 图表缺数据",
            )
            for label in cats:
                self.fill(label)
            for s in series:
                self.fill(s["name"])
                demand(len(s["refs"]) == len(cats), f"{tag} 每个类别需要一个数值")
                demand(
                    all(finite(self.resolve(k, ())) for k in s["refs"]), f"{tag} 图表只能使用数值事实"
                )
                self.color(s.get("color", "accent"))
        elif kind == "table":
            rows = el.get("rows")
            demand(
                isinstance(rows, list) and rows and isinstance(rows[0], list) and rows[0],
                f"{tag} 空表格",
            )
            for row in rows:
                demand(isinstance(row, list) and len(row) == len(rows[0]), f"{tag} 表格列数不符")
                for cell in row:
                    self.fill(cell)

    def states(self, slide, stepped=True):
        steps = {0}
        for el in slide["elements"]:
            steps.add(el.get("step", 0))
            if "until" in el:
                steps.add(el["until"])
        return sorted(steps) if stepped else [max(steps)]
