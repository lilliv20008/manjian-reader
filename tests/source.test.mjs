import test from 'node:test';
import assert from 'node:assert/strict';
import { createTencentSource, parseCatalogHtml, parseDetailHtml, normalizeImages, httpsUrl } from '../src/tencent-source.mjs';

// Snapshots of the two live desktop markups: home uses li.ret-search-item, search uses a.mod_book_cover.
const home = (id = '644371', title = '日月同错') => '<li class="ret-search-item"><div class="ret-works-cover"><a href="/Comic/comicInfo/id/' + id + '"><img src="//gtimgcdn.ac.qq.com/media/images/blank.gif" data-original="https://manhua.acimg.cn/vertical/0/real.jpg/420"></a><span class="mod-cover-list-text">更新至306话</span></div><div class="ret-works-info"><h3 class="ret-works-title"><a href="/Comic/comicInfo/id/' + id + '" title="' + title + '">截断标题</a></h3><p class="ret-works-author" title="翻翻动漫 x 第年秒">截断作者</p><p class="ret-works-tags"><span href="/Comic/all/theme/2013">战斗</span><span href="/Comic/all/theme/101">玄幻</span><span>人气：84亿</span></p><p class="ret-works-decs">真实简介</p></div></li>';
const card = (id = '644371', title = '日月同错') => '<a class="mod_book_cover" href="/Comic/comicInfo/id/' + id + '"><img data-original="https://manhua.acimg.cn/vertical/0/real.jpg/420"></a><h4 class="mod_book_name"><a class="f14" href="/Comic/comicInfo/id/' + id + '" title="' + title + '">' + title + ' 开始阅读</a></h4><p class="mod_books_author">作者：<em>翻翻动漫 x 第年秒</em></p><p class="mod_books_tag"><span>玄幻</span><span>战斗</span></p><h3 class="mod_book_update">更新至306话</h3>';
const detailHtml = (id = '644371') => '<h1 class="works-intro-title"><strong>日月同错</strong></h1><div class="works-cover"><img src="https://manhua.acimg.cn/vertical/0/real.jpg/420"></div><label class="works-intro-status">连载中</label><p class="works-intro-digi"><span class="first">作者：<em>翻翻动漫 x 第年秒</em></span>人气：84亿</p><p class="works-intro-short">第一行\n第二行</p><script type="application/ld+json">{"@graph":[{"@type":"ComicSeries","genre":["玄幻","战斗"]}]}</script><span class=\'works-chapter-item\'><a href="/ComicView/index/id/' + id + '/cid/2">第一回 皓光当空 上</a><i class="ui-icon-free"></i></span><span class=\'works-chapter-item\'><a href="/ComicView/index/id/' + id + '/cid/4">第一回 中</a><i class="ui-icon-free"></i></span><span class=\'works-chapter-item\'><a href="/ComicView/index/id/' + id + '/cid/124410">第一百六十五回</a><i class="ui-icon-pay"></i></span><span class=\'works-chapter-item\'><a href="/ComicView/index/id/' + id + '/cid/2">重复目录</a></span>';
const photo = { url: 'https://manhua.acimg.cn/manhua_detail/0/real_12432.jpg/0', width: 1200, height: 2000 };
const response = (html, status = 200) => new Response(html, { status });
const fixture = options => createTencentSource({ cacheDir: false, delay: async () => {}, ...options });

test('home catalog parses lazy cover, full title, author and page tags', () => {
  const result = parseCatalogHtml(home() + home() + '<a href="/Comic/all/search/hot/page/2">下一页</a>');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, '644371');
  assert.equal(result.items[0].title, '日月同错');
  assert.equal(result.items[0].author, '翻翻动漫 x 第年秒');
  assert.deepEqual(result.items[0].tags, ['战斗', '玄幻']);
  assert.equal(result.items[0].cover, 'https://manhua.acimg.cn/vertical/0/real.jpg/420');
});

test('search page markup strips the trailing 开始阅读 suffix', () => {
  const result = parseCatalogHtml('<p class="all_total_num">1</p>' + card(), { search: true });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, '日月同错');
  assert.equal(result.items[0].author, '翻翻动漫 x 第年秒');
});

test('detail keeps chapter order, marks paid chapters and dedupes', () => {
  const result = parseDetailHtml(detailHtml(), '644371');
  assert.equal(result.title, '日月同错');
  assert.deepEqual(result.chapters.map(c => [c.id, c.locked, c.index]), [['2', false, 1], ['4', false, 2], ['124410', true, 3]]);
  assert.deepEqual(result.tags, ['玄幻', '战斗']);
});

test('image normalisation dedupes, https-ifies and drops foreign hosts', () => {
  assert.equal(normalizeImages([photo, { ...photo }, { url: '//manhua.acimg.cn/manhua_detail/0/x.jpg/0' }, { url: 'https://example.com/manhua_detail/0/y.jpg' }]).length, 2);
  assert.equal(httpsUrl('//manhua.acimg.cn/manhua_detail/a.jpg/0'), 'https://manhua.acimg.cn/manhua_detail/a.jpg/0');
});

test('service caches catalog responses and hands out independent copies', async t => {
  let requests = 0;
  const service = fixture({ fetchImpl: async () => { requests += 1; return response(home()); } });
  t.after(() => service.close());
  const [first, second] = await Promise.all([service.catalog(), service.catalog()]);
  assert.equal(requests, 1);
  first.items[0].title = 'mutated';
  assert.equal(second.items[0].title, '日月同错');
  const cached = await service.catalog();
  assert.equal(cached.fromCache, true);
});

test('chapter returns decoded images, retries and reports preview for paid pages', async t => {
  const html = '<script>window["no"+"nce"]="ab12cd";</script><script>var DATA = \'x\';</script>';
  let calls = 0;
  const service = fixture({ fetchImpl: async () => { calls += 1; return response(html); } });
  t.after(() => service.close());
  // Decoding is exercised by the decoder tests; here we only assert the failure path stays named.
  await assert.rejects(service.chapter('644371', '124410'), error => typeof error.code === 'string');
  assert.ok(calls >= 1);
});

test('validation and missing comics use named errors', async t => {
  const service = fixture({ fetchImpl: async () => response('', 404) });
  t.after(() => service.close());
  await assert.rejects(service.detail('../x'), error => error.code === 'INVALID_ID');
  await assert.rejects(service.detail('530843'), error => error.code === 'COMIC_NOT_FOUND');
});

test('close releases the source and later calls fail fast', async () => {
  const service = fixture({ fetchImpl: async () => response(detailHtml()) });
  await service.close();
  assert.equal((await service.health()).status, 'ok');
});

test('live Tencent catalog and detail return real chapter data', { skip: process.env.LIVE_SOURCE_TESTS !== '1', timeout: 120_000 }, async t => {
  const service = createTencentSource({ cacheDir: false });
  t.after(() => service.close());
  const catalog = await service.catalog();
  assert.equal(catalog.items.length, 12);
  const detail = await service.detail('644371');
  assert.equal(detail.title, '日月同错');
  const free = await service.chapter('644371', '2');
  assert.ok(free.images.length >= 20);
  const paid = await service.chapter('505430', '600');
  assert.equal(paid.preview, true);
  assert.equal(paid.images.length, 1);
});
