/* 漫间 · 单一状态、哈希路由、无框架 */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  theme: localStorage.getItem('mj-theme') || 'light',
  shelf: readJSON('mj-shelf', {}),
  progress: readJSON('mj-progress', {}),
  cacheMax: Number(localStorage.getItem('mj-cache-max') || 0),
  nav: 'home',
  catalog: { items: [], genre: '', page: 1, hasMore: false, keyword: '' },
  q: '',
};

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage full: keep going. */ }
}

const api = {
  async get(path) {
    const res = await fetch(path, { headers: { accept: 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(data.error || '请求失败，请稍后重试');
      error.code = data.code; error.status = res.status;
      throw error;
    }
    return data;
  },
  catalog(params) { return this.get('/api/catalog?' + new URLSearchParams(params)); },
  comic(id) { return this.get('/api/comics/' + id); },
  chapter(id, cid, refresh) { return this.get('/api/comics/' + id + '/chapters/' + cid + (refresh ? '?refresh=1' : '')); },
  source() { return this.get('/api/source'); },
  library() { return this.get('/api/library'); },
  image(url) { return '/api/image?url=' + encodeURIComponent(url); },
};

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const compact = (n) => (n >= 1e8 ? (n / 1e8).toFixed(1) + '亿' : n >= 1e4 ? (n / 1e4).toFixed(1) + '万' : String(n ?? ''));
const bytes = (n) => (n >= 1 << 30 ? (n / (1 << 30)).toFixed(2) + ' GB' : n >= 1 << 20 ? (n / (1 << 20)).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 2600);
}

function cover(url) { return url ? api.image(url) : ''; }

const ICON = {
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
  empty: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 15l4-4 4 4 3-3 4 4"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M14 6l-6 6 6 6"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-9.4A3.9 3.9 0 0 1 12 7.6 3.9 3.9 0 0 1 19 10.6C19 15.6 12 20 12 20z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10-6.5z"/></svg>',
};

/* ---------- shelf & progress ---------- */
function isSaved(id) { return Boolean(state.shelf[id]); }
function toggleShelf(comic) {
  if (isSaved(comic.id)) { delete state.shelf[comic.id]; toast('已移出书架'); }
  else {
    state.shelf[comic.id] = { id: comic.id, title: comic.title, cover: comic.cover, author: comic.author, tags: comic.tags, at: Date.now() };
    toast('已加入书架');
  }
  writeJSON('mj-shelf', state.shelf);
}
function resume(comicId) {
  const p = state.progress[comicId];
  if (!p) return null;
  return p;
}
function data_source_link(comic) {
  const src = comic.source === 'local' ? '本地库' : (comic.source === 'tencent' ? '腾讯动漫' : '包子漫画');
  return '<span class="src">' + src + '</span>';
}
function chapterLink(id, cid) { return '#/read/' + id + '/' + cid; }
function chapterUrlOf(c) { return c.url || ('#/read/' + c.comicId + '/' + c.id); }

/* ---------- theme ---------- */
function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = state.theme === 'dark' ? '#111413' : '#f6f6f2';
}

/* ---------- wake lock: 阅读时保持屏幕常亮 ---------- */
const wake = { sentinel: null, active: false };
async function wakeOn() {
  if (!('wakeLock' in navigator) || wake.sentinel) return;
  try {
    wake.sentinel = await navigator.wakeLock.request('screen');
    wake.active = true;
    wake.sentinel.addEventListener('release', () => { wake.sentinel = null; wake.active = false; });
  } catch { wake.active = false; }
}
async function wakeOff() {
  try { await wake.sentinel?.release(); } catch { /* already released */ }
  wake.sentinel = null; wake.active = false;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && document.body.classList.contains('reading')) wakeOn();
});

/* ---------- views ---------- */
function setNav(name) {
  state.nav = name;
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
  const back = $('[data-action=back]');
  if (back) back.hidden = !['comic', ''].includes(name) || name === '';
}
function setTitle(title) {
  const el = $('#bar-title');
  if (el) el.textContent = title;
  document.title = title && title !== '发现' ? title + ' · 漫间' : '漫间 · 漫画阅读';
}
function showBack(show) { const b = $('[data-action=back]'); if (b) b.hidden = !show; }

