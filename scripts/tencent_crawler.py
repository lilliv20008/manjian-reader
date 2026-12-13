#!/usr/bin/env python3
"""Tencent public comic archive: metadata, every chapter, original images, resume."""
from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import html as html_escape
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urljoin, urlparse
from urllib.request import Request, ProxyHandler, build_opener, getproxies
import uuid

ROOT = Path(__file__).resolve().parents[1]
if (ROOT / ".python-deps").is_dir():
    sys.path.insert(0, str(ROOT / ".python-deps"))
from lxml import html as lxml_html
from PIL import Image

ORIGIN = "https://ac.qq.com"
USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")
LOG = logging.getLogger("tencent_crawler")


def open_url(request, *, timeout):
    """Read current proxy settings for each request, including retries in long runs."""
    return build_opener(ProxyHandler(getproxies())).open(request, timeout=timeout)


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def clean(value):
    return re.sub(r"\s+", " ", str(value or "")).strip()


def sanitize_name(value, limit=70):
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", clean(value)).strip(" .")
    value = value[:max(1, limit)].rstrip(" .") or "untitled"
    if re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\..*)?", value, re.I):
        value = "_" + value
    return value


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def load_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError, OSError):
        return default


def _nodes(node, class_name):
    return node.xpath('.//*[contains(concat(" ", normalize-space(@class), " "), " ' + class_name + ' ")]')


def _text(nodes):
    return clean(nodes[0].text_content()) if nodes else ""


def https_url(value):
    if not value:
        return ""
    parsed = urlparse(urljoin(ORIGIN, str(value)))
    if parsed.scheme not in ("http", "https") or parsed.username or parsed.password or parsed.port:
        return ""
    return parsed._replace(scheme="https").geturl()


def parse_detail(html: str, comic_id: str) -> dict:
    comic_id = str(comic_id)
    if not re.fullmatch(r"[1-9][0-9]{0,11}", comic_id):
        raise ValueError("INVALID_ID")
    tree = lxml_html.fromstring(html)
    schema = {}
    for script in tree.xpath('//script[@type="application/ld+json"]/text()'):
        try:
            objects = json.loads(script)
            objects = objects if isinstance(objects, list) else [objects]
            for obj in objects:
                if not isinstance(obj, dict):
                    continue
                for candidate in [obj] + obj.get("@graph", []):
                    if isinstance(candidate, dict) and candidate.get("@type") == "ComicSeries":
                        schema = candidate
        except (ValueError, TypeError):
            continue
    headings = _nodes(tree, "works-intro-title")
    strong = headings[0].xpath(".//strong") if headings else []
    title = _text(strong or headings) or clean(schema.get("name"))
    if not title:
        raise ValueError("COMIC_NOT_FOUND: detail page has no comic title")
    chapters, seen = [], set()
    for row in _nodes(tree, "works-chapter-item"):
        for link in row.xpath(".//a[@href]"):
            match = re.search(r"/id/([0-9]+)/cid/([0-9]+)", link.get("href", ""))
            if not match or match[1] != comic_id or match[2] in seen:
                continue
            paid = any(_nodes(row, name) for name in ("ui-icon-pay", "ui-icon-vip", "icon-lock"))
            app_only = bool(_nodes(row, "in-app"))
            chapter = {"id": match[2], "title": clean(link.text_content()),
                       "index": len(chapters) + 1, "locked": paid or app_only,
                       "url": ORIGIN + "/ComicView/index/id/" + comic_id + "/cid/" + match[2]}
            if app_only:
                chapter["appOnly"] = True
            chapters.append(chapter)
            seen.add(match[2])
    authors = schema.get("author", [])
    authors = authors if isinstance(authors, list) else [authors]
    schema_author = " × ".join(clean(a.get("name")) for a in authors if isinstance(a, dict) and a.get("name"))
    author_nodes = _nodes(tree, "works-intro-digi")
    author = ""
    for node in author_nodes:
        first = _nodes(node, "first")
        if first:
            author = _text(first[0].xpath(".//em"))
            break
    covers = _nodes(tree, "works-cover")
    image_nodes = covers[0].xpath(".//img") if covers else []
    schema_image = schema.get("image", "")
    if isinstance(schema_image, dict):
        schema_image = schema_image.get("url", "")
    if isinstance(schema_image, list):
        schema_image = schema_image[0] if schema_image else ""
    cover = image_nodes[0].get("src", "") if image_nodes else schema_image
    tags = schema.get("genre", [])
    tags = tags if isinstance(tags, list) else [tags]
    return {"id": comic_id, "title": title, "author": author or schema_author,
            "cover": https_url(cover), "description": _text(_nodes(tree, "works-intro-short")) or clean(schema.get("description")),
            "tags": list(dict.fromkeys(clean(t) for t in tags if clean(t))),
            "status": _text(_nodes(tree, "works-intro-status")) or ("已完结" if schema.get("creativeWorkStatus") == "Completed" else "连载中"),
            "sourceUrl": ORIGIN + "/Comic/comicInfo/id/" + comic_id,
            "chapters": chapters, "fetchedAt": utc_now()}


