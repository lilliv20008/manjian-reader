"""Contract tests for the standalone Tencent crawler; no network requests.

Run after scripts/tencent_crawler.py is ready:
    python -m unittest discover -s tests -p test_tencent_crawler.py -v
"""

import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import sys
import tempfile
import unittest

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "tencent_crawler_under_test", ROOT / "scripts" / "tencent_crawler.py"
)
if SPEC is None or SPEC.loader is None:
    raise ImportError("Could not load scripts/tencent_crawler.py")
CRAWLER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = CRAWLER
SPEC.loader.exec_module(CRAWLER)

COMIC_ID = "644371"
SOURCE_URL = "https://ac.qq.com/Comic/comicInfo/id/644371"
COVER_URL = (
    "https://manhua.acimg.cn/vertical/0/"
    "24_11_37_08a6f1fb3a696aeb0cadb8adfdf5d706_1640317052246.jpg/420"
)
IMAGE_URL_A = (
    "https://manhua.acimg.cn/manhua_detail/0/"
    "17_16_32_a7a1ea967d00822b98855f530f7d9d8d_12432.jpg/0"
)
IMAGE_URL_B = (
    "https://manhua.acimg.cn/manhua_detail/0/"
    "17_16_32_7da28d70d0c04e7915eba598d7f63e7f_12433.jpg/0"
)

# The selectors and marker classes below were observed on Tencent's desktop
# detail page. Extra chapter rows are local cases for ordering and lock states.
SCHEMA = {
    "@context": "https://schema.org",
    "@graph": [
        {
            "@type": "ComicSeries",
            "identifier": COMIC_ID,
            "name": "日月同错",
            "url": SOURCE_URL,
            "image": COVER_URL,
            "author": [{"name": "翻翻动漫"}, {"name": "第年秒"}],
            "genre": ["玄幻", "战斗"],
            "creativeWorkStatus": "Ongoing",
        }
    ],
}
DETAIL_HTML = """<!doctype html><html><head>
<script type="application/ld+json">""" + json.dumps(
    SCHEMA, ensure_ascii=False
) + """</script></head><body>
<div class="works-cover"><img src=""" + '"' + COVER_URL + '"' + """ alt="日月同错"></div>
<h1 class="works-intro-title"><strong>日月同错</strong></h1>
<label class="works-intro-status">连载中</label>
<p class="works-intro-digi"><span class="first">作者：<em>翻翻动漫 x 第年秒</em></span></p>
<p class="works-intro-short">三个时代的传人，
  共同对抗不死尸。</p>
<div class="works-chapter-list">
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/2">第一回 上</a><i class="ui-icon-free"></i>
  </span>
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/4">第一回 中</a><i class="ui-icon-free"></i>
  </span>
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/3">目录调整篇</a><i class="ui-icon-free"></i>
  </span>
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/124410">付费且限 APP</a>
    <i class="ui-icon-pay"></i><span class="in-app">APP</span>
  </span>
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/124411">付费篇</a><i class="ui-icon-pay"></i>
  </span>
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/124412">客户端限定篇</a><span class="in-app">APP</span>
  </span>
</div>
<div class="chapter-page-new">
  <span class="works-chapter-item">
    <a href="/ComicView/index/id/644371/cid/2">重复展示的第一回</a><i class="ui-icon-free"></i>
  </span>
</div>
</body></html>"""


class FilenameTests(unittest.TestCase):
    def assert_windows_component(self, value):
        self.assertIsInstance(value, str)
        self.assertTrue(value)
        self.assertNotIn(value, (".", ".."))
        self.assertIsNone(re.search(r'[<>:"/\\|?*\x00-\x1f]', value))
        self.assertEqual(value, value.rstrip(" ."))
        self.assertIsNone(
            re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", value, re.I)
        )

    def test_sanitize_retains_unicode_and_removes_windows_path_characters(self):
        result = CRAWLER.sanitize_name('日月同错：第一回 <上> / \\ : " | ? *\x00\n尾声. ')
        self.assert_windows_component(result)
        self.assertIn("日月同错", result)
        self.assertIn("尾声", result)
        self.assertLessEqual(len(result), 70)

    def test_sanitize_reserved_empty_and_long_names(self):
        for value in ("CON", "con.txt", "PRN", "AUX", "NUL", "COM1", "LPT9.txt", "", "   ", ".", ".."):
            with self.subTest(value=value):
                self.assert_windows_component(CRAWLER.sanitize_name(value))
        result = CRAWLER.sanitize_name("完整漫画资源" * 30, limit=18)
        self.assert_windows_component(result)
        self.assertLessEqual(len(result), 18)
        self.assertIn("漫画", result)