function skeletons(count = 12) {
  return '<div class="grid">' + Array.from({ length: count }, () => '<div class="card"><div class="cover skeleton"></div><div class="t skeleton" style="height:14px;width:80%"></div><div class="s skeleton" style="height:11px;width:52%"></div></div>').join('') + '</div>';
}

function cardHTML(item, extra = '') {
  const p = resume(item.id);
  const pct = p && p.total ? Math.round((p.index / p.total) * 100) : 0;
  const badge = item.locked ? '<span class="badge pay">含付费</span>' : item.status ? '<span class="badge">' + esc(item.status) + '</span>' : '';
  return '<a class="card" href="#/comic/' + esc(item.id) + '">' +
    '<div class="cover">' + (item.cover ? '<img loading="lazy" src="' + cover(item.cover) + '" alt="' + esc(item.title) + ' 封面">' : '') + badge + '</div>' +
    '<div class="t">' + esc(item.title) + '</div>' +
    '<div class="s">' + esc(item.author || item.subtitle || '') + '</div>' +
    (pct ? '<div class="prog"><i style="width:' + pct + '%"></i></div>' : '') + extra + '</a>';
}

async function viewHome() {
  setNav('home'); setTitle('发现'); showBack(false);
  const main = $('#main');
  main.innerHTML = '<div class="page-head"><h1>发现</h1><p>包子漫画图源：每一话都是整话原图，含 VIP 付费话，不需要账号。</p></div>' +
    '<div class="chips" id="genres"></div><section id="list">' + skeletons() + '</section>';
  const genres = ['全部', '热血', '战斗', '奇幻', '恋爱', '搞笑', '悬疑', '日常', '古风'];
  $('#genres').innerHTML = genres.map((g, i) => '<button class="chip' + (i === 0 ? ' on' : '') + '" data-genre="' + g + '">' + g + '</button>').join('');
  $('#genres').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-genre]'); if (!btn) return;
    $$('#genres .chip').forEach((c) => c.classList.toggle('on', c === btn));
    state.catalog.genre = btn.dataset.genre === '全部' ? '' : btn.dataset.genre;
    state.catalog.page = 1;
    loadCatalog();
  });
  await loadCatalog();
}

async function loadCatalog() {
  const list = $('#list'); if (!list) return;
  list.innerHTML = skeletons();
  try {
    const data = await api.catalog({ genre: state.catalog.genre, page: state.catalog.page });
    const items = (data.items || []).map((x) => ({ ...x }));
    state.catalog.items = items;
    list.innerHTML = items.length
      ? '<div class="grid">' + items.map((x) => cardHTML(x)).join('') + '</div>'
      : '<div class="empty">' + ICON.empty + '<h3>这个分类暂时没有作品</h3><p>换一个标签试试</p></div>';
  } catch (error) {
    list.innerHTML = '<div class="empty">' + ICON.info + '<h3>' + esc(error.message) + '</h3><p>' + esc(error.code || '') + '</p><button class="btn" data-retry>重试</button></div>';
    $('[data-retry]')?.addEventListener('click', loadCatalog);
  }
}

async function viewSearch(q) {
  setNav('search'); setTitle('搜索'); showBack(false);
  const main = $('#main');
  main.innerHTML = '<div class="page-head"><h1>搜索</h1><p>输入漫画名、作者或关键词</p></div><section id="list">' +
    (q ? skeletons() : '<div class="empty">' + ICON.empty + '<h3>想找什么？</h3><p>试试点上面的搜索框，例如「航海王」</p></div>') + '</section>';
  if (!q) return;
  try {
    const data = await api.catalog({ keyword: q });
    const items = data.items || [];
    $('#list').innerHTML = items.length
      ? '<div class="section-head"><h2>“' + esc(q) + '”的 ' + items.length + ' 个结果</h2></div><div class="grid">' + items.map((x) => cardHTML(x)).join('') + '</div>'
      : '<div class="empty">' + ICON.empty + '<h3>没有找到“' + esc(q) + '”</h3><p>换个关键词或直接填漫画 ID</p></div>';
  } catch (error) {
    $('#list').innerHTML = '<div class="empty">' + ICON.info + '<h3>' + esc(error.message) + '</h3><p>' + esc(error.code || '') + '</p></div>';
  }
}

