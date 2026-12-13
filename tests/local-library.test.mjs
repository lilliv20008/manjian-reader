import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLocalLibrary } from '../src/local-library.mjs';

const URL = 'https://manhua.acimg.cn/manhua_detail/0/page_12432.jpg/0';
const URL2 = 'https://manhua.acimg.cn/manhua_detail/0/page_12433.jpg/0';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh4QAAAAASUVORK5CYII=', 'base64');
const json = async (file, data) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(data), 'utf8'); };

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'manhua-library-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = options.id || '644371';
  const base = path.join(root, id);
  const folder = 'chapters/0001_2_第一回';
  const metadata = { id, title: '日月同错', author: '翻翻动漫 x 第年秒', cover: 'https://manhua.acimg.cn/vertical/0/cover.jpg/420', description: '本地漫画', tags: ['玄幻'], status: '连载中', sourceUrl: 'https://ac.qq.com/Comic/comicInfo/id/' + id, chapters: [ { id: '2', index: 1, title: '第一回', locked: false, url: 'https://ac.qq.com/ComicView/index/id/' + id + '/cid/2' }, { id: '3', index: 2, title: '第二回', locked: false, url: 'https://ac.qq.com/ComicView/index/id/' + id + '/cid/3' }, { id: '4', index: 3, title: '付费篇', locked: true, url: 'https://ac.qq.com/ComicView/index/id/' + id + '/cid/4' } ] };
  const summary = { chapters: options.incomplete ? [] : [{ id: '2', index: 1, status: 'complete', folder }] };
  const manifest = { comicId: id, chapterId: '2', title: '第一回', status: 'complete', expectedImages: 1, images: [{ url: URL, file: '0001.png', width: 1, height: 1, bytes: PNG.length, status: 'complete' }] };
  await json(path.join(base, 'comic.json'), metadata);
  await json(path.join(base, 'summary.json'), summary);
  await json(path.join(base, folder, 'chapter.json'), manifest);
  await writeFile(path.join(base, folder, '0001.png'), PNG);
  return { root, base, id, folder, metadata, summary, manifest, library: createLocalLibrary({ roots: [root] }) };
}

async function bumpSummary(f, value = f.summary) {
  const file = path.join(f.base, 'summary.json');
  await json(file + '.new', value);
  await rename(file + '.new', file);
  const future = new Date(Date.now() + 5000);
  await utimes(file, future, future);
}

test('complete local comic exposes catalog, full metadata, chapter originals, image MIME and counts', async t => {
  const f = await fixture(t);
  const catalog = await f.library.catalog();
  assert.equal(catalog.items.length, 1);
  assert.equal(catalog.items[0].title, '日月同错');
  assert.equal(catalog.items[0].localChapters, 1);
  assert.equal(catalog.items[0].latestChapter, '已下载 1 章');
  assert.equal(catalog.page, 1);
  assert.equal(catalog.local, true);
  assert.equal(catalog.fromCache, true);
  assert.equal(catalog.hasMore, false);
  const detail = await f.library.detail(f.id);
  assert.equal(detail.chapters.length, 3);
  assert.equal(detail.localChapters, 1);
  assert.equal(detail.chapters[0].localAvailable, true);
  assert.equal(detail.chapters[1].localAvailable, false);
  assert.equal(detail.chapters[2].locked, true);
  const chapter = await f.library.chapter(f.id, '2');
  assert.deepEqual(chapter.images, [{ url: URL, width: 1, height: 1 }]);
  assert.equal(chapter.locked, false);
  assert.equal(chapter.localAvailable, true);
  assert.equal(chapter.local, true);
  assert.equal(chapter.fromCache, true);
  const image = await f.library.image(URL);
  assert.equal(image.type, 'image/png');
  assert.deepEqual(await readFile(image.file), PNG);
  assert.deepEqual(await f.library.health(), { comics: 1, chapters: 1, images: 1, roots: [f.root] });
});

test('metadata without complete chapters remains available but is absent from catalog', async t => {
  const f = await fixture(t, { incomplete: true });
  assert.deepEqual((await f.library.catalog()).items, []);
  assert.equal((await f.library.detail(f.id)).chapters.length, 3);
  assert.equal(await f.library.chapter(f.id, '2'), null);
  assert.equal(await f.library.image(URL), null);
});

