import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceError, USER_AGENT, chapterUrl, decodeChapterData, readNonce } from './tencent-decode.mjs';

const ORIGIN = 'https://ac.qq.com';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TTL = { catalog: 10 * 60_000, detail: 60 * 60_000, chapter: 12 * 60 * 60_000 };

export { SourceError, chapterUrl };

/** Dedupe image URLs, keep only real chapter originals on the Tencent CDN. */
export function normalizeImages(list) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const url = toHttps(typeof item === 'string' ? item : item && item.url);
    if (!url || !/^https:\/\/(manhua|manhua\.detail)\.acimg\.cn\/manhua_detail\//.test(url) && !/^https:\/\/manhua\.acimg\.cn\/manhua_detail\//.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, width: Number(item && item.width) || 0, height: Number(item && item.height) || 0, ...(item && item.pid ? { pid: String(item.pid) } : {}) });
  }
  return out;
}

/** Normalise a protocol-relative or path-relative Tencent URL to https. */
export function httpsUrl(value) { return toHttps(value); }
export const genres = Object.freeze({
  '全部': '', '玄幻': '101', '奇幻': '102', '异能': '103', '冒险': '104', '恋爱': '105',
  '剧情': '106', '科幻': '108', '动作': '109', '恐怖': '110', '悬疑': '112', '日常': '113',
  '竞技': '114', '武侠': '115', '历史': '116', '战斗': '2013', '搞笑': '3003',
});

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const unique = values => [...new Set(values.filter(Boolean))];
const copy = value => structuredClone(value);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const comicUrl = id => ORIGIN + '/Comic/comicInfo/id/' + id;

function identifier(value, label = '漫画') {
  const id = String(value ?? '');
  if (!/^\d{1,12}$/.test(id) || Number(id) < 1) throw new SourceError('INVALID_ID', label + '编号无效', 400);
  return id;
}

function toHttps(value, base = ORIGIN) {
  if (!value || /^(?:data|javascript|blob):/i.test(String(value))) return '';
  try {
    const url = new URL(String(value), base);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.protocol = 'https:';
    return url.href;
  } catch { return ''; }
}

/** Minimal attribute/text helpers so the app carries no HTML parser dependency. */
function attrAll(html, name) {
  const out = [];
  const re = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'gi');
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}
/** Comic pages carry a schema.org block that survives layout changes. */
function readJsonLd(html) {
  for (const match of String(html).matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(match[1]);
      const nodes = Array.isArray(data) ? data : [data, ...(Array.isArray(data['@graph']) ? data['@graph'] : [])];
      const comic = nodes.find(n => n && (n['@type'] === 'ComicSeries' || n['@type'] === 'ComicStory'));
      if (comic) return comic;
    } catch { /* Ignore a malformed optional block. */ }
  }
  return {};
}