function viewShelf() {
  setNav('shelf'); setTitle('书架'); showBack(false);
  const items = Object.values(state.shelf).sort((a, b) => b.at - a.at);
  $('#main').innerHTML = '<div class="page-head"><h1>书架</h1><p>' + (items.length ? items.length + ' 部作品，打开即续读上次进度。' : '还没有收藏，去发现页挑一部吧。') + '</p></div>' +
    (items.length ? '<div class="grid">' + items.map((x) => cardHTML(x)).join('') + '</div>'
      : '<div class="empty">' + ICON.heart + '<h3>书架是空的</h3><p><a href="#/home" style="color:var(--brand);font-weight:600">去发现页 →</a></p></div>');
}

async function viewLocal() {
  setNav('local'); setTitle('本地'); showBack(false);
  const main = $('#main');
  main.innerHTML = '<div class="page-head"><h1>本地库</h1><p>已下载到磁盘的漫画会自动出现在这里，离线也能逐张翻。</p></div>' + skeletons(6);
  try {
    const [lib, src, localList] = await Promise.all([api.library(), api.source(), api.get('/api/catalog?local=1')]);
    const items = localList.items || [];
    $('#main').innerHTML = '<div class="page-head"><h1>本地库</h1><p>' + (items.length ? items.length + ' 部已下载 · ' + (lib.chapters || 0) + ' 话 · ' + (lib.images || 0) + ' 张图' : '本地还没有下载的漫画。') + '</p></div>' +
      (items.length ? '<div class="grid">' + items.map((x) => cardHTML({ ...x, subtitle: x.author })).join('') + '</div>' : '<div class="empty">' + ICON.empty + '<h3>本地库是空的</h3><p>把下载的目录放进 ' + esc((lib.roots || []).join(' 或 ')) + '</p></div>') +
      '<div class="section-head"><h2>运行状态</h2><button class="more" data-action="status">详情</button></div>' +
      '<div class="notice">' + ICON.info + '<div>图源 ' + (src.ok !== false ? '在线' : '异常') + ' · 图片缓存 ' + bytes(src.cache?.bytes || 0) + ' · 缓存上限 ' + bytes(state.cacheMax || 220 * 1024 * 1024) + '<br>缓存超过上限会自动清理最旧文件，也可以在状态里立即清理。</div></div>';
  } catch (error) {
    $('#main').innerHTML = '<div class="empty">' + ICON.info + '<h3>' + esc(error.message) + '</h3></div>';
  }
}

