import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const ID = /^[1-9][0-9]{0,11}$/;
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' };
const clone = value => structuredClone(value);
const inside = (base, target) => {
  const relative = path.relative(base, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
};

function partsOf(relative, fileOnly = false) {
  if (typeof relative !== 'string' || !relative || /^[\\/]|^[a-zA-Z]:/.test(relative) || /[\x00-\x1f:]/.test(relative)) return null;
  const parts = relative.replaceAll('\\', '/').split('/');
  if (parts.some(part => !part || part === '.' || part === '..') || (fileOnly && parts.length !== 1)) return null;
  return parts;
}

// Check every manifest-controlled component; never follow a symbolic link.
async function safePath(base, relative, directory = false, directories = null) {
  const parts = partsOf(relative);
  if (!parts) return null;
  try {
    let boundary = directories?.get(base)?.file;
    if (!boundary) {
      const baseInfo = await lstat(base);
      if (!baseInfo.isDirectory() || baseInfo.isSymbolicLink()) return null;
      boundary = await realpath(base);
      directories?.set(base, { file: boundary, stat: baseInfo });
    }
    let current = base;
    for (let index = 0; index < parts.length; index += 1) {
      current = path.join(current, parts[index]);
      let entry = directories?.get(current);
      if (!entry) {
        const info = await lstat(current);
        if (info.isSymbolicLink()) return null;
        const canonical = await realpath(current);
        if (!inside(boundary, canonical)) return null;
        entry = { file: canonical, stat: info };
        if (info.isDirectory()) directories?.set(current, entry);
      }
      if (index < parts.length - 1 ? !entry.stat.isDirectory() : directory ? !entry.stat.isDirectory() : !entry.stat.isFile()) return null;
      if (index === parts.length - 1) return entry;
    }
  } catch { /* In-progress or unreadable files are not available yet. */ }
  return null;
}

async function jsonAt(base, relative, knownEntry = null) {
  const entry = knownEntry || await safePath(base, relative);
  if (!entry || entry.stat.size > 8 * 1024 * 1024) return null;
  try { return JSON.parse(await readFile(entry.file, 'utf8')); } catch { return null; }
}

function sourceImageUrl(value, cover = false) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (!(url.hostname === 'acimg.cn' || url.hostname.endsWith('.acimg.cn')) || (!cover && !url.pathname.startsWith('/manhua_detail/'))) return null;
    return url.href;
  } catch { return null; }
}