class DetailParserTests(unittest.TestCase):
    def test_detail_extracts_metadata_from_observed_dom_and_jsonld(self):
        comic = CRAWLER.parse_detail(DETAIL_HTML, COMIC_ID)
        self.assertEqual(comic["id"], COMIC_ID)
        self.assertEqual(comic["title"], "日月同错")
        self.assertIn("翻翻动漫", comic["author"])
        self.assertIn("第年秒", comic["author"])
        self.assertEqual(comic["cover"], COVER_URL)
        self.assertEqual(comic["description"].split(), ["三个时代的传人，", "共同对抗不死尸。"])
        self.assertTrue({"玄幻", "战斗"}.issubset(set(comic["tags"])))
        self.assertEqual(comic["status"], "连载中")
        self.assertEqual(comic["sourceUrl"], SOURCE_URL)

    def test_chapters_keep_dom_order_and_deduplicate_without_index_gaps(self):
        chapters = CRAWLER.parse_detail(DETAIL_HTML, COMIC_ID)["chapters"]
        self.assertEqual([c["id"] for c in chapters], ["2", "4", "3", "124410", "124411", "124412"])
        self.assertEqual([c["index"] for c in chapters], list(range(1, 7)))
        self.assertEqual(chapters[0]["title"], "第一回 上")
        for chapter in chapters:
            self.assertEqual(
                chapter["url"],
                f"https://ac.qq.com/ComicView/index/id/{COMIC_ID}/cid/{chapter['id']}",
            )

    def test_paid_and_app_only_markers_lock_chapters_but_free_markers_do_not(self):
        chapters = {c["id"]: c for c in CRAWLER.parse_detail(DETAIL_HTML, COMIC_ID)["chapters"]}
        for cid in ("2", "4", "3"):
            with self.subTest(cid=cid):
                self.assertIs(chapters[cid]["locked"], False)
                self.assertFalse(chapters[cid].get("appOnly", False))
        for cid in ("124410", "124411", "124412"):
            with self.subTest(cid=cid):
                self.assertIs(chapters[cid]["locked"], True)
        self.assertIs(chapters["124410"].get("appOnly"), True)
        self.assertIs(chapters["124412"].get("appOnly"), True)
        self.assertFalse(chapters["124411"].get("appOnly", False))


class ImageListTests(unittest.TestCase):
    def test_images_keep_first_dom_occurrence_and_original_dimensions(self):
        raw = [
            {"url": IMAGE_URL_B, "width": 1200, "height": 847},
            {"url": IMAGE_URL_A, "width": 1200, "height": 2000},
            {"url": IMAGE_URL_B, "width": 99, "height": 99},
        ]
        images = CRAWLER.normalize_images(raw)
        self.assertEqual([image["url"] for image in images], [IMAGE_URL_B, IMAGE_URL_A])
        self.assertEqual(images[0]["width"], 1200)
        self.assertEqual(images[0]["height"], 847)
        self.assertEqual(images[1]["height"], 2000)

    def test_images_reject_unrelated_hosts_placeholders_and_nonpositive_sizes(self):
        raw = [
            {"url": IMAGE_URL_A, "width": 0, "height": -7},
            {"url": IMAGE_URL_B, "width": 0.5, "height": 0.9},
            {"url": "https://gtimgcdn.ac.qq.com/media/images/pixel.gif"},
            {"url": "https://manhua.acimg.cn/vertical/0/cover.jpg/420"},
            {"url": "https://manhua.acimg.cn.evil.invalid/manhua_detail/0/page.jpg/0"},
            {"url": "https://manhua.acimg.cn@evil.invalid/manhua_detail/0/page.jpg/0"},
            {"url": "https://evil.invalid/manhua_detail/0/page.jpg/0"},
            {"url": "javascript:alert(1)"},
            {"url": "data:image/png;base64,AAAA"},
            {"url": ""},
        ]
        images = CRAWLER.normalize_images(raw)
        self.assertTrue(set(image["url"] for image in images).issubset({IMAGE_URL_A, IMAGE_URL_B}))
        for image in images:
            self.assertTrue(image["url"].startswith("https://"))
            for field in ("width", "height"):
                if field in image:
                    self.assertIsInstance(image[field], (int, float))
                    self.assertTrue(math.isfinite(image[field]))
                    self.assertGreater(image[field], 0)


