"""Independently verify every complete chapter, original image, and local reader link."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
from datetime import datetime, timezone
from urllib.parse import urlparse

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("crawler_verify_target", ROOT / "scripts" / "tencent_crawler.py")
crawler = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crawler)

parser = argparse.ArgumentParser(description="Audit a completed Python comic archive without network requests")
parser.add_argument("--directory", default="D:/manjian-resources/644371")
parser.add_argument("--allow-partial", action="store_true")
args = parser.parse_args()
base = Path(args.directory).resolve()
meta = json.loads((base / "comic.json").read_text(encoding="utf-8"))
summary = json.loads((base / "summary.json").read_text(encoding="utf-8"))
report = {"checkedAt": datetime.now(timezone.utc).isoformat(), "comicId": meta["id"], "title": meta["title"], "directory": str(base), "passed": False, "images": 0, "bytes": 0, "chapters": [], "errors": []}
rows = {str(r["id"]): r for r in summary["chapters"]}
all_ids = [str(c["id"]) for c in meta["chapters"]]
if len(all_ids) != len(set(all_ids)):
    report["errors"].append("duplicate chapter IDs")
public = [c for c in meta["chapters"] if not c["locked"]]
report["totalChapters"] = len(all_ids)
report["publicChapters"] = len(public)
report["restrictedChapters"] = len(all_ids) - len(public)
for chapter in public:
    row = rows.get(str(chapter["id"]), {})
    if row.get("status") != "complete":
        if not args.allow_partial:
            report["errors"].append({"chapter": chapter["id"], "error": "chapter not complete"})
        continue
    try:
        folder = (base / row["folder"]).resolve()
        if not folder.is_relative_to(base):
            raise ValueError("chapter directory escapes archive")
        manifest = json.loads((folder / "chapter.json").read_text(encoding="utf-8"))
        assert manifest["comicId"] == meta["id"] and manifest["chapterId"] == chapter["id"]
        assert manifest["status"] == "complete"
        images = manifest["images"]
        assert images and len(images) == manifest["expectedImages"] == row["imageCount"]
        assert [i["index"] for i in images] == list(range(1, len(images)+1))
        assert len({i["url"] for i in images}) == len(images)
        html = (folder / "index.html").read_text(encoding="utf-8")
        total = 0
        for image in images:
            assert image["status"] == "complete"
            assert Path(image["file"]).name == image["file"]
            parsed = urlparse(image["url"])
            assert parsed.scheme == "https" and parsed.hostname.endswith(".acimg.cn") and "/manhua_detail/" in parsed.path
            file = (folder / image["file"]).resolve()
            assert file.is_relative_to(folder)
            actual = crawler.verify_image(file, image["sha256"])
            assert all(actual[key] == image[key] for key in ["bytes", "width", "height", "format"])
            assert image["file"] in html
            total += actual["bytes"]
        assert total == row["bytes"]
        report["images"] += len(images)
        report["bytes"] += total
        report["chapters"].append({"id": chapter["id"], "index": chapter["index"], "images": len(images), "bytes": total})
    except Exception as error:
        report["errors"].append({"chapter": chapter["id"], "error": str(error), "type": type(error).__name__})
cover = summary.get("coverFile")
if cover:
    try:
        assert Path(cover).name == cover
        report["cover"] = crawler.verify_image(base / cover)
    except Exception as error:
        report["errors"].append({"cover": cover, "error": str(error)})
try:
    index = crawler.lxml_html.fromstring((base / "index.html").read_text(encoding="utf-8"))
    links = index.xpath("//li/a/@href")
    assert len(links) == len(meta["chapters"])
    for chapter, link in zip(meta["chapters"], links):
        row = rows.get(str(chapter["id"]), {})
        expected = row["folder"] + "/index.html" if row.get("status") == "complete" and row.get("folder") else chapter["url"]
        assert link == expected
    report["directoryLinks"] = len(links)
    assert len(report["chapters"]) == summary["completedChapters"]
    assert report["images"] == summary["downloadedImages"]
    assert report["bytes"] == summary["downloadedBytes"]
except Exception as error:
    report["errors"].append({"error": "summary mismatch", "detail": str(error)})
report["completedChapters"] = len(report["chapters"])
report["passed"] = not report["errors"]
report["fullPublicArchive"] = report["passed"] and len(public) == report["completedChapters"]
crawler.atomic_json(base / "verification.json", report)
crawler.atomic_json(ROOT / "artifacts" / "crawler-verification.json", report)
print(json.dumps({k: v for k, v in report.items() if k != "chapters"}, ensure_ascii=False, indent=2))
raise SystemExit(0 if report["passed"] else 1)
