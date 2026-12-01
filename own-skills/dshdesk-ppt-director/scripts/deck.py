#!/usr/bin/env python3
"""Inspect, revise, or render a presentation project. Paths are relative to project.json."""

import argparse
import base64
import contextlib
import hashlib
import html
import json
import os
import shutil
import subprocess
import sys
import tempfile
from copy import deepcopy
from pathlib import Path

sys.dont_write_bytecode = True
from scene import STYLE_ROOT, Scene, SceneError, demand, read


def digest(data):
    return hashlib.sha256(data).hexdigest()


def serialize(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()


@contextlib.contextmanager
def locked(path):
    """OS lock is released by the kernel when a writer exits."""
    with path.open("a+b") as f:
        if os.name == "nt":
            import msvcrt

            if not f.tell():
                f.write(b"0")
                f.flush()
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(f, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(f, fcntl.LOCK_UN)


def atomic_write(path, data):
    fd, name = tempfile.mkstemp(prefix=".write-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def slide_signature(scene, pg):
    def expand(value):
        if isinstance(value, str):
            return scene.fill(value)
        if isinstance(value, list):
            return [expand(v) for v in value]
        if isinstance(value, dict):
            out = {k: expand(v) for k, v in value.items() if k != "locked"}
            if "refs" in value and isinstance(value["refs"], list):
                out["_values"] = [scene.values[k] for k in value["refs"]]
            return out
        return value

    return expand(pg)


def revise(project, patchfile):
    patch = read(patchfile)
    request = patch.get("requestId")
    demand(isinstance(request, str) and request.strip() and len(request) <= 160, "补丁需要 requestId")
    ops = patch.get("ops")
    demand(isinstance(ops, list) and ops, "补丁需要非空 ops")
    stamp = digest(serialize(patch))
    with locked(project.with_name("." + project.name + ".lock")):
        old = read(project)
        before = Scene(old, project.parent)
        receipts = old.get("applied", {})
        if request in receipts:
            receipt = receipts[request]
            demand(receipt["digest"] == stamp, "requestId 已被不同补丁使用")
            return {
                "revision": receipt["revision"],
                "affectedSlides": receipt.get("affectedSlides", []),
                "replayed": True,
                "currentRevision": old["revision"],
            }
        demand(
            patch.get("baseRevision") == old["revision"],
            f"版本冲突；当前 revision 为 {old['revision']}",
        )
        doc = deepcopy(old)
        for op in ops:
            key = op["op"]
            if key == "set_fact":
                fact = doc["facts"][op["id"]]
                demand("op" not in fact, "派生事实请修改其来源值")
                fact["value"] = op["value"]
                if "source" in op:
                    fact["source"] = op["source"]
            elif key == "set_style":
                doc["style"], doc["styleVersion"] = op["style"], op.get("version", 1)
            elif key == "set_source":
                doc.setdefault("sources", {})[op["id"]] = op["text"]
            elif key == "insert_slide":
                index = op.get("at", len(doc["slides"]))
                demand(
                    type(index) is int and 0 <= index <= len(doc["slides"]), "at 为从 0 开始的插入位置"
                )
                doc["slides"].insert(index, op["value"])
            else:
                pg = next((p for p in doc["slides"] if p["id"] == op.get("slide")), None)
                demand(pg is not None, "找不到指定页：" + str(op.get("slide")))
                if key in ("lock", "unlock"):
                    pg["locked"] = key == "lock"
                    continue
                demand(not pg.get("locked"), "页面已锁定：" + pg["id"])
                if key == "set_text":
                    el = next(
                        (
                            e
                            for e in pg["elements"]
                            if e["id"] == op.get("element") and e["type"] == "text"
                        ),
                        None,
                    )
                    demand(el is not None, "找不到指定文本对象")
                    el["text"] = op["text"]
                elif key == "set_notes":
                    pg["notes"] = op["text"]
                elif key == "replace_slide":
                    demand(op["value"]["id"] == pg["id"], "替换页时需保留稳定 ID")
                    doc["slides"][doc["slides"].index(pg)] = op["value"]
                elif key == "move_slide":
                    index = op["at"]
                    demand(type(index) is int and 0 <= index < len(doc["slides"]), "目标页位置无效")
                    doc["slides"].remove(pg)
                    doc["slides"].insert(index, pg)
                elif key == "remove_slide":
                    doc["slides"].remove(pg)
                else:
                    raise SceneError("未知操作：" + str(key))
        after = Scene(doc, project.parent)
        old_pages = {p["id"]: slide_signature(before, p) for p in old["slides"]}
        new_pages = {p["id"]: slide_signature(after, p) for p in doc["slides"]}
        moved = {op["slide"] for op in ops if op["op"] == "move_slide"}
        affected = [
            key
            for key in dict.fromkeys([*new_pages, *old_pages])
            if key in moved or old_pages.get(key) != new_pages.get(key) or before.style != after.style
        ]
        unlocked = {op["slide"] for op in ops if op["op"] == "unlock"}
        for pg in old["slides"]:
            if pg.get("locked") and pg["id"] not in unlocked:
                demand(old_pages[pg["id"]] == new_pages.get(pg["id"]), "修改影响锁定页：" + pg["id"])
        doc["revision"] += 1
        doc.setdefault("applied", {})[request] = {
            "digest": stamp,
            "revision": doc["revision"],
            "affectedSlides": affected,
        }
        atomic_write(project, serialize(doc))
        return {"revision": doc["revision"], "requestId": request, "affectedSlides": affected}


def find_office():
    # macOS runtime shims can lack access to native CJK fonts even on a font-rich host.
    entries = [
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        shutil.which("soffice"),
        shutil.which("libreoffice"),
    ]
    return next((str(x) for x in entries if x and Path(x).is_file()), None)


def as_pdf(src, directory, profile):
    office = find_office()
    demand(office, "PDF 或 HTML 交付需要 LibreOffice；请安装后重试")
    directory.mkdir(exist_ok=True)
    run = subprocess.run(
        [
            office,
            "-env:UserInstallation=" + profile.resolve().as_uri(),
            "--headless",
            "--convert-to",
            "pdf",
            "--outdir",
            str(directory),
            str(src),
        ],
        check=False,
        capture_output=True,
        text=True,
        timeout=180,
    )
    result = directory / (src.stem + ".pdf")
    demand(
        run.returncode == 0 and result.is_file(),
        "LibreOffice 导出失败：" + (run.stderr or run.stdout).strip(),
    )
    return result


def as_html(pdf, title, folder, logical, mapping):
    cmd = shutil.which("pdftoppm")
    demand(cmd, "离线 HTML 交付需要 Poppler 的 pdftoppm")
    subprocess.run(
        [cmd, "-jpeg", "-r", "102", "-jpegopt", "quality=85", str(pdf), str(folder / "page")],
        capture_output=True,
        check=True,
        timeout=180,
    )
    images = sorted(folder.glob("page-*.jpg"), key=lambda p: int(p.stem.split("-")[-1]))
    demand(len(images) == len(mapping), "放映画面与页映射数不符")
    text_map = {s["id"]: s["title"] for s in logical}
    frames = []
    for image, m in zip(images, mapping):
        alt = html.escape(text_map[m["slide"]], quote=True)
        data = base64.b64encode(image.read_bytes()).decode()
        frames.append(
            f'<img alt="{alt}" {"hidden" if frames else ""} src="data:image/jpeg;base64,{data}">'
        )
    return (
        "<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>"
        + html.escape(title)
        + "</title><style>*{box-sizing:border-box}body{margin:0;background:#161b18;color:white;font:14px system-ui}main{height:94vh;display:grid;place-items:center}img{width:100%;height:100%;max-height:94vh;object-fit:contain}footer{text-align:center}[hidden]{display:none}</style><main>"
        + "".join(frames)
        + "</main><footer><output aria-live=polite></output>　方向键翻页 · 触屏左右滑动</footer><script>const f=[...document.images];let i=0,x=0;function go(n){f[i].hidden=true;i=Math.max(0,Math.min(f.length-1,n));f[i].hidden=false;document.querySelector('output').textContent=(i+1)+' / '+f.length}document.onkeydown=e=>{if(e.key==='ArrowLeft')go(i-1);if([' ','ArrowRight','Enter'].includes(e.key)){e.preventDefault();go(i+1)}};document.ontouchstart=e=>{x=e.touches[0].clientX};document.ontouchend=e=>{const d=e.changedTouches[0].clientX-x;if(Math.abs(d)>30)go(i+(d<0?1:-1))};go(0)</script></html>"
    )


def build(project, out, formats):
    from render import write_pptx

    doc = read(project)
    scene = Scene(doc, project.parent)
    requested = set(formats.split(","))
    demand(requested and requested <= {"pptx", "pdf", "html"}, "formats 只接受 pptx,pdf,html")
    logical = [{"id": s["id"], "title": scene.fill(s.get("title", ""))} for s in doc["slides"]]
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out, prefix=".render-") as tmp:
        work = Path(tmp)
        delivery = work / "ready"
        delivery.mkdir()
        pptx = work / "presentation.pptx"
        mapping = write_pptx(scene, pptx, stepped=True)
        static_pdf = None
        if "pdf" in requested:
            static = pptx
            if len(mapping) != len(logical):
                static = work / "handout.pptx"
                write_pptx(scene, static, stepped=False)
            static_pdf = as_pdf(static, work / "pdf", work / "office")
            shutil.copyfile(static_pdf, delivery / "presentation.pdf")
        if "html" in requested:
            states_pdf = (
                static_pdf
                if static_pdf and len(mapping) == len(logical)
                else as_pdf(pptx, work / "states", work / "office")
            )
            (delivery / "presentation.html").write_text(
                as_html(states_pdf, doc["title"], work, logical, mapping), encoding="utf-8"
            )
        if "pptx" in requested:
            shutil.copyfile(pptx, delivery / "presentation.pptx")
        manifest = {
            "revision": doc["revision"],
            "title": doc["title"],
            "logicalPages": logical,
            "presentationStates": mapping,
            "files": sorted(p.name for p in delivery.iterdir()),
        }
        (delivery / "manifest.json").write_bytes(serialize(manifest))
        # Publish the complete set together; parallel runs have independent destinations.
        final = out / ("r" + str(doc["revision"]) + "-" + work.name.removeprefix(".render-"))
        delivery.rename(final)
    return {"directory": str(final.resolve()), **manifest}


def main():
    args = argparse.ArgumentParser(description=__doc__)
    commands = args.add_subparsers(dest="command", required=True)
    styles = commands.add_parser("styles")
    styles.add_argument("--project-dir", type=Path, help="同时列出项目 styles/ 中的风格")
    for name in ("inspect", "build", "revise"):
        command = commands.add_parser(name)
        command.add_argument("project", type=Path)
        if name == "build":
            command.add_argument("--out", required=True, type=Path)
            command.add_argument("--formats", default="pptx")
        if name == "revise":
            command.add_argument("patch", type=Path)
    a = args.parse_args()
    if a.command == "styles":
        packs = {p.stem: p for p in STYLE_ROOT.glob("*.json")}
        if a.project_dir:
            packs.update((p.stem, p) for p in (a.project_dir / "styles").glob("*.json"))
        fields = ("id", "name", "family", "version", "direction", "artDirection")
        result = [{k: s[k] for k in fields if k in s} for s in (read(p) for p in packs.values())]
        return sorted(result, key=lambda s: (s["family"], s["id"]))
    if a.command == "revise":
        return revise(a.project.resolve(), a.patch)
    if a.command == "build":
        return build(a.project.resolve(), a.out.resolve(), a.formats)
    scene = Scene(read(a.project), a.project.parent)
    return {
        "title": scene.doc["title"],
        "revision": scene.doc["revision"],
        "facts": scene.values,
        "slides": [
            {
                "id": s["id"],
                "title": scene.fill(s.get("title", "")),
                "locked": bool(s.get("locked")),
                "steps": scene.states(s),
            }
            for s in scene.doc["slides"]
        ],
    }


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=False, indent=2))
    except (ValueError, KeyError, TypeError, ImportError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"展页：{exc}")