def normalize_images(raw: list[dict]) -> list:
    images, seen = [], set()
    for image in raw or []:
        try:
            url = https_url(image.get("url") or image.get("src"))
            parsed = urlparse(url)
            if not (parsed.hostname == "acimg.cn" or (parsed.hostname or "").endswith(".acimg.cn")):
                continue
            if "/manhua_detail/" not in parsed.path or url in seen:
                continue
            item = {"url": url}
            for name in ("width", "height"):
                try:
                    number = float(image.get(name, 0))
                    if math.isfinite(number) and number >= 1:
                        item[name] = int(number)
                except (ValueError, TypeError, OverflowError):
                    pass
            images.append(item)
            seen.add(url)
        except (ValueError, TypeError, AttributeError):
            continue
    return images


def verify_image(path, expected_hash=None) -> dict:
    path = Path(path)
    try:
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        with Image.open(path) as image:
            width, height = image.size
            image_format = image.format
            image.verify()
        with Image.open(path) as image:
            image.load()
        if not width or not height or not path.stat().st_size:
            raise ValueError("empty image")
        if expected_hash and digest != expected_hash:
            raise ValueError("SHA256_MISMATCH")
        return {"bytes": path.stat().st_size, "sha256": digest,
                "width": width, "height": height, "format": image_format}
    except (OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValueError("INVALID_IMAGE: " + str(error)) from error


class StorageFull(RuntimeError):
    pass


class ChapterRestricted(RuntimeError):
    pass


class RunLock:
    def __init__(self, path):
        self.path = Path(path)
        self.stream = None

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.stream = self.path.open("a+b")
        if not self.path.stat().st_size:
            self.stream.write(b"0")
            self.stream.flush()
        self.stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (OSError, IOError) as error:
            self.stream.close()
            raise RuntimeError("An existing crawler is writing this comic; collect it before restarting") from error
        return self

    def __exit__(self, *_):
        if self.stream:
            self.stream.close()


class Crawler:
    def __init__(self, args):
        self.args = args
        self.output = Path(args.output).resolve()
        self.output.mkdir(parents=True, exist_ok=True)
        self.reserve = args.reserve_mb * 1024 * 1024
        self.comic_dir = None
        self.executor = ThreadPoolExecutor(max_workers=args.workers)
        self.download_slots = asyncio.Semaphore(args.workers)
        self.http_count = 0
        self.downloaded_bytes = 0
        self.started = utc_now()

    def ensure_storage(self, extra=0):
        if shutil.disk_usage(self.output).free - extra < self.reserve:
            raise StorageFull("STORAGE_LOW: reserve reached; existing completed files are preserved")

    def request_text(self, url):
        last = None
        for attempt in range(self.args.retries + 1):
            try:
                req = Request(url, headers={"User-Agent": USER_AGENT, "Referer": ORIGIN + "/", "Accept-Language": "zh-CN,zh;q=0.9"})
                with open_url(req, timeout=self.args.timeout) as response:
                    if urlparse(response.url).hostname != "ac.qq.com":
                        raise ValueError("SOURCE_REDIRECTED")
                    return response.read(8 * 1024 * 1024).decode("utf-8", errors="replace")
            except (OSError, ValueError) as error:
                last = error
                if isinstance(error, HTTPError) and error.code in (400, 401, 403, 404, 410):
                    raise
                if attempt < self.args.retries:
                    time.sleep(min(2 ** attempt, 8))
        raise RuntimeError("METADATA_FAILED: " + str(last)) from last

    def _download_sync(self, image, folder, ordinal):
        self.ensure_storage()
        temporary = folder / (f"{ordinal:04d}.part.{uuid.uuid4().hex}")
        try:
            req = Request(image["url"], headers={"User-Agent": USER_AGENT, "Referer": ORIGIN + "/", "Accept": "image/*,*/*;q=0.8"})
            self.http_count += 1
            with open_url(req, timeout=self.args.timeout) as response, temporary.open("wb") as stream:
                parsed = urlparse(response.url)
                if not (parsed.hostname == "acimg.cn" or (parsed.hostname or "").endswith(".acimg.cn")):
                    raise ValueError("IMAGE_REDIRECTED")
                if not response.headers.get_content_type().startswith("image/"):
                    raise ValueError("NON_IMAGE_RESPONSE")
                expected = int(response.headers.get("Content-Length", "0"))
                if expected > 32 * 1024 * 1024:
                    raise ValueError("IMAGE_TOO_LARGE")
                self.ensure_storage(expected)
                count = 0
                while True:
                    chunk = response.read(128 * 1024)
                    if not chunk:
                        break
                    count += len(chunk)
                    if count > 32 * 1024 * 1024:
                        raise ValueError("IMAGE_TOO_LARGE")
                    self.ensure_storage(len(chunk))
                    stream.write(chunk)
                if expected and count != expected:
                    raise ValueError("INCOMPLETE_HTTP_BODY")
                stream.flush()
                os.fsync(stream.fileno())
            metadata = verify_image(temporary)
            suffix = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp", "GIF": ".gif", "AVIF": ".avif"}.get(metadata["format"], ".img")
            target = folder / (f"{ordinal:04d}" + suffix)
            os.replace(temporary, target)
            self.downloaded_bytes += metadata["bytes"]
            return {**image, **metadata, "file": target.name, "index": ordinal, "status": "complete"}
        finally:
            temporary.unlink(missing_ok=True)

    async def download_image(self, image, folder, ordinal, previous):
        async with self.download_slots:
            existing = previous.get("file", "") if previous else ""
            if existing and Path(existing).name == existing and previous.get("url") == image["url"]:
                try:
                    info = await asyncio.to_thread(verify_image, folder / existing, previous.get("sha256"))
                    return {**image, **info, "file": existing, "index": ordinal, "status": "complete", "resumed": True}
                except (ValueError, OSError):
                    pass
            error = None
            for attempt in range(self.args.retries + 1):
                try:
                    return await asyncio.get_running_loop().run_in_executor(self.executor, self._download_sync, image, folder, ordinal)
                except StorageFull:
                    raise
                except (OSError, ValueError) as exc:
                    error = exc
                    if attempt < self.args.retries:
                        await asyncio.sleep(min(2 ** attempt, 8))
            return {**image, "index": ordinal, "status": "failed", "error": str(error)}

    async def browser_images(self, page, chapter):
        response = await page.goto(chapter["url"], wait_until="domcontentloaded", timeout=self.args.timeout * 1000)
        if response and response.status in (404, 410):
            raise ValueError("CHAPTER_NOT_FOUND")
        try:
            await page.wait_for_selector("#comicContain img[data-pid]", timeout=self.args.timeout * 1000)
        except Exception as error:
            state = await page.locator("body").inner_text(timeout=5000)
            if re.search("购买章节|付费阅读|订阅本话|购买本话|付费章节|开通VIP|VIP专享", state):
                raise ChapterRestricted("requires_purchase") from error
            if await page.locator("#in_app_block").is_visible():
                raise ChapterRestricted("app_only") from error
            raise RuntimeError("CHAPTER_UNAVAILABLE: no page images") from error
        pictures = page.locator("#comicContain img[data-pid]")
        count = await pictures.count()
        if count < 1 or count > 600:
            raise ValueError("INVALID_IMAGE_COUNT: " + str(count))
        for index in range(count):
            image = pictures.nth(index)
            await image.scroll_into_view_if_needed(timeout=8000)
            handle = await image.element_handle()
            try:
                await page.wait_for_function(
                    "element => Boolean(element && (element.getAttribute('src') || '').includes('.acimg.cn/manhua_detail/'))",
                    arg=handle, timeout=10000)
            finally:
                await handle.dispose()
        raw = await pictures.evaluate_all("nodes => nodes.map(e => ({url:e.getAttribute('src'),width:Number(e.getAttribute('data-w')||e.naturalWidth),height:Number(e.getAttribute('data-h')||e.naturalHeight)}))")
        images = normalize_images(raw)
        if len(images) != count:
            raise ValueError(f"CHAPTER_INCOMPLETE: expected={count}, observed={len(images)}")
        return images

    async def crawl_chapter(self, page, chapter):
        folder = self.comic_dir / "chapters" / (f"{chapter['index']:04d}_{chapter['id']}_" + sanitize_name(chapter["title"], 50))
        folder.mkdir(parents=True, exist_ok=True)
        manifest_path = folder / "chapter.json"
        old = load_json(manifest_path, {})
        if old.get("comicId") != self.args.comic or old.get("chapterId") != chapter["id"]:
            old = {}
        manifest = {**chapter, "comicId": self.args.comic, "chapterId": chapter["id"],
                    "status": "running", "updatedAt": utc_now(), "images": old.get("images", [])}
        previous = {item.get("index", i): item for i, item in enumerate(old.get("images", []), 1)}
        if old.get("status") == "complete" and not self.args.refresh:
            valid = bool(previous) and len(previous) == old.get("expectedImages")
            if valid:
                for item in previous.values():
                    try:
                        file = item.get("file", "")
                        if not file or Path(file).name != file:
                            raise ValueError("INVALID_FILE")
                        await asyncio.to_thread(verify_image, folder / file, item.get("sha256"))
                    except (ValueError, OSError):
                        valid = False
                        break
            if valid:
                old["verifiedAt"] = utc_now()
                for item in old["images"]:
                    item["resumed"] = True
                atomic_json(manifest_path, old)
                self.write_chapter_html(folder, old)
                return {"id": chapter["id"], "index": chapter["index"], "title": chapter["title"],
                        "status": "complete", "imageCount": len(previous), "resumedImages": len(previous),
                        "bytes": sum(i.get("bytes", 0) for i in previous.values()),
                        "folder": folder.relative_to(self.comic_dir).as_posix()}
        age = time.time() - (folder / "chapter.json").stat().st_mtime if manifest_path.exists() else float("inf")
        images = [{key: item[key] for key in ("url", "width", "height") if key in item} for item in old.get("images", [])]
        if not images or age > 4 * 3600 or self.args.refresh or old.get("expectedImages") != len(images):
            images = None
            for attempt in range(self.args.retries + 1):
                try:
                    images = await self.browser_images(page, chapter)
                    break
                except ChapterRestricted:
                    raise
                except Exception:
                    if attempt == self.args.retries:
                        raise
                    await asyncio.sleep(min(2 ** attempt, 8))
        manifest["expectedImages"] = len(images)
        manifest["images"] = [{**i, "index": n, "status": "pending"} for n, i in enumerate(images, 1)]
        atomic_json(manifest_path, manifest)
        tasks = [asyncio.create_task(self.download_image(image, folder, ordinal, previous.get(ordinal))) for ordinal, image in enumerate(images, 1)]
        try:
            for task in asyncio.as_completed(tasks):
                item = await task
                manifest["images"][item["index"] - 1] = item
                manifest["updatedAt"] = utc_now()
                atomic_json(manifest_path, manifest)
        finally:
            results = await asyncio.gather(*tasks, return_exceptions=True)
            for item in results:
                if isinstance(item, dict) and isinstance(item.get("index"), int) and 1 <= item["index"] <= len(images):
                    manifest["images"][item["index"] - 1] = item
            manifest["updatedAt"] = utc_now()
            atomic_json(manifest_path, manifest)
        failed = [item for item in manifest["images"] if item["status"] != "complete"]
        manifest["status"] = "failed" if failed else "complete"
        manifest["updatedAt"] = utc_now()
        atomic_json(manifest_path, manifest)
        self.write_chapter_html(folder, manifest)
        return {"id": chapter["id"], "index": chapter["index"], "title": chapter["title"],
                "status": manifest["status"], "imageCount": len(images), "failedImages": len(failed),
                "resumedImages": sum(bool(i.get("resumed")) for i in manifest["images"]),
                "bytes": sum(i.get("bytes", 0) for i in manifest["images"] if i["status"] == "complete"),
                "folder": folder.relative_to(self.comic_dir).as_posix()}

    def write_chapter_html(self, folder, manifest):
        esc = html_escape.escape
        pictures = "\n".join('<img loading="lazy" decoding="async" src="' + esc(i["file"], quote=True) + '" alt="第' + str(i["index"]) + '页">' for i in manifest["images"] if i.get("status") == "complete" and i.get("file"))
        title = esc(manifest["title"])
        document = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title><style>body{margin:0;background:#171817;color:#eee;font:16px system-ui}header{padding:16px;text-align:center}a{color:#cbd9c7}main{max-width:900px;margin:auto}img{display:block;width:100%;height:auto}</style><header><a href="../../index.html">返回目录</a> · ' + title + '</header><main>' + pictures + '</main></html>'
        (folder / "index.html").write_text(document, encoding="utf-8")

    def write_index(self, metadata, summary):
        esc = html_escape.escape
        rows = {row["id"]: row for row in summary.get("chapters", [])}
        entries = []
        labels = {"complete": "已下载", "locked": "需购买", "app_only": "App 限定", "failed": "待重试", "running": "正在下载", "pending": "等待下载", "restricted": "阅读受限"}
        for chapter in metadata["chapters"]:
            row = rows.get(chapter["id"], {"status": "pending"})
            label = labels.get(row["status"], row["status"])
            link = row["folder"] + "/index.html" if row.get("folder") and row["status"] == "complete" else chapter["url"]
            entries.append('<li><a href="' + esc(link, quote=True) + '">' + esc(chapter["title"]) + '</a><span>' + label + '</span></li>')
        cover = '<img class="cover" src="' + esc(summary["coverFile"], quote=True) + '">' if summary.get("coverFile") else ""
        document = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(metadata["title"]) + ' · 本地漫画</title><style>body{margin:0;background:#f6f6f0;color:#25332c;font:16px system-ui}main{max-width:880px;margin:40px auto;padding:0 24px}.cover{width:100px;float:right;border-radius:8px}h1{font-size:32px}p{color:#69756a;line-height:1.8}ul{padding:0;list-style:none}li{display:flex;justify-content:space-between;gap:20px;padding:14px 0;border-bottom:1px solid #dedfd4}a{color:inherit;text-decoration:none}a:hover{color:#50826c}span{white-space:nowrap;color:#7a867b;font-size:13px}</style><main>' + cover + '<h1>' + esc(metadata["title"]) + '</h1><p>' + esc(metadata["author"]) + '</p><p>' + esc(metadata["description"]) + '</p><p>已完成 ' + str(summary["completedChapters"]) + ' 章 · ' + str(summary["downloadedImages"]) + ' 张图片 · 目录 ' + str(len(metadata["chapters"])) + ' 条</p><ul>' + "".join(entries) + '</ul></main></html>'
        (self.comic_dir / "index.html").write_text(document, encoding="utf-8")

    def save_summary(self, metadata, rows, run_status, cover_file=""):
        current_ids = {c["id"] for c in metadata["chapters"]}
        rows = [r for r in rows if r.get("id") in current_ids]
        completed = [r for r in rows if r.get("status") == "complete"]
        summary = {"comicId": metadata["id"], "title": metadata["title"], "sourceUrl": metadata["sourceUrl"],
                   "startedAt": self.started, "updatedAt": utc_now(), "status": run_status,
                   "scope": {"start": self.args.start, "end": self.args.end, "limit": self.args.limit},
                   "totalChapters": len(metadata["chapters"]),
                   "publicChapters": sum(not c["locked"] for c in metadata["chapters"]),
                   "restrictedChapters": sum(c["locked"] for c in metadata["chapters"]),
                   "completedChapters": len(completed), "failedChapters": sum(r["status"] == "failed" for r in rows),
                   "downloadedImages": sum(r.get("imageCount", 0) for r in completed),
                   "downloadedBytes": sum(r.get("bytes", 0) for r in completed),
                   "resumedImages": sum(r.get("resumedImages", 0) for r in completed),
                   "newBytesThisRun": self.downloaded_bytes, "imageHttpRequestsThisRun": self.http_count,
                   "coverFile": cover_file, "chapters": sorted(rows, key=lambda r: r["index"])}
        atomic_json(self.comic_dir / "summary.json", summary)
        self.write_index(metadata, summary)
        return summary

    async def run(self):
        self.ensure_storage()
        self.comic_dir = self.output / self.args.comic
        self.comic_dir.mkdir(parents=True, exist_ok=True)
        logger = logging.FileHandler(self.comic_dir / "crawl.log", encoding="utf-8")
        logger.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        LOG.addHandler(logger)
        with RunLock(self.comic_dir / ".crawl.lock"):
            metadata = parse_detail(await asyncio.to_thread(self.request_text, ORIGIN + "/Comic/comicInfo/id/" + self.args.comic), self.args.comic)
            if not metadata["chapters"]:
                raise ValueError("EMPTY_DIRECTORY")
            atomic_json(self.comic_dir / "comic.json", metadata)
            LOG.info("DIRECTORY %s total=%d public=%d restricted=%d output=%s", metadata["title"], len(metadata["chapters"]), sum(not c["locked"] for c in metadata["chapters"]), sum(c["locked"] for c in metadata["chapters"]), self.comic_dir)
            old = load_json(self.comic_dir / "summary.json", {})
            current_ids = {c["id"] for c in metadata["chapters"]}
            rows = {r["id"]: r for r in old.get("chapters", []) if r.get("id") in current_ids}
            for chapter in metadata["chapters"]:
                if chapter["locked"]:
                    rows[chapter["id"]] = {"id": chapter["id"], "index": chapter["index"], "title": chapter["title"], "status": "app_only" if chapter.get("appOnly") else "locked", "url": chapter["url"]}
            selected = [c for c in metadata["chapters"] if not c["locked"] and c["index"] >= self.args.start and (not self.args.end or c["index"] <= self.args.end)]
            if self.args.limit:
                selected = selected[:self.args.limit]
            cover_file = old.get("coverFile", "")
            if not self.args.metadata_only and metadata.get("cover"):
                try:
                    cover_result = await self.download_image({"url": metadata["cover"]}, self.comic_dir, 0, {"url": metadata["cover"], "file": cover_file})
                    if cover_result.get("status") == "complete":
                        cover_file = cover_result["file"]
                except StorageFull:
                    raise
                except Exception as error:
                    LOG.warning("COVER_FAILED: %s", error)
            self.save_summary(metadata, list(rows.values()), "metadata_only" if self.args.metadata_only else "running", cover_file)
            if self.args.metadata_only:
                return 0
            try:
                from playwright.async_api import async_playwright
            except ImportError as error:
                raise RuntimeError("Install requirements-crawler.txt: python -m pip install -r requirements-crawler.txt") from error
            async with async_playwright() as playwright:
                options = {"headless": True}
                executable = self.args.browser or os.environ.get("EDGE_PATH") or os.environ.get("PLAYWRIGHT_EXECUTABLE_PATH")
                if not executable and os.name == "nt":
                    candidate = Path("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")
                    if candidate.exists():
                        executable = str(candidate)
                if executable:
                    options["executable_path"] = executable
                browser = await playwright.chromium.launch(**options)
                context = await browser.new_context(user_agent=USER_AGENT, viewport={"width": 1100, "height": 1000}, locale="zh-CN")
                async def route_handler(route):
                    if route.request.resource_type in ("media", "font"):
                        await route.abort()
                    else:
                        await route.continue_()
                await context.route("**/*", route_handler)
                pending = asyncio.Queue()
                for position, chapter in enumerate(selected, 1):
                    pending.put_nowait((position, chapter))
                async def chapter_worker():
                    page = await context.new_page()
                    try:
                        while not pending.empty():
                            try:
                                position, chapter = pending.get_nowait()
                            except asyncio.QueueEmpty:
                                return
                            LOG.info("CHAPTER_START %d/%d #%d %s cid=%s", position, len(selected), chapter["index"], chapter["title"], chapter["id"])
                            try:
                                row = await self.crawl_chapter(page, chapter)
                            except StorageFull:
                                raise
                            except ChapterRestricted as error:
                                row = {"id": chapter["id"], "index": chapter["index"], "title": chapter["title"], "status": "restricted", "reason": str(error), "url": chapter["url"]}
                            except Exception as error:
                                row = {"id": chapter["id"], "index": chapter["index"], "title": chapter["title"], "status": "failed", "error": str(error), "url": chapter["url"]}
                                LOG.exception("CHAPTER_FAILED cid=%s", chapter["id"])
                            rows[chapter["id"]] = row
                            summary = self.save_summary(metadata, list(rows.values()), "running", cover_file)
                            LOG.info("CHAPTER_END cid=%s status=%s images=%d complete=%d/%d bytes=%d", chapter["id"], row["status"], row.get("imageCount", 0), summary["completedChapters"], summary["publicChapters"], summary["downloadedBytes"])
                            await asyncio.sleep(self.args.delay)
                    finally:
                        await page.close()
                tasks = [asyncio.create_task(chapter_worker()) for _ in range(self.args.chapter_workers)]
                try:
                    await asyncio.gather(*tasks)
                except StorageFull:
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    self.save_summary(metadata, list(rows.values()), "storage_low", cover_file)
                    raise
                except (KeyboardInterrupt, asyncio.CancelledError):
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    self.save_summary(metadata, list(rows.values()), "interrupted", cover_file)
                    raise
                finally:
                    await context.close()
                    await browser.close()
            selected_failed = any(rows.get(c["id"], {}).get("status") != "complete" for c in selected)
            full_selection = not self.args.limit and self.args.start == 1 and not self.args.end
            all_public_complete = all(rows.get(c["id"], {}).get("status") == "complete" for c in metadata["chapters"] if not c["locked"])
            status = "complete" if full_selection and all_public_complete else ("partial" if not selected_failed else "incomplete")
            summary = self.save_summary(metadata, list(rows.values()), status, cover_file)
            LOG.info("FINISHED status=%s chapters=%d/%d images=%d bytes=%d failed=%d", status, summary["completedChapters"], summary["publicChapters"], summary["downloadedImages"], summary["downloadedBytes"], summary["failedChapters"])
            return 2 if selected_failed else 0


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="下载一部腾讯动漫的完整公开章节和原图，默认支持断点续传。")
    parser.add_argument("--comic", default="644371", help="漫画数字 ID 或腾讯漫画详情页 URL")
    parser.add_argument("--output", default=str(ROOT / "downloads"), help="资源根目录；每部漫画使用 ID 子目录")
    parser.add_argument("--workers", type=int, default=2, choices=range(1, 5), help="同时下载图片数，默认 2")
    parser.add_argument("--chapter-workers", type=int, default=2, choices=range(1, 3), help="并行读取章节数，默认 2，上限 2")
    parser.add_argument("--retries", type=int, default=2, choices=range(0, 6), help="失败后的重试次数")
    parser.add_argument("--timeout", type=int, default=30, help="HTTP/页面超时秒数")
    parser.add_argument("--delay", type=float, default=0.5, help="章节之间间隔秒数")
    parser.add_argument("--reserve-mb", type=int, default=512, help="磁盘最低保留空间 MB")
    parser.add_argument("--start", type=int, default=1, help="目录序号起点（包括受限条目的序号）")
    parser.add_argument("--end", type=int, default=0, help="目录序号终点，0 表示全部")
    parser.add_argument("--limit", type=int, default=0, help="仅下载前 N 个符合条件的公开章节，0 表示全部")
    parser.add_argument("--metadata-only", action="store_true", help="只保存整部目录")
    parser.add_argument("--refresh", action="store_true", help="刷新图片地址，已校验文件继续复用")
    parser.add_argument("--browser", help="Edge/Chrome/Chromium 可执行文件绝对路径")
    args = parser.parse_args(argv)
    match = re.search(r"/id/([0-9]+)", args.comic)
    args.comic = match[1] if match else args.comic
    if not re.fullmatch(r"[1-9][0-9]{0,11}", args.comic):
        parser.error("--comic requires a numeric comic ID or detail URL")
    if args.start < 1 or args.end < 0 or (args.end and args.end < args.start) or args.limit < 0 or args.reserve_mb < 0 or args.delay < 0 or args.timeout < 5:
        parser.error("invalid range, storage reserve, delay or timeout")
    return args


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", stream=sys.stdout)
    args = parse_args(argv)
    crawler = Crawler(args)
    try:
        return asyncio.run(crawler.run())
    except KeyboardInterrupt:
        LOG.info("INTERRUPTED: rerun the same command to resume")
        return 130
    except Exception as error:
        LOG.exception("CRAWL_STOPPED: %s", error)
        return 1
    finally:
        crawler.executor.shutdown(wait=True, cancel_futures=True)


if __name__ == "__main__":
    raise SystemExit(main())