async function viewComic(id) {
  setNav('comic'); setTitle('作品'); showBack(true);
  const main = $('#main');
  main.innerHTML = '<div class="boot"><span class="spinner"></span><p>正在读取目录</p></div>';
  let comic;
  try { comic = await api.comic(id); }
  catch (error) {
    main.innerHTML = '<div class="empty">' + ICON.info + '<h3>' + esc(error.message) + '</h3><p>' + esc(error.code || '') + '</p><button class="btn" data-home>回到发现</button></div>';
    $('[data-home]')?.addEventListener('click', () => { location.hash = '#/home'; });
    return;
  }
  setTitle(comic.title);
  const chapters = comic.chapters || [];
  const paid = chapters.filter((c) => c.locked).length;
  const p = resume(comic.id);
  const first = chapters[0];
  const startCid = p?.cid || first?.id;
  const saved = isSaved(comic.id);
  main.innerHTML =
    '<article class="hero">' +
      '<div class="poster">' + (comic.cover ? '<img src="' + cover(comic.cover) + '" alt="' + esc(comic.title) + ' 封面">' : '') + '</div>' +
      '<div>' +
        '<h1>' + esc(comic.title) + '</h1>' +
        '<div class="meta"><span><b>' + chapters.length + '</b> 话</span><span>' + (comic.status ? esc(comic.status) : '连载中') + '</span>' +
          (comic.author ? '<span>' + esc(comic.author) + '</span>' : '') + (comic.hits ? '<span>人气 ' + compact(comic.hits) + '</span>' : '') + (paid ? '<span>付费 ' + paid + ' 话</span>' : '') +
          (data_source_link(comic)) + '</div>' +
        '<p class="desc" id="desc">' + esc(comic.description || '暂无简介。') + '</p>' +
        '<div class="actions">' +
          (startCid ? '<a class="btn primary" href="' + chapterLink(comic.id, startCid) + '">' + ICON.play + (p ? '续读 第' + (p.index || 1) + '话' : '开始阅读') + '</a>' : '') +
          '<button class="btn" data-save>' + (saved ? '已在书架' : '加入书架') + '</button>' +
          (comic.url ? '<a class="btn" href="' + esc(comic.url) + '" target="_blank" rel="noopener">原作页</a>' : '') +
        '</div>' +
        (paid ? '<div class="notice">' + ICON.info + '<div>' + (comic.source === 'tencent' ? '本作有 ' + paid + ' 话为腾讯付费章节：免费话为整话原图，付费话取到该话首屏原图。' : '本作有 ' + paid + ' 话为付费章节，这里同样是整话原图。') + '</div></div>' : '') +
      '</div>' +
    '</article>' +
    '<div class="section-head"><h2>章节</h2>' +
      '<button class="more" data-order>' + (comic.chaptersReversed ? '正序' : '倒序') + '</button>' +
      '<span class="more" id="ch-total">共 ' + chapters.length + ' 话</span></div>' +
    '<div class="chapters" id="chapters"></div>' +
    '<div class="ch-more" id="ch-more"></div>';

  const PAGE = 120;
  let shown = 0;
  let ordered = chapters;
  const grid = $('#chapters');
  const more = $('#ch-more');
  function paint() {
    const slice = ordered.slice(shown, shown + PAGE);
    grid.insertAdjacentHTML('beforeend', slice.map((c) => chapterItem(comic.id, c)).join(''));
    shown += slice.length;
    const left = ordered.length - shown;
    more.innerHTML = left > 0
      ? '<button class="btn" data-more>再看 ' + Math.min(PAGE, left) + ' 话（还有 ' + left + ' 话）</button>'
      : (ordered.length > PAGE ? '<p class="ch-end">已到最后一话</p>' : '');
    $('[data-more]', more)?.addEventListener('click', paint);
  }
  function reset(next) {
    ordered = next;
    shown = 0;
    grid.innerHTML = '';
    paint();
  }
  reset(ordered);
  $('[data-order]')?.addEventListener('click', (e) => {
    comic.chaptersReversed = !comic.chaptersReversed;
    e.currentTarget.textContent = comic.chaptersReversed ? '正序' : '倒序';
    reset(comic.chaptersReversed ? [...chapters].reverse() : chapters);
  });

  $('#desc').addEventListener('click', (e) => e.currentTarget.classList.toggle('open'));
  $('[data-save]')?.addEventListener('click', (e) => { toggleShelf(comic); e.currentTarget.textContent = isSaved(comic.id) ? '已在书架' : '加入书架'; });
}

function chapterItem(comicId, c) {
  const p = state.progress[comicId];
  const read = p && p.cid === c.id;
  return '<a href="' + chapterLink(comicId, c.id) + '" class="' + (c.locked ? 'locked' : '') + (read ? ' read' : '') + '" title="' + esc(c.title) + '">' +
    '<span class="n">' + String(c.index || '').padStart(3, '0') + (c.localAvailable ? ' · 已下载' : '') + '</span><span class="tt">' + esc(cleanChapterTitle(c.title)) + '</span></a>';
}
function cleanChapterTitle(title) {
  return String(title || '').replace(/^\s*[^：:]{1,24}[：:]\s*/, '').replace(/\s*更新时间.*$/, '').trim() || '正文';
}

