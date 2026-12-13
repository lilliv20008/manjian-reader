"""Offline regressions for changing system proxies and current-directory summaries."""
import hashlib
import importlib.util
from email.message import Message
from io import BytesIO
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.request import OpenerDirector, ProxyHandler, Request

ROOT = Path(__file__).resolve().parents[1]
if (ROOT / ".python-deps").is_dir():
    sys.path.insert(0, str(ROOT / ".python-deps"))
from PIL import Image

SPEC = importlib.util.spec_from_file_location("crawler_network_under_test", ROOT / "scripts" / "tencent_crawler.py")
CRAWLER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = CRAWLER
SPEC.loader.exec_module(CRAWLER)
IMAGE_URL = "https://manhua.acimg.cn/manhua_detail/0/offline.png/0"
DETAIL_URL = "https://ac.qq.com/Comic/comicInfo/id/644371"


class Response(BytesIO):
    def __init__(self, data, url, content_type):
        super().__init__(data)
        self.url = url
        self.headers = Message()
        self.headers["Content-Type"] = content_type
        self.headers["Content-Length"] = str(len(data))


class ProxyRefreshTests(unittest.TestCase):
    def test_open_url_reads_latest_proxy_mapping_including_proxy_removal(self):
        state = {"https": "http://127.0.0.1:12345"}
        observed = []
        marker = object()

        def capture(opener, request, *, timeout):
            handlers = [h for h in opener.handlers if isinstance(h, ProxyHandler)]
            observed.append((dict(handlers[0].proxies) if handlers else {}, request, timeout))
            return marker

        first = Request(DETAIL_URL)
        second = Request(DETAIL_URL)
        # Keep real build_opener/ProxyHandler; only intercept the final I/O method.
        with patch.object(CRAWLER, "getproxies", side_effect=lambda: dict(state)) as proxies, patch.object(OpenerDirector, "open", autospec=True, side_effect=capture) as network:
            self.assertIs(CRAWLER.open_url(first, timeout=7), marker)
            state.clear()
            self.assertIs(CRAWLER.open_url(second, timeout=9), marker)
        self.assertEqual(proxies.call_count, 2)
        self.assertEqual(network.call_count, 2)
        self.assertEqual(observed, [({"https": "http://127.0.0.1:12345"}, first, 7), ({}, second, 9)])


class CrawlerNetworkTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.args = CRAWLER.parse_args(["--comic", "644371", "--output", str(self.base), "--workers", "1", "--reserve-mb", "0", "--retries", "0"])
        self.crawler = CRAWLER.Crawler(self.args)
        self.crawler.comic_dir = self.base / self.args.comic
        self.crawler.comic_dir.mkdir()
        self.addCleanup(self.crawler.executor.shutdown, wait=True, cancel_futures=True)
        # Any accidentally unmocked network entry fails locally rather than connecting.
        network = patch.object(OpenerDirector, "open", side_effect=AssertionError("unexpected network I/O"))
        network.start()
        self.addCleanup(network.stop)

    def test_request_text_uses_open_url_with_configured_timeout_and_headers(self):
        body = "<html>offline fixture</html>"
        response = Response(body.encode("utf-8"), DETAIL_URL, "text/html")
        with patch.object(CRAWLER, "open_url", return_value=response) as opened:
            self.assertEqual(self.crawler.request_text(DETAIL_URL), body)
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, DETAIL_URL)
        self.assertEqual(request.get_header("User-agent"), CRAWLER.USER_AGENT)
        self.assertEqual(request.get_header("Referer"), CRAWLER.ORIGIN + "/")
        opened.assert_called_once_with(request, timeout=self.args.timeout)

    def test_download_sync_uses_open_url_and_keeps_verified_png(self):
        stream = BytesIO()
        with Image.new("RGB", (7, 11), (23, 71, 139)) as image:
            image.save(stream, "PNG")
        data = stream.getvalue()
        response = Response(data, IMAGE_URL, "image/png")
        with patch.object(CRAWLER, "open_url", return_value=response) as opened:
            result = self.crawler._download_sync({"url": IMAGE_URL}, self.crawler.comic_dir, 1)
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, IMAGE_URL)
        self.assertEqual(request.get_header("Referer"), CRAWLER.ORIGIN + "/")
        opened.assert_called_once_with(request, timeout=self.args.timeout)
        self.assertEqual(result["status"], "complete")
        self.assertEqual(result["sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual((result["width"], result["height"]), (7, 11))
        self.assertEqual((self.crawler.comic_dir / result["file"]).read_bytes(), data)
        self.assertFalse(list(self.crawler.comic_dir.glob("*.part.*")))

    def test_summary_excludes_removed_chapter_without_deleting_historical_image(self):
        current = {"id": "2", "index": 1, "title": "current", "locked": False, "url": DETAIL_URL}
        metadata = {"id": self.args.comic, "title": "offline", "sourceUrl": DETAIL_URL, "author": "fixture", "description": "fixture", "chapters": [current]}
        historical_folder = self.crawler.comic_dir / "chapters" / "0002_removed"
        historical_folder.mkdir(parents=True)
        historical_image = historical_folder / "0001.png"
        with Image.new("RGB", (2, 3), (10, 20, 30)) as image:
            image.save(historical_image, "PNG")
        original = historical_image.read_bytes()
        rows = [
            {"id": "2", "index": 1, "title": "current", "status": "complete", "imageCount": 2, "bytes": 200, "resumedImages": 1},
            {"id": "removed", "index": 2, "title": "removed", "status": "complete", "imageCount": 99, "bytes": 9900, "resumedImages": 99},
        ]
        summary = self.crawler.save_summary(metadata, rows, "complete")
        self.assertEqual(summary["totalChapters"], 1)
        self.assertEqual(summary["publicChapters"], 1)
        self.assertEqual(summary["completedChapters"], 1)
        self.assertEqual(summary["downloadedImages"], 2)
        self.assertEqual(summary["downloadedBytes"], 200)
        self.assertEqual(summary["resumedImages"], 1)
        self.assertEqual([row["id"] for row in summary["chapters"]], ["2"])
        self.assertEqual(CRAWLER.load_json(self.crawler.comic_dir / "summary.json"), summary)
        self.assertEqual(historical_image.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