function stripTags(html) {
  return clean(String(html).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
}

/** Catalog and search rows share one card layout; parse them without executing scripts. */
export function parseCatalogHtml(html, { page = 1, search = false } = {}) {
  const items = [];
  const seen = new Set();
  // Both the shelf pages and the search page wrap each work in <a class="mod_book_cover">.
  const source = String(html);
  const marks = [/<a[^>]*class="[^"]*mod_book_cover[^"]*"/gi, /<li[^>]*class="[^"]*ret-search-item[^"]*"/gi];
  const starts = marks.flatMap(re => [...source.matchAll(re)].map(m => m.index)).sort((a, b) => a - b);
  for (let s = 0; s < starts.length; s += 1) {
    const row = source.slice(starts[s], s + 1 < starts.length ? starts[s + 1] : starts[s] + 2400);
    const id = (row.match(/\/comicInfo\/id\/(\d+)/) || [])[1];
    if (!id || seen.has(id)) continue;
    const image = (row.match(/<img[^>]*>/i) || [''])[0];
    const attr = (name) => (image.match(new RegExp(name + '=["\']([^"\']+)["\']')) || [])[1];
    const cover = toHttps(attr('data-original') || attr('data-src') || attr('src'));
    if (!cover || /blank\.gif/.test(cover)) continue;
    const heading = (row.match(/<a[^>]*class='f14'[^>]*>([^<]+)/i) || [])[1] || (row.match(/title=/i) ? (row.match(/title="([^"]+)"/) || [])[1] : '') || (row.match(/<h[34][^>]*>([^<>]*)</i) || [])[1] || '';
    const title = stripTags(heading).replace(/\s*(?:开始阅读|继续阅读|签约|独家|首发|付费)+\s*$/g, '').trim();
    if (!title || title.length > 80) continue;
    const description = stripTags((row.match(/class="[^"]*ret-works-decs[^"]*"[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '');
    const tagSource = (row.match(/<[a-z]+[^>]*class="[^"]*ret-works-tags?[^"]*"[^>]*>([\s\S]*?)<\/p>/i) || row.match(/<[a-z]+[^>]*class="[^"]*mod_books_tag[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/i) || [])[1] || '';
    const tags = unique([...tagSource.matchAll(/>([^<>]{1,8})</g)].map(m => clean(m[1])))
      .filter(t => t && /^[\u4e00-\u9fa5A-Za-z]{2,6}$/.test(t) && !/^(?:签约|独家|首发|付费|完结|人气|收藏|更新)$/.test(t)).slice(0, 4);
    const authorBlock = row.match(/<[a-z]+[^>]*class="[^"]*(?:ret-works-author|mod_book_author|mod_books_author)[^"]*"[^>]*>([\s\S]*?)<\/(?:a|p|span|div)>/i) || [];
    let author = stripTags((row.match(/class="[^"]*(?:ret-works-author|mod_book_author|mod_books_author)[^"]*"[^>]*title="([^"]+)"/i) || [])[1] || authorBlock[1] || '')
      .replace(/^作者[:：]\s*/, '')
      .replace(/\s*(?:人气[:：]|热度[:：]|点击[:：]|[\d.]+\s*[亿万]).*$/, '')
      .replace(/\s*(?:签约|独家)+\s*$/, '').trim();
    for (let guard = 0; guard < 6 && author; guard += 1) {
      const tail = tags.find(t => author.endsWith(' ' + t) || author.endsWith(String.fromCharCode(12288) + t));
      if (!tail) break;
      author = author.slice(0, author.length - tail.length).trim();
    }
    author = author.slice(0, 40);
    const latestChapter = stripTags((row.match(/class="[^"]*(?:mod-cover-list-text|mod_book_update)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|h3)>/) || [])[1] || '');
    items.push({ id, title, author, cover, description: (description || '').slice(0, 160), tags, status: /^全\d+话|已完结/.test(latestChapter) ? '已完结' : '连载中', latestChapter, sourceUrl: comicUrl(id) });
    seen.add(id);
  }
  const pages = [...String(html).matchAll(/\/page\/(\d+)/g)].map(m => Number(m[1]));
  const hasMore = pages.some(n => n > Number(page)) || items.length >= 10;
  const total = Number((String(html).match(/all_total_num[^>]*>\s*(\d+)/) || [])[1] || 0) || null;
  return { items, page: Number(page), hasMore, ...(total ? { total } : {}) };
}

/** Chapter pages embed the image list as an obfuscated payload; the assignment style varies between deploys. */
export function extractData(html) {
  const source = String(html || '');
  const match = source.match(/(?:var|let|const)\s+DATA\s*=\s*(['"])([\s\S]*?)\1\s*;/) || source.match(/DATA\s*=\s*(['"])([\s\S]{200,}?)\1/);
  return match ? match[2] : '';
}

/** The catalog page already lists every chapter, including paid ones and its price state. */
export function parseDetailHtml(html, id) {
  id = identifier(id);
  const title = stripTags((String(html).match(/class="works-intro-title[^"]*"[^>]*>\s*<strong>([\s\S]*?)<\/strong>/) || [])[1] || (String(html).match(/<title>([^<_]+)/) || [])[1] || '');
  if (!title) throw new SourceError('COMIC_NOT_FOUND', '漫画已下架或不存在', 404);
  const chapters = [];
  const seen = new Set();
  const source = String(html);
  const markers = [...source.matchAll(/<span class=['"]works-chapter-item['"]>/g)].map(m => m.index);
  for (let i = 0; i < markers.length; i += 1) {
    const block = source.slice(markers[i], i + 1 < markers.length ? markers[i + 1] : Math.min(source.length, markers[i] + 900));
    const cidMatch = block.match(/\/cid\/(\d+)/);
    if (!cidMatch || seen.has(cidMatch[1])) continue;
    seen.add(cidMatch[1]);
    const titleHtml = (block.match(/<a[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '';
    chapters.push({
      id: cidMatch[1],
      title: stripTags(titleHtml),
      locked: !/ui-icon-free/.test(block),
      index: chapters.length + 1,
      url: chapterUrl(id, cidMatch[1]),
    });
  }
  const ld0 = readJsonLd(String(html));
  const cover = toHttps((String(html).match(/class="works-cover[\s\S]{0,900}?(?:src|data-src)="([^"]+)"/) || [])[1] || ld0.image || (String(html).match(/<meta property="og:image" content="([^"]+)"/) || [])[1]);
  const digi = (String(html).match(/<p class="works-intro-digi">([\s\S]*?)<\/p>/) || [])[1] || '';
  const author = stripTags((digi.match(/作者[:：]\s*<em[^>]*>([\s\S]*?)<\/em>/) || [])[1] || (digi.match(/class="first"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '').replace(/^作者[:：]\s*/, '').replace(/\s*(?:签约|独家)+\s*$/, '').trim();
  const description = stripTags((String(html).match(/<p class="works-intro-short[^"]*"[^>]*>([\s\S]*?)<\/p>/) || [])[1] || ld0.description || '');
  const ld = readJsonLd(String(html));
  const tags = unique((Array.isArray(ld.genre) ? ld.genre.map(clean) : [ld.genre].filter(Boolean).map(clean))).slice(0, 6);
  const status = stripTags((String(html).match(/<label class="works-intro-status">([\s\S]*?)<\/label>/) || [])[1] || '') || (/Completed/.test(ld.creativeWorkStatus || '') ? '已完结' : '连载中');
  const payCount = chapters.filter(c => c.locked).length;
  return {
    id, title, author, cover, description,
    tags: tags.filter(t => /^[\u4e00-\u9fa5]{2,6}$/.test(t)).slice(0, 6),
    status: /完结/.test(status) ? '已完结' : '连载中',
    latestChapter: chapters.at(-1)?.title || '',
    updatedAt: new Date().toISOString(),
    sourceUrl: comicUrl(id),
    chapters,
    totalChapters: chapters.length,
    payChapters: payCount,
    freeChapters: chapters.length - payCount,
  };
}

class RequestQueue {
  active = 0;
  waiting = [];
  async run(fn) {
    if (this.active >= 3) await new Promise(r => this.waiting.push(r));
    else this.active += 1;
    try { return await fn(); }
    finally { const next = this.waiting.shift(); if (next) next(); else this.active -= 1; }
  }
}

export function createTencentSource(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const cacheDir = options.cacheDir === false ? null : resolve(options.cacheDir || (process.env.DATA_DIR ? join(process.env.DATA_DIR, 'source-cache') : join(ROOT, 'data/source-cache')));
  const ttl = { ...DEFAULT_TTL, ...options.ttl };
  const now = options.now || Date.now;
  const queue = new RequestQueue();
  const memory = new Map();
  const inflight = new Map();
  const metrics = { updatedAt: null, lastError: null, requests: 0, cacheHits: 0 };
  // 已购买的腾讯动漫账号 Cookie（可选）：带上它，付费章节会返回整话原图而不是首页预览。
  let accountCookie = clean(options.cookie || process.env.QQ_COOKIE || '').replace(/[\r\n]/g, '').slice(0, 4000);
  const currentCookie = () => accountCookie;
  function setCookie(value) {
    accountCookie = clean(value || '').replace(/[\r\n]/g, '').slice(0, 4000);
    memory.clear();
    return { hasCookie: Boolean(accountCookie), length: accountCookie.length };
  }

  const cachePath = key => join(cacheDir, createHash('sha256').update(key).digest('hex') + '.json');
  async function getCached(key) {
    if (memory.has(key)) return memory.get(key);
    if (!cacheDir) return null;
    try {
      const entry = JSON.parse(await readFile(cachePath(key), 'utf8'));
      if (entry.version === 1 && entry.key === key) { memory.set(key, entry); return entry; }
    } catch { /* Re-read from source. */ }
    return null;
  }
  async function saveCached(key, value) {
    const entry = { version: 1, key, savedAt: now(), value };
    memory.set(key, entry);
    if (memory.size > 200) memory.delete(memory.keys().next().value);
    if (!cacheDir) return;
    try {
      await mkdir(cacheDir, { recursive: true });
      const path = cachePath(key);
      const temp = path + '.' + process.pid + '.tmp';
      await writeFile(temp, JSON.stringify(entry), 'utf8');
      await rename(temp, path);
    } catch { /* A read-only disk must not break a live response. */ }
  }
  const wrap = (value, fromCache, stale = false) => ({ ...copy(value), fromCache, ...(stale ? { stale } : {}) });

  async function requestHtml(url, { attempts = 3 } = {}) {
    let failure;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await queue.run(async () => {
          metrics.requests += 1;
          const cookie = currentCookie();
          const headers = { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: ORIGIN + '/' };
          if (cookie) headers.Cookie = cookie;
          const response = await fetchImpl(url, {
            headers,
            signal: AbortSignal.timeout(options.timeoutMs || 20_000),
            redirect: 'follow',
          });
          if (response.status === 404 || response.status === 410) throw new SourceError('COMIC_NOT_FOUND', '漫画或章节已下架', 404);
          if (!response.ok) throw new SourceError('UPSTREAM_HTTP_ERROR', '腾讯动漫响应 ' + response.status, response.status === 429 ? 503 : 502);
          const html = await response.text();
          if (html.length < 500) throw new SourceError('UPSTREAM_EMPTY', '腾讯动漫返回了空页面', 502);
          return html;
        });
      } catch (error) {
        failure = error;
        if (error.status && error.status < 500) throw error;
        await sleep(300 + attempt * 500);
      }
    }
    throw failure;
  }

  async function cached(key, type, loader, { stale = false } = {}) {
    if (inflight.has(key)) return copy(await inflight.get(key));
    const promise = (async () => {
      const entry = await getCached(key);
      if (entry && now() - entry.savedAt < ttl[type]) { metrics.cacheHits += 1; return wrap(entry.value, true); }
      try {
        const value = await loader();
        await saveCached(key, value);
        metrics.updatedAt = new Date(now()).toISOString();
        metrics.lastError = null;
        return wrap(value, false);
      } catch (error) {
        metrics.lastError = { code: error.code || 'SOURCE_UNAVAILABLE', message: error.message, at: new Date(now()).toISOString() };
        if (stale && entry && (!error.status || error.status >= 500)) return wrap(entry.value, true, true);
        throw error instanceof SourceError ? error : new SourceError('SOURCE_UNAVAILABLE', '腾讯动漫暂时连接失败', 502, { cause: error });
      }
    })();
    inflight.set(key, promise);
    try { return copy(await promise); }
    finally { inflight.delete(key); }
  }

  async function detail(id) {
    id = identifier(id);
    return cached('detail:' + id, 'detail', async () => parseDetailHtml(await requestHtml(comicUrl(id)), id), { stale: true });
  }

  async function catalog({ keyword = '', genre = '', page = 1 } = {}) {
    keyword = clean(keyword).slice(0, 60);
    genre = clean(genre);
    page = Math.max(1, Math.min(200, Number(page) || 1));
    const theme = genres[genre] ?? (/^\d{1,5}$/.test(genre) ? genre : '');
    const key = 'catalog:' + JSON.stringify({ keyword, theme, page });
    return cached(key, 'catalog', async () => {
      const path = keyword
        ? '/Comic/searchList/search/' + encodeURIComponent(keyword) + '/page/' + page
        : '/Comic/all' + (theme ? '/theme/' + theme : '') + '/search/hot/page/' + page;
      const html = await requestHtml(ORIGIN + path);
      const result = parseCatalogHtml(html, { page, search: Boolean(keyword) });
      return { ...result, genre: genre || '全部', keyword, sourceUrl: ORIGIN + path, updatedAt: new Date().toISOString() };
    }, { stale: true });
  }

  /** Fetch one chapter's images straight from the page payload; paid chapters return their preview page. */
  async function chapter(id, cid, { refresh = false } = {}) {
    id = identifier(id);
    cid = identifier(cid, '章节');
    const key = 'chapter:' + id + ':' + cid;
    if (refresh) memory.delete(key);
    return cached(key, 'chapter', async () => {
      let lastError;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const html = await requestHtml(chapterUrl(id, cid));
          const raw = extractData(html);
          if (!raw) throw new SourceError('CHAPTER_NOT_FOUND', '此章节已下架或暂不可访问', 404);
          const payload = decodeChapterData(raw, readNonce(html));
          if (!payload.images.length) throw new SourceError('CHAPTER_UNAVAILABLE', '此章节未返回图片', 502);
          const preview = !payload.canRead || payload.images.length === 1;
          return {
            comicId: id,
            chapterId: cid,
            title: payload.title || '',
            images: payload.images,
            canRead: payload.canRead,
            preview,
            vipStatus: payload.vipStatus,
            index: payload.index,
            nextCid: payload.nextCid || '',
            prevCid: payload.prevCid || '',
            sourceUrl: chapterUrl(id, cid),
            fetchedAt: new Date().toISOString(),
          };
        } catch (error) {
          lastError = error;
          if (error.status === 404) throw error;
          await sleep(250 + attempt * 400);
        }
      }
      throw lastError instanceof SourceError ? lastError : new SourceError('CHAPTER_UNAVAILABLE', '章节读取失败，请重试', 502, { cause: lastError });
    });
  }

  function health() {
    return { ok: !metrics.lastError, id: 'tencent', name: '腾讯动漫', status: metrics.lastError ? 'degraded' : 'ok', updatedAt: metrics.updatedAt, lastError: metrics.lastError, requests: metrics.requests, cacheHits: metrics.cacheHits, cachedEntries: memory.size, hasCookie: Boolean(accountCookie) };
  }

  async function close() { await Promise.allSettled([...inflight.values()]); }

  return { catalog, detail, chapter, health, setCookie, hasCookie: () => Boolean(accountCookie), close };
}

export const sourceService = createTencentSource();
export default sourceService;
