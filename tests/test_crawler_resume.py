"""Exercise download, resume, interrupted manifests and disk protection without network."""
import asyncio
from email.message import Message
from io import BytesIO
import importlib.util
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("crawler_resume_under_test", ROOT / "scripts" / "tencent_crawler.py")
CRAWLER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = CRAWLER
SPEC.loader.exec_module(CRAWLER)
URL = "https://manhua.acimg.cn/manhua_detail/0/fixture.jpg/0"

class Response(BytesIO):
    def __init__(self, data, url=URL, content_type="image/png"):
        super().__init__(data)
        self.url = url
        self.headers = Message()
        self.headers["Content-Type"] = content_type
        self.headers["Content-Length"] = str(len(data))

class ResumeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.args = CRAWLER.parse_args(["--comic", "644371", "--output", str(self.base), "--workers", "1", "--reserve-mb", "0", "--retries", "0"])
        self.crawler = CRAWLER.Crawler(self.args)
        self.crawler.comic_dir = self.base / "644371"
        self.crawler.comic_dir.mkdir()
        self.addCleanup(self.crawler.executor.shutdown, wait=True, cancel_futures=True)
        stream = BytesIO()
        with Image.new("RGB", (12, 18), (50, 90, 70)) as image:
            image.save(stream, "PNG")
        self.data = stream.getvalue()
        self.images = [{"url": URL+"?page="+str(i), "width": 12, "height": 18} for i in range(2)]
        self.chapter = {"id": "2", "index": 1, "title": "第一回", "locked": False, "url": "https://ac.qq.com/ComicView/index/id/644371/cid/2"}
        self.browser_calls = 0
        async def browser_images(page, chapter):
            self.browser_calls += 1
            return self.images
        self.crawler.browser_images = browser_images

    def response(self, request, **kwargs):
        return Response(self.data, request.full_url)

    async def test_complete_resume_and_corrupt_page_redownload_only_that_page(self):
        with patch.object(CRAWLER, "open_url", side_effect=self.response):
            first = await self.crawler.crawl_chapter(None, self.chapter)
            self.assertEqual(first["status"], "complete")
            self.assertEqual(first["imageCount"], 2)
            self.assertEqual(self.crawler.http_count, 2)
            second = await self.crawler.crawl_chapter(None, self.chapter)
            self.assertEqual(second["resumedImages"], 2)
            self.assertEqual(self.browser_calls, 1)
            self.assertEqual(self.crawler.http_count, 2)
            folder = self.crawler.comic_dir / first["folder"]
            (folder / "0002.png").write_bytes(b"truncated")
            third = await self.crawler.crawl_chapter(None, self.chapter)
            self.assertEqual(third["status"], "complete")
            self.assertEqual(third["resumedImages"], 1)
            self.assertEqual(self.crawler.http_count, 3)
            self.assertEqual(self.browser_calls, 1)
            self.assertEqual((folder / "0002.png").read_bytes(), self.data)
            self.assertFalse(list(folder.glob("*.part.*")))

    async def test_interrupted_manifest_downloads_only_missing_image(self):
        with patch.object(CRAWLER, "open_url", side_effect=self.response):
            first = await self.crawler.crawl_chapter(None, self.chapter)
            folder = self.crawler.comic_dir / first["folder"]
            manifest = CRAWLER.load_json(folder / "chapter.json")
            manifest["status"] = "running"
            manifest["images"][1] = {**self.images[1], "index": 2, "status": "pending"}
            (folder / "0002.png").unlink()
            CRAWLER.atomic_json(folder / "chapter.json", manifest)
            resumed = await self.crawler.crawl_chapter(None, self.chapter)
            self.assertEqual(resumed["status"], "complete")
            self.assertEqual(resumed["resumedImages"], 1)
            self.assertEqual(self.crawler.http_count, 3)
            self.assertEqual(self.browser_calls, 1)

    async def test_real_cancellation_records_completed_inflight_images_for_resume(self):
        started = threading.Event()
        release = threading.Event()
        def blocked_response(request, **kwargs):
            started.set()
            if not release.wait(3):
                raise TimeoutError("fixture release timed out")
            return self.response(request, **kwargs)
        with patch.object(CRAWLER, "open_url", side_effect=blocked_response):
            task = asyncio.create_task(self.crawler.crawl_chapter(None, self.chapter))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                task.cancel()
                await asyncio.sleep(0)
            finally:
                release.set()
            with self.assertRaises(asyncio.CancelledError):
                await asyncio.wait_for(task, 3)
        manifests = list(self.crawler.comic_dir.glob("chapters/*/chapter.json"))
        self.assertEqual(len(manifests), 1)
        saved = CRAWLER.load_json(manifests[0])
        self.assertEqual([i["status"] for i in saved["images"]], ["complete", "complete"])
        for item in saved["images"]:
            self.assertEqual((manifests[0].parent / item["file"]).read_bytes(), self.data)
        with patch.object(CRAWLER, "open_url") as network:
            resumed = await self.crawler.crawl_chapter(None, self.chapter)
            network.assert_not_called()
        self.assertEqual(resumed["status"], "complete")
        self.assertEqual(resumed["resumedImages"], 2)
        self.assertEqual(self.browser_calls, 1)
        self.assertEqual(self.crawler.http_count, 2)

    async def test_non_image_response_is_failure_and_leaves_no_completed_file(self):
        folder = self.crawler.comic_dir
        with patch.object(CRAWLER, "open_url", return_value=Response(b"<html>error</html>", content_type="text/html")):
            image = await self.crawler.download_image(self.images[0], folder, 1, None)
        self.assertEqual(image["status"], "failed")
        self.assertIn("NON_IMAGE_RESPONSE", image["error"])
        self.assertFalse(list(folder.glob("0001.*")))

    async def test_incomplete_body_leaves_no_final_image_and_can_retry(self):
        response = Response(self.data)
        response.headers.replace_header("Content-Length", str(len(self.data)+10))
        with patch.object(CRAWLER, "open_url", return_value=response):
            failed = await self.crawler.download_image(self.images[0], self.crawler.comic_dir, 1, None)
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"], "INCOMPLETE_HTTP_BODY")
        self.assertFalse(list(self.crawler.comic_dir.glob("0001.*")))
        with patch.object(CRAWLER, "open_url", side_effect=self.response):
            completed = await self.crawler.download_image(self.images[0], self.crawler.comic_dir, 1, None)
        self.assertEqual(completed["status"], "complete")
        self.assertEqual((self.crawler.comic_dir / completed["file"]).read_bytes(), self.data)

    async def test_second_writer_is_excluded_and_lock_releases_after_exception(self):
        lock = self.crawler.comic_dir / ".crawl.lock"
        with self.assertRaisesRegex(ValueError, "interrupt"):
            with CRAWLER.RunLock(lock):
                with self.assertRaisesRegex(RuntimeError, "existing crawler"):
                    with CRAWLER.RunLock(lock):
                        self.fail("second writer acquired active lock")
                raise ValueError("interrupt")
        with CRAWLER.RunLock(lock):
            self.assertTrue(lock.exists())

    async def test_storage_reserve_stops_before_network_or_file_creation(self):
        self.crawler.reserve = 1024
        class Disk:
            free = 1023
        with patch.object(CRAWLER.shutil, "disk_usage", return_value=Disk()), patch.object(CRAWLER, "open_url") as network:
            with self.assertRaises(CRAWLER.StorageFull):
                await self.crawler.download_image(self.images[0], self.crawler.comic_dir, 1, None)
            network.assert_not_called()
        self.assertFalse(list(self.crawler.comic_dir.glob("0001.*")))

if __name__ == "__main__":
    unittest.main()