/* ---------- reader ---------- */
let reader = null;
function closeReader() {
  if (!reader) return;
  wakeOff();
  document.body.classList.remove('no-scroll', 'reading');
  reader.el.remove();
  reader = null;
}

async function viewReader(id, cid) {
  closeReader();
  setNav(''); showBack(false);
  document.body.classList.add('no-scroll', 'reading');
  const el = document.createElement('div');
  el.className = 'reader';
  el.innerHTML =
    '<div class="reader-top"><button class="rbtn" data-back aria-label="返回">' + ICON.back + '</button>' +
      '<div class="rt-title"><span id="rt-name">第 ? 话</span><span class="rt-sub" id="rt-sub">正在载入</span></div>' +
      '<button class="rbtn" data-refresh aria-label="重新获取">' + ICON.list + '</button></div>' +
    '<div class="reader-scroll" id="rs"><div class="reader-boot"><span class="spinner"></span><span id="boot-text">正在解析本话图片</span></div></div>' +
    '<div class="reader-foot"><button class="rbtn" data-prev aria-label="上一话">' + ICON.prev + '</button>' +
      '<span class="page" id="pg">- / -</span>' +
      '<button class="rbtn" data-next aria-label="下一话">' + ICON.next + '</button></div>';
  document.body.append(el);
  reader = { el, id, cid, data: null, index: 0 };
  const scroller = $('#rs', el);
  wakeOn();

  const hideUI = () => { $('.reader-top', el).classList.toggle('hide'); $('.reader-foot', el).classList.toggle('hide'); };
  $('.reader-scroll', el).addEventListener('click', (e) => { if (e.target.closest('img, button, a')) return; hideUI(); });
  $('[data-back]', el).addEventListener('click', () => { closeReader(); history.length > 1 ? history.back() : (location.hash = '#/comic/' + id); });
  $('[data-prev]', el).addEventListener('click', () => goChapter(-1));
  $('[data-next]', el).addEventListener('click', () => goChapter(1));
  $('[data-refresh]', el).addEventListener('click', () => loadChapter(true));

  async function loadChapter(refresh = false) {
    const boot = $('#rs', el);
    boot.innerHTML = '<div class="reader-boot"><span class="spinner"></span><span>正在解析本话图片</span></div>';
    try {
      const data = await api.chapter(reader.id, reader.cid, refresh);
      reader.data = data;
      const images = data.images || [];
      $('#rt-name', el).textContent = data.title || ('第 ' + (data.index ?? '?') + ' 话');
      $('#rt-sub', el).textContent = [data.comicTitle, data.index ? '第 ' + data.index + ' 话' : '', images.length + ' 页' + (data.preview ? ' · 付费试读' : '')].filter(Boolean).join(' · ');
      if (!images.length) {
        boot.innerHTML = '<div class="reader-boot">' + ICON.info + '<span>本话暂无可用图片</span></div>';
        return;
      }
      boot.innerHTML = (data.preview ? '<div class="preview-bar">' + ICON.lock + '<div>本话为付费章节：已取到该话首屏原图。完整画面需在原作客户端购买后阅读，目录与入口在这里都可直达。</div></div>' : '') +
        '<div class="reader-pages" id="pages">' + images.map((img, i) => '<img data-i="' + i + '" class="pending" alt="第 ' + (i + 1) + ' 页" src="' + api.image(img.url) + '" width="' + (img.width || 800) + '" height="' + (img.height || 1200) + '" loading="' + (i < 3 ? 'eager' : 'lazy') + '" decoding="async">').join('') + '</div>';
      $('#pg', el).textContent = '1 / ' + images.length;
      $('[data-prev]', el).disabled = !data.prevCid;
      $('[data-next]', el).disabled = !data.nextCid;
      const pageEls = $$('#pages img', el);
      pageEls.forEach((img) => {
        const done = () => img.classList.remove('pending');
        img.complete ? done() : img.addEventListener('load', done, { once: true });
        img.addEventListener('error', () => { img.classList.remove('pending'); img.alt = '第 ' + (Number(img.dataset.i) + 1) + ' 页加载失败'; }, { once: true });
      });
      const scroller = $('#rs', el);
      scroller.scrollTop = 0;
      scroller.onscroll = () => {
        const mid = scroller.scrollTop + scroller.clientHeight * 0.45;
        let idx = 0;
        pageEls.forEach((img, i) => { if (img.offsetTop <= mid) idx = i; });
        $('#pg', el).textContent = (idx + 1) + ' / ' + pageEls.length;
        reader.index = idx;
        const prev = state.progress[reader.id];
        if (!prev || prev.cid !== reader.cid || prev.index !== idx) {
          state.progress[reader.id] = { cid: reader.cid, index: idx + 1, total: pageEls.length, at: Date.now(), title: data.title, comicTitle: data.comicTitle, cover: prev?.cover };
          writeJSON('mj-progress', state.progress);
        }
      };
      scroller.onscroll();
      // Prefetch the next chapter's second page in the background so 下一话 is instant.
      if (data.nextCid) setTimeout(() => { fetch('/api/comics/' + reader.id + '/chapters/' + data.nextCid).catch(() => {}); }, 1200);
    } catch (error) {
      boot.innerHTML = '<div class="reader-boot">' + ICON.info + '<span>' + esc(error.message) + '</span><button class="btn" data-again>重试</button></div>';
      $('[data-again]', el)?.addEventListener('click', () => loadChapter(true));
    }
  }

  function goChapter(dir) {
    const d = reader.data; if (!d) return;
    const target = dir < 0 ? d.prevCid : d.nextCid;
    if (!target) { toast(dir < 0 ? '已经是第一话' : '已经是最后一话'); return; }
    reader.cid = target;
    location.hash = chapterLink(reader.id, target);
  }
  await loadChapter();
}

