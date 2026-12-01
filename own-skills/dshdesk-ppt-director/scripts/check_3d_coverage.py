"""Count distinct professional display methods in a 3D course's plan or delivery record."""

import argparse
import hashlib
import json
import sys
from pathlib import Path


CATALOG = Path(__file__).resolve().parents[1] / "references" / "professional-3d-methods.json"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def has_text(value):
    return isinstance(value, str) and bool(value.strip())


def entry_digest(path):
    if path.suffix.lower() not in {".htm", ".html"} or not path.is_file() or path.stat().st_size == 0:
        raise ValueError("--html 需要可读取的非空 HTML 放映文件")
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def required_count(record, total):
    if "user_target" not in record:
        return (total * 80 + 99) // 100
    target = record["user_target"]
    if not isinstance(target, dict) or not has_text(target.get("instruction")):
        raise ValueError("user_target 需附本次用户明确调整覆盖目标的原话")
    minimum = target.get("minimum")
    if type(minimum) is not int or not 0 <= minimum <= total:
        raise ValueError(f"user_target.minimum 应为 0 到 {total} 之间的整数")
    return minimum


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["plan", "delivery"])
    parser.add_argument("record", type=Path, help="制作项目的展示方式清单")
    parser.add_argument("--html", type=Path, help="本次验收实际打开的 HTML 入口")
    args = parser.parse_args()
    delivery = args.stage == "delivery"
    if delivery and not args.html:
        parser.error("delivery 需要 --html")
    catalog = read_json(CATALOG)
    record = read_json(args.record)
    if not isinstance(record, dict) or not isinstance(record.get("uses"), list):
        raise ValueError("清单须包含 uses 数组")
    minimum = required_count(record, len(catalog))
    if delivery:
        if record.get("html_sha256") != entry_digest(args.html):
            raise ValueError("验收记录与当前 HTML 入口不匹配，请用当前交付版复核")
    counted = set()
    pending = []
    for index, use in enumerate(record["uses"], 1):
        if not isinstance(use, dict):
            raise ValueError(f"uses 第 {index} 项应为对象")
        method = use.get("id")
        if not has_text(method) or method not in catalog:
            raise ValueError(f"uses 第 {index} 项使用了目录外的 id：{method!r}")
        if not all(has_text(use.get(key)) for key in ("scene", "cue", "visible")):
            raise ValueError(f"uses 第 {index} 项需写明 scene、cue 和 visible")
        if delivery:
            if not all(has_text(use.get(key)) for key in ("observed", "evidence")):
                pending.append({"id": method, "scene": use["scene"], "reason": "缺少实测现象或留证文件"})
                continue
            evidence = (args.record.parent / use["evidence"]).resolve()
            if (evidence in (args.record.resolve(), args.html.resolve())
                    or not evidence.is_file() or evidence.stat().st_size == 0):
                pending.append({"id": method, "scene": use["scene"], "reason": "缺少独立的非空实测记录"})
                continue
        counted.add(method)
    result = {
        "stage": args.stage, "passed": len(counted) >= minimum,
        "covered": len(counted), "total": len(catalog), "required": minimum,
        "percent": round(100 * len(counted) / len(catalog), 2),
        "counted": [key for key in catalog if key in counted],
        "missing": [key for key in catalog if key not in counted], "pending": pending,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as exc:
        sys.exit(f"展示方式覆盖检查失败：{exc}")