const fingerprint = entry => entry ? [entry.file, entry.stat.dev, entry.stat.ino, entry.stat.mtimeMs, entry.stat.ctimeMs, entry.stat.size].join(':') : 'missing';
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function createLocalLibrary({ roots = [] } = {}) {
  const configuredRoots = [...new Set(roots.filter(root => typeof root === 'string' && root).map(root => path.resolve(root)))];
  let records = new Map();
  let refreshing;

  async function loadRecord(base, id, previous, comicEntry, summaryEntry) {
    const comicStamp = fingerprint(comicEntry);
    const summaryStamp = fingerprint(summaryEntry);
    const metadata = previous?.comicStamp === comicStamp ? previous.metadata : await jsonAt(base, 'comic.json', comicEntry);
    const directories = new Map();
    if (!metadata || typeof metadata !== 'object' || String(metadata.id) !== id || !metadata.title || !Array.isArray(metadata.chapters)) return null;
    const summary = previous?.summaryStamp === summaryStamp ? previous.summary : await jsonAt(base, 'summary.json', summaryEntry);
    const completed = new Map((Array.isArray(summary?.chapters) ? summary.chapters : []).filter(item => item && item.status === 'complete' && ID.test(String(item.id))).map(item => [String(item.id), item]));
    const chapters = new Map();
    const eligible = new Set(metadata.chapters.filter(info => info && !info.locked && ID.test(String(info.id))).map(info => String(info.id)));
    const candidates = [...completed].filter(([cid, status]) => eligible.has(cid) && partsOf(status.folder));
    const manifestEntries = new Map();
    // Bound parallel filesystem checks; cache only directory validation for this refresh.
    for (let offset = 0; offset < candidates.length; offset += 8) {
      await Promise.all(candidates.slice(offset, offset + 8).map(async ([cid, status]) => {
        const relative = status.folder.replaceAll('\\', '/') + '/chapter.json';
        manifestEntries.set(cid, await safePath(base, relative, false, directories));
      }));
    }
    for (const info of metadata.chapters) {
      if (!info || !ID.test(String(info.id)) || info.locked || chapters.has(String(info.id))) continue;
      const cid = String(info.id);
      const status = completed.get(cid);
      if (!status || !partsOf(status.folder)) continue;
      const manifestRelative = status.folder.replaceAll('\\', '/') + '/chapter.json';
      const manifestEntry = manifestEntries.get(cid);
      if (!manifestEntry) continue;
      const manifestStamp = fingerprint(manifestEntry);
      const cached = previous?.chapters.get(cid);
      if (cached?.manifestStamp === manifestStamp && cached.manifestRelative === manifestRelative) {
        chapters.set(cid, { ...cached, response: { ...cached.response, title: cached.manifestTitle || info.title, sourceUrl: info.url || metadata.sourceUrl } });
        continue;
      }
      const manifest = await jsonAt(base, manifestRelative, manifestEntry);
      if (!manifest || manifest.status !== 'complete' || String(manifest.comicId) !== id || String(manifest.chapterId) !== cid || !Array.isArray(manifest.images) || !Number.isInteger(manifest.expectedImages) || manifest.expectedImages < 1 || manifest.expectedImages !== manifest.images.length || manifest.images.length > 600) continue;
      const images = [], files = [], seen = new Set();
      let valid = true;
      for (const image of manifest.images) {
        const url = image && sourceImageUrl(image.url);
        if (!image || image.status !== 'complete' || !url || seen.has(url) || !partsOf(image.file, true) || !positive(image.width) || !positive(image.height)) { valid = false; break; }
        const type = TYPES[path.extname(image.file).toLowerCase()];
        const relative = status.folder.replaceAll('\\', '/') + '/' + image.file;
        const file = type && await safePath(base, relative, false, directories);
        if (!file || !file.stat.size || (positive(image.bytes) && file.stat.size !== image.bytes)) { valid = false; break; }
        images.push({ url, width: image.width, height: image.height });
        files.push({ url, base, relative, type, bytes: file.stat.size });
        seen.add(url);
      }
      if (!valid || !images.length) continue;
      chapters.set(cid, { manifestRelative, manifestStamp, manifestTitle: manifest.title, response: { comicId: id, chapterId: cid, title: manifest.title || info.title, images, sourceUrl: info.url || metadata.sourceUrl, locked: false, fromCache: true, local: true, localAvailable: true }, files });
    }
    let cover = null;
    const coverUrl = sourceImageUrl(metadata.cover, true);
    if (coverUrl && partsOf(summary?.coverFile, true)) {
      const file = await safePath(base, summary.coverFile);
      const type = TYPES[path.extname(summary.coverFile).toLowerCase()];
      if (file?.stat.size && type) cover = { url: coverUrl, base, relative: summary.coverFile, type, bytes: file.stat.size };
    }
    return { metadata, summary, comicStamp, summaryStamp, chapters, cover };
  }

  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const next = new Map();
      for (const root of configuredRoots) {
        let entries;
        try {
          const stat = await lstat(root);
          if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
          entries = await readdir(root, { withFileTypes: true });
        } catch { continue; }
        // One directory level only; names that are not comic IDs are ignored.
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
          if (!ID.test(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
          const directory = await safePath(root, entry.name, true);
          if (!directory) continue;
          const base = directory.file;
          const [comic, summary] = await Promise.all([safePath(base, 'comic.json'), safePath(base, 'summary.json')]);
          if (!comic) continue;
          const key = root + '\0' + entry.name;
          const stamp = fingerprint(comic) + '|' + fingerprint(summary);
          const previous = records.get(key);
          const record = await loadRecord(base, entry.name, previous?.record, comic, summary);
          if (record) next.set(key, { id: entry.name, stamp, record });
        }
      }
      records = next;
    })();
    try { await refreshing; } finally { refreshing = undefined; }
  }

  function matching(id) {
    return [...records.values()].filter(entry => entry.id === String(id)).map(entry => entry.record);
  }

  async function validFiles(chapter) {
    for (const binding of chapter.files) {
      const file = await safePath(binding.base, binding.relative);
      if (!file || file.stat.size !== binding.bytes) return false;
    }
    return true;
  }

  function metadataWithAvailability(record) {
    return { ...clone(record.metadata), fromCache: true, local: true, localChapters: record.chapters.size, chapters: record.metadata.chapters.map(chapter => ({ ...clone(chapter), localAvailable: record.chapters.has(String(chapter.id)) })) };
  }

  async function catalog() {
    await refresh();
    const items = [], seen = new Set();
    for (const { id, record } of records.values()) {
      if (!record.chapters.size || seen.has(id)) continue;
      const { chapters, ...metadata } = metadataWithAvailability(record);
      items.push({ ...metadata, latestChapter: '已下载 ' + record.chapters.size + ' 章' });
      seen.add(id);
    }
    return { items, fromCache: true, local: true, page: 1, hasMore: false };
  }

  async function detail(id) {
    if (!ID.test(String(id))) return null;
    await refresh();
    const candidates = matching(id);
    if (!candidates.length) return null;
    const preferred = candidates.find(record => record.chapters.size) || candidates[0];
    return metadataWithAvailability(preferred);
  }

  async function chapter(id, cid) {
    if (!ID.test(String(id)) || !ID.test(String(cid))) return null;
    await refresh();
    for (const record of matching(id)) {
      const stored = record.chapters.get(String(cid));
      if (stored && await validFiles(stored)) return clone(stored.response);
    }
    return null;
  }

  async function image(url) {
    const original = sourceImageUrl(url, true);
    if (!original) return null;
    await refresh();
    for (const { record } of records.values()) {
      if (record.cover?.url === original) {
        const file = await safePath(record.cover.base, record.cover.relative);
        if (file && file.stat.size === record.cover.bytes) return { file: file.file, type: record.cover.type };
      }
      for (const chapter of record.chapters.values()) {
        const binding = chapter.files.find(image => image.url === original);
        if (!binding) continue;
        const file = await safePath(binding.base, binding.relative);
        if (file && file.stat.size === binding.bytes) return { file: file.file, type: binding.type };
      }
    }
    return null;
  }

  async function health() {
    await refresh();
    const available = [...records.values()].filter(entry => entry.record.chapters.size);
    return { comics: new Set(available.map(entry => entry.id)).size, chapters: available.reduce((sum, entry) => sum + entry.record.chapters.size, 0), images: available.reduce((sum, entry) => sum + [...entry.record.chapters.values()].reduce((n, chapter) => n + chapter.files.length, 0), 0), roots: [...configuredRoots] };
  }

  return { catalog, detail, chapter, image, health };
}