test('summary atomic replacement reloads new completed chapter without library restart', async t => {
  const f = await fixture(t, { incomplete: true });
  assert.equal((await f.library.catalog()).items.length, 0);
  await bumpSummary(f, { chapters: [{ id: '2', status: 'complete', folder: f.folder }] });
  assert.equal((await f.library.catalog()).items.length, 1);
  assert.equal((await f.library.chapter(f.id, '2')).images.length, 1);
  await bumpSummary(f, { chapters: [] });
  assert.equal(await f.library.chapter(f.id, '2'), null);
  assert.equal((await f.library.catalog()).items.length, 0);
});

test('returned metadata and chapter responses are independent copies', async t => {
  const f = await fixture(t);
  const detail = await f.library.detail(f.id);
  detail.title = 'changed'; detail.tags.push('changed'); detail.chapters[0].title = 'changed';
  const chapter = await f.library.chapter(f.id, '2');
  chapter.images[0].url = 'changed';
  const again = await f.library.detail(f.id);
  assert.equal(again.title, '日月同错');
  assert.deepEqual(again.tags, ['玄幻']);
  assert.equal(again.chapters[0].title, '第一回');
  assert.equal((await f.library.chapter(f.id, '2')).images[0].url, URL);
});

test('partial status, count mismatch, missing file and paid chapter stay unreadable', async t => {
  for (const scenario of ['summary-partial', 'chapter-partial', 'count', 'missing', 'image-partial', 'paid']) {
    await t.test(scenario, async t => {
      const f = await fixture(t);
      if (scenario === 'summary-partial') { f.summary.chapters[0].status = 'in_progress'; await json(path.join(f.base, 'summary.json'), f.summary); }
      if (scenario === 'chapter-partial') f.manifest.status = 'in_progress';
      if (scenario === 'count') f.manifest.expectedImages = 2;
      if (scenario === 'image-partial') f.manifest.images[0].status = 'failed';
      if (scenario === 'missing') await rm(path.join(f.base, f.folder, '0001.png'));
      if (scenario === 'paid') { f.metadata.chapters[0].locked = true; await json(path.join(f.base, 'comic.json'), f.metadata); }
      await json(path.join(f.base, f.folder, 'chapter.json'), f.manifest);
      assert.equal(await f.library.chapter(f.id, '2'), null);
      assert.equal(await f.library.image(URL), null);
    });
  }
});

test('folder traversal, absolute paths and Windows path escapes are excluded', async t => {
  const f = await fixture(t);
  for (const folder of ['../outside', '/tmp/outside', 'C:/outside', 'chapters/../outside', 'chapters/../../outside', 'chapters\\..\\outside']) {
    await bumpSummary(f, { chapters: [{ id: '2', status: 'complete', folder }] });
    assert.equal(await f.library.chapter(f.id, '2'), null, folder);
  }
});

test('image file traversal and unrelated image hosts do not become proxy bindings', async t => {
  for (const value of ['../0001.png', '/tmp/page.png', 'C:/page.png', 'sub/0001.png', '..\\0001.png']) {
    await t.test(value, async t => {
      const f = await fixture(t);
      f.manifest.images[0].file = value;
      await json(path.join(f.base, f.folder, 'chapter.json'), f.manifest);
      assert.equal(await f.library.chapter(f.id, '2'), null);
    });
  }
  const f = await fixture(t);
  f.manifest.images[0].url = 'https://evil.invalid/manhua_detail/0/a.png';
  await json(path.join(f.base, f.folder, 'chapter.json'), f.manifest);
  assert.equal(await f.library.chapter(f.id, '2'), null);
  assert.equal(await f.library.image(f.manifest.images[0].url), null);
});

test('numeric ID allowlist ignores unrelated folders, corrupt manifests and malformed IDs', async t => {
  const f = await fixture(t);
  await json(path.join(f.root, 'private-notes', 'comic.json'), { ...f.metadata, id: '12' });
  await mkdir(path.join(f.root, '12'), { recursive: true });
  await writeFile(path.join(f.root, '12', 'comic.json'), '{broken');
  await json(path.join(f.root, '13', 'comic.json'), { ...f.metadata, id: '14' });
  assert.equal((await f.library.catalog()).items.length, 1);
  assert.equal(await f.library.detail('12'), null);
  assert.equal(await f.library.detail('../644371'), null);
  assert.equal(await f.library.detail('private-notes'), null);
  assert.equal(await f.library.chapter(f.id, '../2'), null);
  assert.equal(await f.library.detail('13'), null);
});

