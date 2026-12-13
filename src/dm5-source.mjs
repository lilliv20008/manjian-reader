// 备用图源：动漫屋（dm5.com）——对站内收录的作品提供完整话内图片。
// 流程：搜索页 search.ashx → 作品页 /manhua-xxx/ 取 DM5_COMIC_MID 与章节 anchor
// 章节页 /mNNNNNN/ → 读 DM5_VIEWSIGN / DM5_VIEWSIGN_DT → chapterfun.ashx 取打包脚本 → 解包出图片直链。

export const DM5_ORIGIN = 'https://www.dm5.com';
export const DM5_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class Dm5Error extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'Dm5Error';
    this.code = code;
    this.status = status;
  }
}

async function get(url, referer = DM5_ORIGIN + '/') {
  const res = await fetch(url, {
    headers: {
      'User-Agent': DM5_UA,
      Accept: 'text/html,application/xhtml+xml,*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: referer,
      'X-Requested-With': 'XMLHttpRequest',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Dm5Error('UPSTREAM_HTTP_ERROR', '动漫屋响应 ' + res.status, 502);
  return res.text();
}

/** 解 packer 打包脚本（eval(function(p,a,c,k,e,d){...})），返回可读 JS。 */
export function unpackPacker(source) {
  const m = source.match(/\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
  if (!m) return source;
  const [, payload, base, count, keys] = m;
  const words = keys.split('|');
  const radix = Number(base);
  const encode = (n) => (n === 0 ? '' : encode(Math.floor(n / radix)) + ((n % radix) > 35 ? String.fromCharCode((n % radix) + 29) : (n % radix).toString(36)));
  let out = payload;
  for (let i = Number(count) - 1; i >= 0; i -= 1) {
    out = out.replace(new RegExp('\\b' + encode(i) + '\\b', 'g'), words[i] || encode(i));
  }
  return out;
}

/** 从 unpack 后的脚本里提取图片直链。 */
export function parseImageList(script) {
  const pix = script.match(/pix\s*=\s*["']([^"']+)["']/)?.[1] || '';
  const key = script.match(/key\s*=\s*['"]([0-9a-f]+)['"]/)?.[1] || '';
  const cid = script.match(/cid\s*=\s*(\d+)/)?.[1] || '';
  const arr = script.match(/pvalue\s*=\s*\[([\s\S]*?)\]/)?.[1] || '';
  const parts = [...arr.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  return parts
    .map((p) => {
      if (/^https?:\/\//i.test(p)) return p;
      const q = cid && key ? '?cid=' + cid + '&key=' + key : '';
      return pix + p + q;
    })
    .filter(Boolean);
}

export function parseChapterLinks(html) {
  const seen = new Map();
  for (const m of html.matchAll(/href="(\/m(\d+)\/)"[^>]*>([\s\S]{0,30}?)<\/a>/g)) {
    const cid = m[2];
    if (seen.has(cid)) continue;
    const title = m[3].replace(/<[^>]+>/g, '').trim();
    if (!title) continue;
    seen.set(cid, { cid, title, url: DM5_ORIGIN + m[1] });
  }
  return [...seen.values()];
}

export function createDm5Source() {
  return {
    async search(keyword) {
      const url = DM5_ORIGIN + '/search.ashx?d=' + Date.now() + '&title=' + encodeURIComponent(keyword);
      const html = await get(url, DM5_ORIGIN + '/search');
      const items = [];
      for (const m of html.matchAll(/href="(\/manhua[^"]*)"[\s\S]{0,120}?<span class="left">([^<]{1,60})<\/span>/g)) {
        const path = m[1];
        if (/^\/manhua-(new|rank|jp|list|rexue|maoxian)\//.test(path)) continue;
        items.push({ id: path.replace(/^\//, '').replace(/\/$/, ''), title: m[2].trim(), url: DM5_ORIGIN + path });
      }
      return items.slice(0, 20);
    },
    async detail(slug) {
      const path = slug.startsWith('manhua') ? '/' + slug + '/' : '/manhua-' + slug + '/';
      const html = await get(DM5_ORIGIN + path);
      const mid = html.match(/DM5_COMIC_MID=(\d+)/)?.[1];
      const name = html.match(/DM5_COMIC_MNAME="([^"]+)"/)?.[1] || '';
      const chapters = parseChapterLinks(html);
      if (!mid) throw new Dm5Error('COMIC_NOT_FOUND', '作品不存在', 404);
      return { id: mid, slug, title: name, chapters };
    },
    async chapter(chapterId) {
      const url = DM5_ORIGIN + '/m' + chapterId + '/';
      const html = await get(url);
      const sign = html.match(/DM5_VIEWSIGN="([^"]*)"/)?.[1] || '';
      const dt = html.match(/DM5_VIEWSIGN_DT="([^"]*)"/)?.[1] || '';
      const cid = html.match(/DM5_CID=(\d+)/)?.[1] || chapterId;
      const mid = html.match(/DM5_MID=(\d+)/)?.[1] || '';
      const title = html.match(/DM5_CTITLE\s*=\s*"([^"]+)"/)?.[1] || '';
      const api =
        DM5_ORIGIN + '/m' + chapterId + '/chapterfun.ashx?cid=' + cid + '&page=1&key=&language=1&gtk=6' +
        '&_cid=' + cid + '&_mid=' + mid + '&_dt=' + encodeURIComponent(dt) + '&_sign=' + encodeURIComponent(sign);
      const script = unpackPacker(await get(api, url));
      const images = parseImageList(script).map((src) => ({ url: src }));
      if (!images.length) throw new Dm5Error('CHAPTER_LOCKED', '该话在动漫屋暂无图片', 403);
      return { chapterId, title, images, preview: false };
    },
  };
}