/* ---------- sheet: source status & cache ---------- */
async function openStatus() {
  const dlg = $('#sheet'); const body = $('#sheet-body');
  body.innerHTML = '<h3>运行状态</h3><p style="color:var(--ink-2);font-size:13px;margin:4px 0 0">正在读取…</p>';
  dlg.showModal();
  try {
    const [src, lib] = await Promise.all([api.source(), api.library()]);
    const cacheBytes = src.cache?.bytes || 0;
    const cap = state.cacheMax || 220 * 1024 * 1024;
    body.innerHTML = '<h3>运行状态</h3>' +
      '<p style="color:var(--ink-2);font-size:13px;margin:4px 0 0">主图源 包子漫画 · 备源 腾讯动漫' + (src.updatedAt ? ' · 最近同步 ' + new Date(src.updatedAt).toLocaleTimeString('zh-CN') : '') + '</p>' +
      '<div class="rows">' +
        '<div class="row"><span>图源</span><b>' + (src.ok === false ? '异常' : '在线') + '</b></div>' +
        '<div class="row"><span>请求次数</span><b>' + (src.requests ?? 0) + '</b></div>' +
        '<div class="row"><span>缓存命中</span><b>' + (src.cacheHits ?? 0) + '</b></div>' +
        '<div class="row"><span>图片缓存</span><b>' + bytes(cacheBytes) + ' / ' + bytes(cap) + '</b></div>' +
        '<div class="row"><span>本地库</span><b>' + (lib.comics || 0) + ' 部 · ' + (lib.chapters || 0) + ' 话</b></div>' +
        (src.lastError ? '<div class="row"><span>最近错误</span><b>' + esc(src.lastError.message) + '</b></div>' : '') +
      '</div>' +
      '<div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap"><button class="btn" data-clean>清理缓存</button><button class="btn" data-prune>只保留 80MB</button><button class="btn primary" data-close>完成</button></div>' +
      '<p style="color:var(--ink-3);font-size:12px;margin:12px 0 0">缓存上限 ' + bytes(cap) + '，超过后自动清理最旧图片；C 盘紧张时可点「只保留 80MB」。</p>' +
      '<h3 style="margin-top:22px">付费章节</h3>' +
      '<p style="color:var(--ink-2);font-size:13px;margin:4px 0 0">' + (src.hasCookie ? '已填入账号 Cookie，已购买的话会返回整话原图。' : '未填账号 Cookie 时，付费章节只能看到该话首页预览图。') + '</p>' +
      '<textarea class="cookie-input" data-cookie placeholder="粘贴 ac.qq.com 的 Cookie（含 ac_qq_ac_uin / ptag 等）">' + '</textarea>' +
      '<div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap"><button class="btn primary" data-save-cookie>保存 Cookie</button><button class="btn" data-clear-cookie>清除</button></div>' +
      '<p style="color:var(--ink-3);font-size:12px;margin:10px 0 0">电脑浏览器登录 ac.qq.com → F12 → Network → 任意请求的 Cookie 头整段粘贴。只存在内存里，重启即失效。</p>';
    $('[data-close]').addEventListener('click', () => dlg.close());
    $('[data-save-cookie]').addEventListener('click', async () => {
      const value = $('[data-cookie]').value.trim();
      if (!value) { toast('先粘贴 Cookie'); return; }
      await fetch('/api/settings/cookie', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie: value }) });
      toast('Cookie 已保存，重开章节即可'); openStatus();
    });
    $('[data-clear-cookie]').addEventListener('click', async () => {
      await fetch('/api/settings/cookie', { method: 'DELETE' });
      toast('Cookie 已清除'); openStatus();
    });
    $('[data-clean]').addEventListener('click', async () => { await fetch('/api/cache', { method: 'DELETE' }); toast('已清理图片缓存'); openStatus(); });
    $('[data-prune]').addEventListener('click', async () => {
      state.cacheMax = 80 * 1024 * 1024;
      localStorage.setItem('mj-cache-max', String(state.cacheMax));
      await fetch('/api/cache?max=' + state.cacheMax, { method: 'DELETE' });
      toast('缓存已压到 80MB 以内'); openStatus();
    });
  } catch (error) {
    body.innerHTML = '<h3>运行状态</h3><p style="color:var(--ink-2);font-size:13px">' + esc(error.message) + '</p><div style="margin-top:16px"><button class="btn" data-close>关闭</button></div>';
    $('[data-close]')?.addEventListener('click', () => dlg.close());
  }
}

