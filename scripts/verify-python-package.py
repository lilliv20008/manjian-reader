"""Verify the separately extracted Python crawler with existing dependencies."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
root = Path(__file__).resolve().parents[1]
archive = root / "artifacts" / "manjian-python-crawler.zip"
report = {"archive": archive.name, "passed": False}
with tempfile.TemporaryDirectory(prefix="manjian-python-verify-") as temporary:
    with ZipFile(archive) as package:
        assert package.testzip() is None
        package.extractall(temporary)
        report["files"] = len(package.namelist())
    app = Path(temporary) / "manhua-reader"
    env = dict(os.environ, PYTHONUTF8="1", PYTHONPATH=str(root / ".python-deps") + os.pathsep + os.environ.get("PYTHONPATH", ""))
    for command in ([sys.executable, "scripts/tencent_crawler.py", "--help"], [sys.executable, "scripts/verify-crawler.py", "--help"], [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py", "-v"]):
        result = subprocess.run(command, cwd=app, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=45)
        if result.returncode:
            raise RuntimeError(result.stdout + result.stderr)
        if "unittest" in command:
            report["unitTests"] = result.stderr
            if "Ran 23 tests" not in result.stderr or "OK" not in result.stderr:
                raise AssertionError("Expected all 23 offline crawler tests to pass")
    report.update(passed=True, crawlerHelp=True, verifierHelp=True, extractedWithoutNode=True)
(root / "artifacts" / "python-package-verification.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps({k:v for k,v in report.items() if k != "unitTests"}, ensure_ascii=False, indent=2))
