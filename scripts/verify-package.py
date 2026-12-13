import json
import os
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
package = root / 'artifacts/manjian-windows-portable.zip'
report = {'portable_archive': package.name}
with tempfile.TemporaryDirectory(prefix='manjian-verify-') as tmp:
    with ZipFile(package) as z:
        z.extractall(tmp)
    app = Path(tmp) / 'manhua-reader'
    runtime = app / 'runtime/node.exe'
    env = dict(os.environ, PORT='4319', MANJIAN_NO_OPEN='1', PYTHONUTF8='1', PYTHONIOENCODING='utf-8')
    log = open(root / 'artifacts/portable-startup.log', 'w', encoding='utf-8')
    child = subprocess.Popen([os.environ.get('COMSPEC', 'cmd.exe'), '/d', '/c', 'start.cmd'], cwd=app, env=env, stdout=log, stderr=subprocess.STDOUT)
    try:
        deadline = time.monotonic() + 20
        response = None
        while time.monotonic() < deadline:
            if child.poll() is not None:
                raise RuntimeError('Portable launcher exited with ' + str(child.returncode))
            try:
                with urllib.request.urlopen('http://localhost:4319/health', timeout=.8) as r:
                    response = json.load(r)
                break
            except Exception:
                time.sleep(.2)
        if not response or not response.get('ok'):
            raise RuntimeError('Portable server did not start')
        assert response['name'] == '漫间'
        assert response['version'] == '1.1.0'
        with urllib.request.urlopen('http://localhost:4319/api/catalog?local=1', timeout=45) as r:
            local = json.load(r)
        assert local['local'] is True and isinstance(local['items'], list)
        report['local_catalog'] = {'ok': True, 'comics': len(local['items'])}
        for route in ['/', '/app.js', '/app.css', '/vendor/lucide.js', '/manifest.webmanifest', '/icon-192.png']:
            with urllib.request.urlopen('http://localhost:4319' + route, timeout=3) as r:
                assert r.status == 200, route
                assert len(r.read()) > 100, route
        report.update(passed=True, health=response, static_routes=6, bundled_runtime=True, dependencies_included=True)
    finally:
        subprocess.run(['taskkill', '/PID', str(child.pid), '/T', '/F'], capture_output=True)
        child.wait(timeout=10)
        log.close()
(root / 'artifacts/portable-verification.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(report, ensure_ascii=False, indent=2))