test('directory junctions cannot expose chapter files or ID metadata outside root', async t => {
  const f = await fixture(t);
  const external = await mkdtemp(path.join(tmpdir(), 'manhua-external-'));
  t.after(() => rm(external, { recursive: true, force: true }));
  await json(path.join(external, 'chapter.json'), f.manifest);
  await writeFile(path.join(external, '0001.png'), PNG);
  const link = path.join(f.base, 'chapters', 'linked');
  try { await symlink(external, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { t.skip('Host does not permit directory symlinks'); return; } throw error; }
  await bumpSummary(f, { chapters: [{ id: '2', status: 'complete', folder: 'chapters/linked' }] });
  assert.equal(await f.library.chapter(f.id, '2'), null);
  await symlink(external, path.join(f.root, '55'), process.platform === 'win32' ? 'junction' : 'dir');
  await json(path.join(external, 'comic.json'), { ...f.metadata, id: '55' });
  assert.equal(await f.library.detail('55'), null);
});

test('cached image bindings revalidate removed files and replaced directory links', async t => {
  const f = await fixture(t);
  assert.ok(await f.library.image(URL));
  await rm(path.join(f.base, f.folder, '0001.png'));
  assert.equal(await f.library.image(URL), null);
  assert.equal(await f.library.chapter(f.id, '2'), null);
});

test('coverFile binds original cover URL and rejects traversal', async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.base, 'cover.png'), PNG);
  await bumpSummary(f, { ...f.summary, coverFile: 'cover.png' });
  const cover = await f.library.image(f.metadata.cover);
  assert.equal(cover.type, 'image/png');
  assert.deepEqual(await readFile(cover.file), PNG);
  await bumpSummary(f, { ...f.summary, coverFile: '../cover.png' });
  assert.equal(await f.library.image(f.metadata.cover), null);
});

test('comic metadata mtime refreshes title while keeping completed chapter bindings', async t => {
  const f = await fixture(t);
  assert.equal((await f.library.detail(f.id)).title, '日月同错');
  await json(path.join(f.base, 'comic.json'), { ...f.metadata, title: '更新后的真实标题' });
  const future = new Date(Date.now() + 10000);
  await utimes(path.join(f.base, 'comic.json'), future, future);
  assert.equal((await f.library.detail(f.id)).title, '更新后的真实标题');
  assert.ok(await f.library.chapter(f.id, '2'));
});

test('incremental summary adds a chapter and standalone manifest update or deletion refreshes bindings', async t => {
  const f = await fixture(t);
  assert.equal((await f.library.health()).chapters, 1);
  const secondFolder = 'chapters/0002_3_第二回';
  const secondManifest = { ...f.manifest, chapterId: '3', title: '第二回', images: [{ ...f.manifest.images[0], url: URL2 }] };
  await json(path.join(f.base, secondFolder, 'chapter.json'), secondManifest);
  await writeFile(path.join(f.base, secondFolder, '0001.png'), PNG);
  await bumpSummary(f, { chapters: [...f.summary.chapters, { id: '3', status: 'complete', folder: secondFolder }] });
  assert.equal((await f.library.health()).chapters, 2);
  assert.ok(await f.library.image(URL));
  assert.ok(await f.library.image(URL2));
  const revised = 'https://manhua.acimg.cn/manhua_detail/0/revised_12432.jpg/0';
  await json(path.join(f.base, f.folder, 'chapter.json'), { ...f.manifest, title: '第一回 修订', images: [{ ...f.manifest.images[0], url: revised }] });
  assert.equal((await f.library.chapter(f.id, '2')).title, '第一回 修订');
  assert.equal(await f.library.image(URL), null);
  assert.ok(await f.library.image(revised));
  await rm(path.join(f.base, f.folder, 'chapter.json'));
  assert.equal((await f.library.health()).chapters, 1);
  assert.equal((await f.library.detail(f.id)).chapters[0].localAvailable, false);
  assert.equal(await f.library.chapter(f.id, '2'), null);
  assert.equal(await f.library.image(revised), null);
  assert.ok(await f.library.chapter(f.id, '3'));
});

test('empty and missing roots expose an empty offline library', async () => {
  const library = createLocalLibrary();
  assert.deepEqual(await library.catalog(), { items: [], fromCache: true, local: true, page: 1, hasMore: false });
  assert.equal(await library.detail('644371'), null);
  assert.equal(await library.chapter('644371', '2'), null);
  assert.equal(await library.image(URL2), null);
  assert.deepEqual(await library.health(), { comics: 0, chapters: 0, images: 0, roots: [] });
});
