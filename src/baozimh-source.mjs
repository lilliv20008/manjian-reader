// 包子漫画图源：目录 + 整话原图（含 VIP 话，无需登录）。
// 站点 https://baozimh.org，数据接口 https://v2.apikk.top。
// 章节图片是站点自己的混淆字符串，解密逻辑在 /assets/runtime/chapter-decoder.js 里，
// 本模块把那份脚本放进 node:vm 沙箱里跑，调用它的 window.__cimg.r(cipher)。
import https from 'node:https';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
export const BAOZIMH_ORIGIN = 'https://baozimh.org';
export const BAOZIMH_API = 'https://v2.apikk.top';
export const BAOZIMH_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const IMAGE_HOSTS = ['6wm.top', 'baozimh.org'];

export class BaozimhError extends Error {
  constructor(code, message, status = 502) { super(message); this.name = 'BaozimhError'; this.code = code; this.status = status; }
}

export function isBaozimhImage(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return IMAGE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
  } catch { return false; }
}

// node 内置 fetch(undici) 连这两个域会 ETIMEDOUT，https.request 正常。
const agent = new https.Agent({keepAlive: true, maxSockets: 8, timeout: 30000});
export function httpGet(url, {headers = {}, timeout = 25000} = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {method: 'GET', family: 4, timeout, headers, agent}, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode, type: String(res.headers['content-type'] || ''), body: Buffer.concat(chunks)}));
    });
    req.on('error', (e) => reject(new BaozimhError('NETWORK', '图源网络错误：' + e.message)));
    req.on('timeout', () => req.destroy(new BaozimhError('NETWORK', '图源响应超时')));
    req.end();
  });
}

async function getJson(url) {
  const res = await httpGet(url, {headers: {'User-Agent': BAOZIMH_UA, Referer: BAOZIMH_ORIGIN + '/', Accept: 'application/json'}});
  if (res.status !== 200) throw new BaozimhError('UPSTREAM', '图源返回 ' + res.status);
  let data;
  try { data = JSON.parse(res.body.toString('utf8')); } catch { throw new BaozimhError('UPSTREAM', '图源返回了无法解析的数据'); }
  if (data && data.code !== undefined && data.code !== 0 && data.code !== 200) throw new BaozimhError('UPSTREAM', '图源提示：' + (data.msg || data.message || data.code));
  return data;
}

async function getHtml(url) {
  const res = await httpGet(url, {headers: {'User-Agent': BAOZIMH_UA, Accept: 'text/html,application/xhtml+xml'}});
  if (res.status !== 200) throw new BaozimhError('UPSTREAM', '图源返回 ' + res.status);
  return res.body.toString('utf8');
}

const stripTags = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

// 搜索页 /s?q=  直接服务端渲染出结果卡片
export function parseSearchHtml(html) {
  const items = [];
  const seen = new Set();
  const cardRe = /<a href="\/manga\/([a-z0-9][a-z0-9-]*)"[^>]*>[\s\S]{0,600}?<img[^>]*src="([^"]*)"[\s\S]{0,600}?<h3 class="cardtitle"[^>]*>([\s\S]*?)<\/h3>/g;
  let m;
  while ((m = cardRe.exec(html))) {
    const slug = m[1];
    if (seen.has(slug)) continue;
    seen.add(slug);
    items.push({id: slug, slug, title: stripTags(m[3]), cover: m[2].startsWith('http') ? m[2] : BAOZIMH_ORIGIN + m[2], author: '', tags: [], latestChapter: '', status: ''});
  }
  return items;
}

