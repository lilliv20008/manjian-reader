import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {parseSearchHtml, parseMangaHtml, parseChapters, decodeImages, imageUrls, isBaozimhImage, createBaozimhSource} from '../src/baozimh-source.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = (name) => path.join(root, 'tests', 'fixtures', name);

test('parseSearchHtml 读取搜索页卡片', async () => {
  const html = await readFile(fixture('bz-search.html'), 'utf8');
  const items = parseSearchHtml(html);
  assert.ok(items.length >= 10, '应解析出多部作品，实际 ' + items.length);
  const first = items[0];
  assert.match(first.id, /^[a-z0-9-]+$/);
  assert.ok(first.title.length > 0);
  assert.match(first.cover, /^https:\/\//);
});

test('parseMangaHtml 读取标题/作者/状态/标签/简介', async () => {
  const html = await readFile(fixture('bz-manga.html'), 'utf8');
  const comic = parseMangaHtml(html, 'hanghaiwang-weitianrongyilang');
  assert.equal(comic.mid, '226');
  assert.equal(comic.title, '航海王');
  assert.equal(comic.author, '尾田荣一郎');
  assert.equal(comic.status, '連載中');
  assert.ok(comic.tags.includes('热血'));
  assert.ok(comic.description.includes('ONE PIECE'));
});

test('parseChapters 按 order 排序并重排 index', async () => {
  const payload = JSON.parse(await readFile(fixture('bz-chapters.json'), 'utf8'));
  const chapters = parseChapters(payload);
  assert.equal(chapters.length, 12);
  assert.equal(chapters[0].index, 1);
  assert.equal(chapters[0].cid, '922031');
  assert.ok(chapters.every((c, i) => c.index === i + 1));
});

test('decodeImages 解开站点混淆的图片列表', async () => {
  const payload = JSON.parse(await readFile(fixture('bz-chapter.json'), 'utf8'));
  const list = await decodeImages(payload.data.info.images.images);
  assert.equal(list.length, 16);
  assert.match(list[0], /^\/scomic\/hanghaiwang-weitianrongyilang\/0\//);
});

test('imageUrls 按线路拼域名', () => {
  const urls = imageUrls(['/scomic/a/0/1/1.webp'], {line: 2});
  assert.equal(urls[0], 'https://c-nd2-1.6wm.top/scomic/a/0/1/1.webp');
});

test('isBaozimhImage 只放行自有图床', () => {
  assert.equal(isBaozimhImage('https://c-nd2-1.6wm.top/scomic/x.webp'), true);
  assert.equal(isBaozimhImage('https://evil.example.com/x.webp'), false);
  assert.equal(isBaozimhImage('http://c-nd2-1.6wm.top/x.webp'), false);
});

const live = process.env.LIVE_SOURCE_TESTS === '1' ? test : test.skip;
live('live: 包子漫画能取到整话原图', async () => {
  const source = createBaozimhSource();
  const comic = await source.detail('hanghaiwang-weitianrongyilang');
  assert.ok(comic.chapters.length > 1000);
  const chapter = await source.chapter(comic.id, comic.chapters[0].cid);
  assert.ok(chapter.images.length > 10);
  assert.match(chapter.images[0].url, /^https:\/\/c-nd\d-1\.6wm\.top\/scomic\//);
  assert.equal(chapter.preview, false);
});
