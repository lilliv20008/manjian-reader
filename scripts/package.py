import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts"
OUT.mkdir(exist_ok=True)
MAIN_FILES = {"package.json", "package-lock.json", "server.mjs", "start.cmd", "README.md", "PLAN.md", "THIRD_PARTY_NOTICES.md", "requirements-crawler.txt", "crawl-python.cmd", "CRAWLER.md"}
FOLDERS = {"public", "src", "tests", "scripts"}
REPORTS = {"verification.json", "extended-verification.json", "portable-verification.json", "local-verification.json", "crawler-verification.json", "file-reader-verification.json", "python-package-verification.json"}

def project_files():
    for item in sorted(ROOT.rglob("*")):
        if not item.is_file():
            continue
        relative = item.relative_to(ROOT)
        first = relative.parts[0]
        if len(relative.parts) == 1 and item.name in MAIN_FILES:
            yield item, relative
        elif first in FOLDERS and "__pycache__" not in relative.parts:
            yield item, relative
        elif relative.as_posix() in {"data/seed-catalog.json", "data/library-config.json"}:
            yield item, relative
        elif first == "artifacts" and item.name in REPORTS:
            yield item, relative

base = list(project_files())
results = []
for portable in [False, True]:
    name = "manjian-windows-portable.zip" if portable else "manjian-source.zip"
    target = OUT / name
    files = list(base)
    if portable:
        for folder in ["node_modules", "runtime"]:
            files.extend((p, p.relative_to(ROOT)) for p in sorted((ROOT / folder).rglob("*")) if p.is_file())
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=6) as archive:
        for file, relative in files:
            archive.write(file, "manhua-reader/" + relative.as_posix())
    with ZipFile(target) as archive:
        broken = archive.testzip()
        if broken:
            raise RuntimeError("Invalid ZIP entry: " + broken)
        names = archive.namelist()
        assert "manhua-reader/public/app.js" in names
        assert "manhua-reader/start.cmd" in names
        for required in ["scripts/tencent_crawler.py", "requirements-crawler.txt", "crawl-python.cmd", "CRAWLER.md", "src/local-library.mjs", "data/library-config.json"]:
            assert "manhua-reader/" + required in names
        assert "manhua-reader/public/icon-192.png" in names
        assert not any("image-cache" in name or "source-cache" in name for name in names)
        if portable:
            assert "manhua-reader/runtime/node.exe" in names
            assert "manhua-reader/runtime/LICENSE" in names
            assert "manhua-reader/node_modules/express/package.json" in names
    digest = hashlib.file_digest(target.open("rb"), "sha256").hexdigest()
    results.append({"file": name, "bytes": target.stat().st_size, "files": len(files), "sha256": digest})
python_names = {"CRAWLER.md", "requirements-crawler.txt", "crawl-python.cmd", "scripts/tencent_crawler.py", "scripts/verify-crawler.py", "tests/test_tencent_crawler.py", "tests/test_crawler_resume.py", "tests/test_crawler_network.py"}
python_files = [(file, relative) for file, relative in base if relative.as_posix() in python_names]
assert len(python_files) == len(python_names)
target = OUT / "manjian-python-crawler.zip"
with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=6) as archive:
    for file, relative in python_files:
        archive.write(file, "manhua-reader/" + relative.as_posix())
with ZipFile(target) as archive:
    assert archive.testzip() is None
digest = hashlib.file_digest(target.open("rb"), "sha256").hexdigest()
results.append({"file": target.name, "bytes": target.stat().st_size, "files": len(python_files), "sha256": digest})
(OUT / "packages.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
print(json.dumps(results, indent=2))