export function parseMangaHtml(html, slug) {
  const midMatch = html.match(/data-mid="(\d+)"/);
  if (!midMatch) throw new BaozimhError('NOT_FOUND', '漫画不存在或已下架', 404);
  const title = stripTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]).replace(/\s*(?:連載中|已完結|連載|完結)\s*$/, '').trim();
  const status = stripTags((html.match(/<h1[^>]*>[\s\S]*?<span[^>]*>(\s*(?:連載中|已完結|連載|完結)\s*)<\/span>/) || [])[1]);
  const author = stripTags((html.match(/作者：<\/span>\s*<a[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/) || [])[1]);
  const genre = stripTags((html.match(/類型：<\/span>\s*<a[^>]*>[\s\S]*?<span>([\s\S]*?)<\/span>/) || [])[1]);
  const tags = [...html.matchAll(/<a href="\/manga-tag\/[^"]*">\s*<span[^>]*>\s*#([^<]+)<\/span>/g)].map((x) => stripTags(x[1])).filter(Boolean);
  const description = stripTags((html.match(/<p class="text-sm text-foreground\/90[^"]*">([\s\S]*?)<\/p>/) || [])[1]);
  const cover = (html.match(/<meta property="og:image" content="([^"]+)"/) || [])[1] || '';
  const updated = (html.match(/<meta property="og:updated_time" content="([^"]+)"/) || [])[1] || '';
  return {id: slug, slug, mid: midMatch[1], title, author, status, tags: [genre, ...tags].filter(Boolean), description, cover, updated, chapters: []};
}

// 章节列表：attributes.slug 形如 "0_1065"，0 是分组（单话），1065 是话序号；第一个 0_0 是第1话。
export function parseChapters(payload) {
  const list = payload?.data?.chapters;
  if (!Array.isArray(list)) throw new BaozimhError('UPSTREAM', '图源没有返回章节列表');
  const rows = list.map((row, i) => {
    const a = row.attributes || {};
    const order = Number(a.order ?? i);
    return {
      id: String(row.id),
      cid: String(row.id),
      index: order,
      title: stripTags(a.title) || ('第' + (order + 1) + '话'),
      isAd: Boolean(a.isAd),
      updated: a.updatedAt || '',
      slug: a.slug || '',
    };
  }).filter((c) => c.cid);
  rows.sort((a, b) => a.index - b.index);
  rows.forEach((c, i) => { c.index = i + 1; });
  return rows;
}

// —— 图片解密 ——
let decoderPromise = null;
export async function loadDecoder(decoderPath = path.join(rootDir, 'vendor', 'baozimh-decoder.js')) {
  if (decoderPromise) return decoderPromise;
  decoderPromise = (async () => {
    const code = await readFile(decoderPath, 'utf8');
    const page = {href: BAOZIMH_ORIGIN + '/', hostname: 'baozimh.org', host: 'baozimh.org', origin: BAOZIMH_ORIGIN, pathname: '/', search: ''};
    const sandbox = {
      window: {},
      document: {querySelector: () => null, createElement: () => ({}), domain: 'baozimh.org', referrer: BAOZIMH_ORIGIN + '/', title: '包子漫画', cookie: ''},
      navigator: {userAgent: BAOZIMH_UA, languages: ['zh-CN', 'zh'], platform: 'Win32'},
      location: page,
      localStorage: {getItem: () => null, setItem: () => {}},
      TextDecoder,
      TextEncoder,
      // 页面里的 atob 会把结果当作 latin1 字符串处理
      atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
      btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
      console: {log: () => {}, warn: () => {}, error: () => {}},
      setTimeout, clearTimeout, Math, JSON, Date, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.window.location = page;
    sandbox.window.document = sandbox.document;
    sandbox.window.navigator = sandbox.navigator;
    sandbox.window.window = sandbox.window;
    sandbox.window.localStorage = sandbox.localStorage;
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, {filename: 'baozimh-decoder.js'});
    const api = sandbox.window.__cimg;
    if (!api || typeof api.r !== 'function') throw new BaozimhError('DECODER', '图片解密器初始化失败');
    return api;
  })();
  return decoderPromise;
}

export async function decodeImages(cipher) {
  const api = await loadDecoder();
  const list = await api.r(String(cipher || ''));
  if (!Array.isArray(list)) throw new BaozimhError('DECODER', '图片列表解析失败');
  return list.map((x) => String(x && x.url || '')).filter(Boolean);
}

// url 里的 /scomic/<slug>/0/<chdir>/N.webp 前面按线路加域名
export function imageUrls(paths, {line = 2} = {}) {
  const host = line === 2 ? 'https://c-nd2-1.6wm.top' : 'https://c-nd3-1.6wm.top';
  return paths.map((p) => (p.startsWith('http') ? p : host + (p.startsWith('/') ? p : '/' + p)));
}

export function createBaozimhSource(options = {}) {
  const api = String(options.api || BAOZIMH_API).replace(/\/$/, '');
  const origin = String(options.origin || BAOZIMH_ORIGIN).replace(/\/$/, '');
  const catalogCache = new Map();
  const detailCache = new Map();
  const chapterCache = new Map();
  const ttl = {catalog: 10 * 60e3, detail: 60 * 60e3, chapter: 12 * 3600e3};

  const pick = (map, key, t) => {
    const hit = map.get(key);
    if (hit && Date.now() - hit.at < t) return hit.value;
    return null;
  };
  const put = (map, key, value) => { map.set(key, {at: Date.now(), value}); if (map.size > 200) map.delete(map.keys().next().value); return value; };

  async function searchPage(keyword, page = 1) {
    const url = origin + '/s?q=' + encodeURIComponent(keyword) + (page > 1 ? '&page=' + page : '');
    return parseSearchHtml(await getHtml(url));
  }

  // 首页推荐位就是 SSR 卡片流，直接解析；翻页时去 /manga 列表页
  async function ranking(page = 1) {
    if (page <= 1) return parseSearchHtml(await getHtml(origin + '/'));
    return parseSearchHtml(await getHtml(origin + '/manga?page=' + page));
  }

  async function catalog({keyword = '', page = 1} = {}) {
    const key = keyword + '|' + page;
    const cached = pick(catalogCache, key, ttl.catalog);
    if (cached) return cached;
    const items = keyword ? await searchPage(keyword, page) : await ranking(page);
    return put(catalogCache, key, {items, page, total: items.length, keyword});
  }

  async function detail(id) {
    const cached = pick(detailCache, id, ttl.detail);
    if (cached) return cached;
    const html = await getHtml(origin + '/manga/' + encodeURIComponent(id));
    const meta = parseMangaHtml(html, id);
    const payload = await getJson(api + '/api/manga/get?mid=' + encodeURIComponent(meta.mid) + '&mode=all');
    const chapters = parseChapters(payload);
    if (!chapters.length) {
      const e = new BaozimhError('CHAPTERS_GONE', '这本漫画的章节在包子漫画已下架，换个图源或搜同名的其他版本试试', 404);
      e.comic = {...meta, source: 'baozimh', chapters: [], totalChapters: 0};
      throw e;
    }
    const apiData = payload?.data || {};
    const apiTags = (Array.isArray(apiData.tagsM) ? apiData.tagsM : []).map((t) => stripTags(t?.name || t?.title || t || '')).filter(Boolean);
    const comic = {
      ...meta,
      title: meta.title || stripTags(apiData.title),
      cover: meta.cover || apiData.cover || '',
      description: meta.description || stripTags(apiData.desc),
      status: meta.status || stripTags(apiData.status),
      tags: [...new Set([...(meta.tags || []), ...apiTags])],
      source: 'baozimh',
      totalChapters: chapters.length,
      chapters,
      latestChapter: chapters[chapters.length - 1].title,
      firstChapter: chapters[0],
    };
    return put(detailCache, id, comic);
  }

  async function chapter(id, cid) {
    const key = id + ':' + cid;
    const cached = pick(chapterCache, key, ttl.chapter);
    if (cached) return cached;
    const comic = await detail(id);
    const meta = comic.chapters.find((c) => c.cid === String(cid));
    if (!meta) throw new BaozimhError('CHAPTER_NOT_FOUND', '找不到这一话', 404);
    const payload = await getJson(api + '/api/v2/chapter/getinfo?m=' + encodeURIComponent(comic.mid) + '&c=' + encodeURIComponent(cid));
    const info = payload?.data?.info;
    if (!info) throw new BaozimhError('CHAPTER_NOT_FOUND', '这一话暂时打不开', 404);
    const cipher = info?.images?.images;
    const paths = await decodeImages(cipher);
    const line = Number(info?.images?.line || 2);
    const images = imageUrls(paths, {line}).map((url, i) => ({url, index: i + 1, width: 0, height: 0}));
    if (!images.length) throw new BaozimhError('CHAPTER_EMPTY', '这一话没有图片', 502);
    const pos = comic.chapters.findIndex((c) => c.cid === String(cid));
    const result = {
      comicId: id,
      comicTitle: String(comic.title || '').replace(/\s*(?:連載中|已完結|連載|完結)\s*$/, ''),
      chapterId: String(cid),
      index: meta.index,
      title: stripTags(info.title) || meta.title,
      images,
      preview: false,
      locked: false,
      vipStatus: 0,
      canRead: true,
      prevCid: pos > 0 ? comic.chapters[pos - 1].cid : null,
      nextCid: pos >= 0 && pos < comic.chapters.length - 1 ? comic.chapters[pos + 1].cid : null,
      source: 'baozimh',
      origin: origin + '/manga/' + id + '/' + (meta.slug || '0_' + pos),
    };
    return put(chapterCache, key, result);
  }

  return {
    name: 'baozimh',
    catalog,
    detail,
    chapter,
    async health() { return {ok: true, name: 'baozimh', origin, decoder: Boolean(decoderPromise)}; },
    async close() {},
    clearCache() { catalogCache.clear(); detailCache.clear(); chapterCache.clear(); },
  };
}