/* ---------- router ---------- */
function route() {
  closeReader();
  const hash = location.hash.replace(/^#/, '') || '/home';
  const parts = hash.split('/').filter(Boolean);
  const [head, a, b] = parts;
  $('#main').scrollTop = 0;
  window.scrollTo(0, 0);
  if (head === 'comic' && a) return viewComic(a);
  if (head === 'read' && a && b) return viewReader(a, b);
  if (head === 'search') { $('#search-input').value = state.q; return viewSearch(state.q); }
  if (head === 'shelf') return viewShelf();
  if (head === 'local') return viewLocal();
  return viewHome();
}

function boot() {
  applyTheme();
  $$('[data-action=theme]').forEach((btn) => btn.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('mj-theme', state.theme); applyTheme();
  }));
  $$('[data-action=status]').forEach((btn) => btn.addEventListener('click', openStatus));
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.q = $('#search-input').value.trim();
    location.hash = '#/search';
    if (state.nav === 'search') viewSearch(state.q);
  });
  $('[data-action=back]')?.addEventListener('click', () => { if (history.length > 1) history.back(); else location.hash = '#/home'; });
  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') e.target.close(); });
  window.addEventListener('scroll', () => $('.bar')?.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  window.addEventListener('hashchange', route);
  route();
  // 离开页面时释放常亮锁
  window.addEventListener('pagehide', wakeOff);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();