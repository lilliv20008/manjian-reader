import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://ac.qq.com';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const DEFAULT_TTL = { catalog: 5 * 60_000, detail: 30 * 60_000, chapter: 6 * 60 * 60_000 };
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

export class SourceError extends Error {
  constructor(code, message, status = 502, extra = {}) {
    super(message);
    this.name = 'SourceError';
    this.code = code;
    this.status = status;
    this.statusCode = status;
    Object.assign(this, extra);
  }
}

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';

/** Standard base64 decode followed by UTF-8 reassembly, matching the site's own Base().decode. */
export function decodeBase64Utf8(text) {
  const input = String(text).replace(/[^A-Za-z0-9+/=]/g, '');
  let binary = '';
  for (let i = 0; i < input.length; i += 4) {
    const a = B64.indexOf(input.charAt(i));
    const b = B64.indexOf(input.charAt(i + 1));
    const c = B64.indexOf(input.charAt(i + 2));
    const d = B64.indexOf(input.charAt(i + 3));
    binary += String.fromCharCode((a << 2) | (b >> 4));
    if (c !== 64 && c !== -1) binary += String.fromCharCode(((b & 15) << 4) | (c >> 2));
    if (d !== 64 && d !== -1) binary += String.fromCharCode(((c & 3) << 6) | d);
  }
  const bytes = Buffer.from(binary, 'latin1');
  return bytes.toString('utf8');
}

/** Evaluate every nonce-building inline script; the page mixes real and decoy assignments. */
export function nonceCandidates(html) {
  const scripts = [...String(html).matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const found = [];
  // document.children is read by some variants, so the page globals need believable shapes.
  const documentStub = { children: [{}], documentElement: {}, body: {}, createElement: () => ({ style: {} }), querySelector: () => null, addEventListener() {} };
  const windowStub = { document: documentStub, navigator: { userAgent: 'Mozilla/5.0' }, location: { protocol: 'https:' }, addEventListener() {} };
  windowStub.window = windowStub;
  for (const script of scripts) {
    if (!/window\s*\[\s*["'][^"']*["']\s*\+\s*["'][^"']*["']\s*\]\s*=/.test(script)) continue;
    try {
      const factory = new Function(
        'window',
        'document',
        'var window=arguments[0],document=arguments[1];' + script +
        '\nreturn window["nonc"+"e"] || window["no"+"nce"] || window.nonce || "";'
      );
      const nonce = String(factory(windowStub, documentStub) || '');
      if (nonce && !found.includes(nonce)) found.push(nonce);
    } catch { /* A decoy script must not hide the real one. */ }
  }
  return found;
}

export function readNonce(html) {
  return nonceCandidates(html)[0] || '';
}

/** Apply the site's splice obfuscation removal and parse the payload. */
export function decodeChapterData(raw, nonce) {
  const data = String(raw ?? '');
  if (!data) throw new SourceError('CHAPTER_UNAVAILABLE', '阅读页没有返回章节数据', 502);
  const cuts = String(nonce ?? '').match(/\d+[a-zA-Z]+/g) || [];
  const arranged = [...data];
  let index = cuts.length;
  while (index--) arranged.splice(parseInt(cuts[index], 10) & 255, cuts[index].replace(/\d+/g, '').length);
  let parsed;
  try {
    parsed = JSON.parse(decodeBase64Utf8(arranged.join('')));
  } catch (cause) {
    throw new SourceError('CHAPTER_UNAVAILABLE', '章节数据解码失败', 502, { cause });
  }
  const pictures = Array.isArray(parsed?.picture) ? parsed.picture : [];
  const images = [];
  const seen = new Set();
  for (const picture of pictures) {
    const url = toImageUrl(picture?.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const width = Number(picture.width);
    const height = Number(picture.height);
    images.push({ url, ...(width > 0 ? { width } : {}), ...(height > 0 ? { height } : {}), ...(picture.pid ? { pid: String(picture.pid) } : {}) });
  }
  const chapter = parsed?.chapter || {};
  const comic = parsed?.comic || {};
  return {
    images,
    title: clean(chapter.cTitle || chapter.title || ''),
    comicTitle: clean(comic.title || ''),
    comicId: comic.id ? String(comic.id) : '',
    chapterId: chapter.cid ? String(chapter.cid) : '',
    index: Number(chapter.cSeq || 0) || null,
    vipStatus: Number(chapter.vipStatus ?? 0),
    canRead: chapter.canRead === true || chapter.canRead === 1 || chapter.canRead === '1',
    isPay: Number(chapter.isPay ?? 0),
    nextCid: chapter.next ? String(chapter.next) : '',
    prevCid: chapter.prev ? String(chapter.prev) : '',
  };
}

function toImageUrl(value) {
  const url = String(value || '');
  if (!url) return '';
  const absolute = url.startsWith('//') ? 'https:' + url : url;
  try {
    const parsed = new URL(absolute, ORIGIN);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    if (!/(^|\.)acimg\.cn$/.test(parsed.hostname)) return '';
    return parsed.href;
  } catch { return ''; }
}

export const decode = { readNonce, decodeChapterData, decodeBase64Utf8 };
export const chapterUrl = (id, cid) => ORIGIN + '/ComicView/index/id/' + id + '/cid/' + cid;
export default decode;