class ManifestTests(unittest.TestCase):
    def test_atomic_json_roundtrip_and_replacement_preserve_unicode_data(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "漫画清单.json"
            first = {"title": "日月同错", "chapters": [{"id": "2", "complete": False}]}
            second = {"title": "日月同错", "chapters": [{"id": "2", "complete": True}], "note": "完整 ✓"}
            CRAWLER.atomic_json(path, first)
            self.assertEqual(CRAWLER.load_json(path), first)
            CRAWLER.atomic_json(path, second)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), second)
            self.assertEqual(CRAWLER.load_json(path), second)

    def test_failed_json_serialization_keeps_existing_manifest_readable(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "manifest.json"
            original = {"completed": ["2"], "bytes": 12345}
            CRAWLER.atomic_json(path, original)
            previous_bytes = path.read_bytes()
            with self.assertRaises((TypeError, ValueError)):
                CRAWLER.atomic_json(path, {"unsupported": object()})
            self.assertEqual(path.read_bytes(), previous_bytes)
            self.assertEqual(CRAWLER.load_json(path), original)

    def test_load_json_defaults_for_missing_or_corrupt_data_and_preserves_falsey_json(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "progress.json"
            default = {"completed": []}
            self.assertEqual(CRAWLER.load_json(path, default), default)
            self.assertIsNone(CRAWLER.load_json(path))
            path.write_text('{"completed": [', encoding="utf-8")
            self.assertEqual(CRAWLER.load_json(path, default), default)
            for value in ([], {}, 0, False):
                with self.subTest(value=value):
                    path.write_text(json.dumps(value), encoding="utf-8")
                    self.assertEqual(CRAWLER.load_json(path, default), value)


class DownloadIntegrityTests(unittest.TestCase):
    def test_verify_valid_png_and_jpeg_reports_actual_bytes_hash_and_size(self):
        with tempfile.TemporaryDirectory() as directory:
            for image_format, suffix in (("PNG", ".png"), ("JPEG", ".jpg")):
                with self.subTest(image_format=image_format):
                    path = Path(directory) / ("page" + suffix)
                    with Image.new("RGB", (7, 11), (23, 71, 139)) as image:
                        image.save(path, format=image_format)
                    content = path.read_bytes()
                    expected_hash = hashlib.sha256(content).hexdigest()
                    info = CRAWLER.verify_image(path)
                    self.assertEqual(info["bytes"], len(content))
                    self.assertEqual(info["sha256"], expected_hash)
                    self.assertEqual((info["width"], info["height"]), (7, 11))
                    self.assertEqual(str(info["format"]).upper(), image_format)
                    self.assertEqual(CRAWLER.verify_image(path, expected_hash=expected_hash), info)

    def test_resume_validation_detects_html_corrupt_truncated_and_hash_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "page.png"
            for content in (b"", b"<html>upstream error</html>", b"not an image", b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"):
                with self.subTest(content=content):
                    path.write_bytes(content)
                    with self.assertRaises(ValueError):
                        CRAWLER.verify_image(path)
            with Image.new("RGB", (7, 11), (23, 71, 139)) as image:
                image.save(path, format="PNG")
            with self.assertRaises(ValueError):
                CRAWLER.verify_image(path, expected_hash="0" * 64)
            jpeg = Path(directory) / "truncated.jpg"
            with Image.new("RGB", (24, 24), (23, 71, 139)) as image:
                image.save(jpeg, format="JPEG")
            jpeg.write_bytes(jpeg.read_bytes()[:-2])
            # Missing the JPEG EOI marker is detected by a full Pillow decode.
            with Image.open(jpeg) as image:
                with self.assertRaises(OSError):
                    image.load()
            with self.assertRaises(ValueError):
                CRAWLER.verify_image(jpeg)


if __name__ == "__main__":
    unittest.main()
