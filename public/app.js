/* 漫间 · 单一状态、哈希路由、无框架 */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  theme: localStorage.getItem('mj-theme') || 'light',
  shelf: readJSON('mj-shelf', {}),
  progress: readJSON('mj-progress', {}),
  cacheMax: Number(localStorage.getItem('mj-cache-max') || 0),
  read: {
    mode: normalizeReadMode(localStorage.getItem('mj-read-mode')),
    rtl: localStorage.getItem('mj-read-rtl') === '1',
    fit: localStorage.getItem('mj-read-fit') || 'width',
    tap: localStorage.getItem('mj-read-tap') !== '0',
    autoNext: localStorage.getItem('mj-read-autonext') === '1',
  },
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

function effectiveModeFor(mode) {
  if (mode !== 'auto') return mode;
  return window.matchMedia('(min-width:900px)').matches ? 'scroll' : 'strip';
}

function normalizeReadMode(value) {
  // 兼容早期版本存下的 'slide' / 非法值
  if (value === 'slide' || value === 'page') return 'strip';
  if (value === 'strip' || value === 'scroll' || value === 'auto') return value;
  return 'auto';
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
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7"/></svg>',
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
  clearTimeout(reader._autoNext);
  if (reader._onKey) window.removeEventListener('keydown', reader._onKey);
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
  el.dataset.mode = effectiveModeFor(state.read.mode);
  el.innerHTML =
    '<div class="reader-top"><button class="rbtn" data-back aria-label="返回">' + ICON.back + '</button>' +
      '<div class="rt-title"><span id="rt-name">第 ? 话</span><span class="rt-sub" id="rt-sub">正在载入</span></div>' +
      '<button class="rbtn" data-pagemode aria-label="翻页方式">' + ICON.settings + '</button>' +
      '<button class="rbtn" data-refresh aria-label="重新获取">' + ICON.list + '</button></div>' +
    '<div class="reader-scroll" id="rs"><div class="reader-boot"><span class="spinner"></span><span id="boot-text">正在解析本话图片</span></div></div>' +
    '<div class="reader-foot"><button class="rbtn" data-prev aria-label="上一话">' + ICON.prev + '</button>' +
      '<span class="page" id="pg">- / -</span>' +
      '<button class="rbtn" data-next aria-label="下一话">' + ICON.next + '</button></div>';
  document.body.append(el);
  reader = { el, id, cid, data: null, index: 0 };
  wakeOn();

  const scroller = $('#rs', el);
  const hideUI = () => {
    const bar = $('.reader-top', el); const foot = $('.reader-foot', el);
    bar.classList.toggle('hide'); foot.classList.toggle('hide');
  };
  const uiHidden = () => $('.reader-top', el).classList.contains('hide');

  $('[data-back]', el).addEventListener('click', () => { closeReader(); history.length > 1 ? history.back() : (location.hash = '#/comic/' + id); });
  $('[data-prev]', el).addEventListener('click', () => goChapter(-1));
  $('[data-next]', el).addEventListener('click', () => goChapter(1));
  $('[data-refresh]', el).addEventListener('click', () => loadChapter(true));
  $('[data-pagemode]', el).addEventListener('click', (e) => { e.stopPropagation(); openPageSettings(); });

  /* ---- 当前生效的翻页方式 ---- */
  function effectiveMode() {
    if (state.read.mode !== 'auto') return state.read.mode;
    return window.matchMedia('(min-width:900px)').matches ? 'scroll' : 'strip';
  }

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
      $('[data-prev]', el).disabled = !data.prevCid;
      $('[data-next]', el).disabled = !data.nextCid;
      const pageEls = $$('#pages img', el);
      pageEls.forEach((img) => {
        const done = () => img.classList.remove('pending');
        img.complete ? done() : img.addEventListener('load', done, { once: true });
        img.addEventListener('error', () => { img.classList.remove('pending'); img.alt = '第 ' + (Number(img.dataset.i) + 1) + ' 页加载失败'; }, { once: true });
      });
      reader.total = pageEls.length;
      applyMode(0);
      // 续读：上次进度在同一话时跳回原页
      const saved = state.progress[reader.id];
      if (saved && saved.cid === reader.cid && saved.index > 1) {
        setTimeout(() => gotoPage(saved.index - 1, false), 180);
      }
      scroller.scrollTop = 0;
      if (data.nextCid) setTimeout(() => { fetch('/api/comics/' + reader.id + '/chapters/' + data.nextCid).catch(() => {}); }, 1200);
    } catch (error) {
      boot.innerHTML = '<div class="reader-boot">' + ICON.info + '<span>' + esc(error.message) + '</span><button class="btn" data-again>重试</button></div>';
      $('[data-again]', el)?.addEventListener('click', () => loadChapter(true));
    }
  }

  /* ---- 渲染模式 ---- */
  function applyMode(keepIndex = 0) {
    const mode = effectiveMode();
    el.dataset.mode = mode;
    const pages = $('#pages', el);
    if (!pages) return;
    const imgs = $$('img', pages);
    reader.total = imgs.length;
    el.classList.toggle('fit-height', state.read.fit === 'height');
    el.classList.toggle('rtl', state.read.rtl);
    if (mode === 'strip') {
      pages.style.transform = '';
      pages.style.height = '';
      scroller.onscroll = onScrollModeScroll;
      scroller.scrollTop = 0;
      requestAnimationFrame(() => { gotoPage(keepIndex, false); if (reader.total) paint(keepIndex); });
    } else if (mode === 'scroll') {
      pages.style.transform = '';
      pages.style.height = '';
      scroller.onscroll = onScrollModeScroll;
      gotoPage(keepIndex, false);
    } else {
      // strip：单页横滑，容器按最高页撑开
      scroller.onscroll = null;
      scroller.scrollTop = 0;
      imgs.forEach((img) => { img.style.maxHeight = '100%'; });
      requestAnimationFrame(() => {
        const h = Math.max(...imgs.map((i) => i.getBoundingClientRect().height || 0));
        if (h > 0) pages.style.height = h + 'px';
        gotoPage(keepIndex, false);
      });
    }
    paint(keepIndex);
  }

  function onScrollModeScroll() {
    const mid = scroller.scrollTop + scroller.clientHeight * 0.45;
    let idx = 0;
    $$('#pages img', el).forEach((img, i) => { if (img.offsetTop <= mid) idx = i; });
    paint(idx);
  }

  function gotoPage(i, animate = true) {
    const pages = $('#pages', el);
    if (!pages) return;
    const imgs = $$('img', pages);
    if (!imgs.length) return;
    const idx = Math.max(0, Math.min(imgs.length - 1, i));
    reader.index = idx;
    if (effectiveMode() === 'strip') {
      const visual = state.read.rtl ? imgs.length - 1 - idx : idx;
      pages.style.transition = animate ? 'transform .26s cubic-bezier(.22,.61,.36,1)' : 'none';
      pages.style.transform = 'translate3d(' + (-visual * 100) + '%,0,0)';
      if (!animate) requestAnimationFrame(() => { pages.style.transition = ''; });
    } else if (effectiveMode() === 'scroll') {
      const img = imgs[idx];
      if (img) scroller.scrollTo({ top: Math.max(0, img.offsetTop - 6), behavior: animate ? 'smooth' : 'auto' });
    }
    paint(idx);
    // 终点自动续读
    if (idx === imgs.length - 1 && state.read.autoNext && reader.data?.nextCid && effectiveMode() !== 'scroll') {
      clearTimeout(reader._autoNext);
      reader._autoNext = setTimeout(() => { if (reader && reader.index === imgs.length - 1) goChapter(1); }, 900);
    } else {
      clearTimeout(reader._autoNext);
    }
  }

  function step(delta) {
    const total = reader.total || 0;
    if (!total) return;
    if (delta > 0 && reader.index >= total - 1) {
      if (reader.data?.nextCid) goChapter(1);
      return;
    }
    if (delta < 0 && reader.index <= 0) {
      if (reader.data?.prevCid) goChapter(-1);
      return;
    }
    gotoPage(reader.index + delta);
  }

  function paint(idx) {
    const total = reader.total || 0;
    reader.index = idx;
    $('#pg', el).textContent = (idx + 1) + ' / ' + total;
    const prev = state.progress[reader.id];
    if (!prev || prev.cid !== reader.cid || prev.index !== idx + 1) {
      state.progress[reader.id] = { cid: reader.cid, index: idx + 1, total, at: Date.now(), title: reader.data?.title, comicTitle: reader.data?.comicTitle, cover: prev?.cover };
      writeJSON('mj-progress', state.progress);
    }
  }

  /* ---- 手势与点击 ---- */
  let touch = null;
  scroller.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { touch = null; return; }
    touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), moved: false };
  }, { passive: true });
  scroller.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const dx = e.touches[0].clientX - touch.x;
    const dy = e.touches[0].clientY - touch.y;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) touch.moved = true;
    if (effectiveMode() === 'strip' && Math.abs(dx) > Math.abs(dy) * 1.4) e.preventDefault();
  }, { passive: false });
  scroller.addEventListener('touchend', (e) => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    const dt = Date.now() - touch.t;
    const mode = effectiveMode();
    const wasTap = !touch.moved && dt < 260;
    touch = null;
    if (mode === 'strip' && Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy)) {
      const forward = state.read.rtl ? dx > 0 : dx < 0;
      step(forward ? 1 : -1);
      return;
    }
    if (wasTap) {
      if (uiHidden()) { hideUI(); return; }
      if (!state.read.tap) { hideUI(); return; }
      if (mode === 'scroll') { hideUI(); return; }
      const rect = scroller.getBoundingClientRect();
      const x = (t.clientX - rect.left) / rect.width;
      if (mode === 'strip') {
        if (x < 0.35) step(state.read.rtl ? 1 : -1);
        else if (x > 0.65) step(state.read.rtl ? -1 : 1);
        else hideUI();
      } else {
        if (x < 0.35) step(-1);
        else if (x > 0.65) step(1);
        else hideUI();
      }
    }
  }, { passive: true });

  // 鼠标/触控板点击（桌面 slide 模式）
  scroller.addEventListener('click', (e) => {
    if (effectiveMode() !== 'strip') return;
    if (e.target.closest('button, a, .preview-bar')) return;
    if (e.target.tagName === 'IMG') {
      const rect = scroller.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      if (uiHidden()) hideUI();
      else if (x < 0.35) step(state.read.rtl ? 1 : -1);
      else if (x > 0.65) step(state.read.rtl ? -1 : 1);
      else hideUI();
    }
  });

  // 键盘
  reader._onKey = (e) => {
    const mode = effectiveMode();
    if (e.key === 'Escape') { closeReader(); history.length > 1 ? history.back() : (location.hash = '#/comic/' + id); return; }
    if (mode === 'scroll') {
      if (e.key === 'ArrowDown' || e.key === ' ') { e.preventDefault(); scroller.scrollBy({ top: scroller.clientHeight * 0.9, behavior: 'smooth' }); }
      if (e.key === 'ArrowUp') { e.preventDefault(); scroller.scrollBy({ top: -scroller.clientHeight * 0.9, behavior: 'smooth' }); }
      return;
    }
    const fwd = state.read.rtl ? -1 : 1;
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'd'].includes(e.key)) { e.preventDefault(); step(mode === 'strip' ? fwd : 1); }
    if (['ArrowLeft', 'ArrowUp', 'PageUp', 'a'].includes(e.key)) { e.preventDefault(); step(mode === 'strip' ? -fwd : -1); }
    if (e.key === 'ArrowLeft' && mode === 'scroll') step(-1);
    if (e.key === 'Home') { e.preventDefault(); gotoPage(0); }
    if (e.key === 'End') { e.preventDefault(); gotoPage((reader.total || 1) - 1); }
  };
  window.addEventListener('keydown', reader._onKey);

  // 滚轮（strip 模式翻页、scroll 模式原生滚动）
  reader._onWheel = (e) => {
    if (effectiveMode() !== 'strip') return;
    if (Math.abs(e.deltaY) < 18) return;
    const now = Date.now();
    if (reader._wheelLock && now - reader._wheelLock < 260) return;
    reader._wheelLock = now;
    step(e.deltaY > 0 ? 1 : -1);
  };
  scroller.addEventListener('wheel', reader._onWheel, { passive: true });

  function goChapter(dir) {
    const d = reader.data; if (!d) return;
    const target = dir < 0 ? d.prevCid : d.nextCid;
    if (!target) { toast(dir < 0 ? '已经是第一话' : '已经是最后一话'); return; }
    reader.cid = target;
    location.hash = chapterLink(reader.id, target);
  }

  await loadChapter();
}

/* ---------- 翻页方式设置 ---------- */
const READ_MODES = [
  { id: 'auto', name: '自动', desc: '手机左右翻页 · 电脑上下滚动' },
  { id: 'strip', name: '左右翻页', desc: '一屏一页，左右滑动或点击两侧' },
  { id: 'scroll', name: '上下滚动', desc: '瀑布式连续下滑，任你自由滚' },
];

function openPageSettings() {
  const dlg = $('#sheet'); const body = $('#sheet-body');
  const r = state.read;
  const seg = (key, value) => 'data-set="' + key + ':' + value + '"' + ((r[key]) === value ? ' class="on"' : '');
  body.innerHTML = '<h3>翻页方式</h3>' +
    '<p class="sheet-sub">设置只存在这台设备上，下次打开自动沿用。</p>' +
    '<div class="seg-group"><span class="seg-label">阅读模式</span>' +
      '<div class="seg">' +
        ['auto', 'strip', 'scroll'].map((m) => {
          const item = READ_MODES.find((x) => x.id === m);
          return '<button ' + seg('mode', m) + '><b>' + item.name + '</b><i>' + item.desc + '</i></button>';
        }).join('') +
      '</div></div>' +
    '<div class="seg-group"><span class="seg-label">页面适配</span>' +
      '<div class="seg two">' +
        '<button ' + seg('fit', 'width') + '><b>适应宽度</b><i>横向完整，纵向可滑</i></button>' +
        '<button ' + seg('fit', 'height') + '><b>适应高度</b><i>一屏一页不裁切</i></button>' +
      '</div></div>' +
    '<div class="switches">' +
      '<label class="switch-row"><span><b>从右往左</b><i>日漫顺序，点右侧回上一页</i></span><input type="checkbox" data-set="rtl" ' + (r.rtl ? 'checked' : '') + '><em></em></label>' +
      '<label class="switch-row"><span><b>点击翻页</b><i>点屏幕左右三分之一翻页</i></span><input type="checkbox" data-set="tap" ' + (r.tap ? 'checked' : '') + '><em></em></label>' +
      '<label class="switch-row"><span><b>翻到末页自动下一话</b><i>仅左右翻页模式生效</i></span><input type="checkbox" data-set="autonext" ' + (r.autoNext ? 'checked' : '') + '><em></em></label>' +
    '</div>' +
    '<div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap"><button class="btn primary" data-done>完成</button></div>';
  dlg.showModal();

  const write = () => {
    localStorage.setItem('mj-read-mode', state.read.mode);
    localStorage.setItem('mj-read-rtl', state.read.rtl ? '1' : '0');
    localStorage.setItem('mj-read-fit', state.read.fit);
    localStorage.setItem('mj-read-tap', state.read.tap ? '1' : '0');
    localStorage.setItem('mj-read-autonext', state.read.autoNext ? '1' : '0');
  };

  const refresh = () => {
    const keep = reader ? reader.index : 0;
    $$('[data-set]', body).forEach((node) => {
      const [key, value] = node.dataset.set.split(':');
      if (node.tagName === 'INPUT') node.checked = !!state.read[key];
      else node.classList.toggle('on', state.read[key] === value);
    });
    if (reader) applyModeForReader(keep);
  };

  $$('[data-set]', body).forEach((node) => {
    node.addEventListener('click', (e) => {
      const [key, value] = node.dataset.set.split(':');
      if (node.tagName === 'INPUT') {
        state.read[key] = node.checked;
      } else {
        e.preventDefault();
        state.read[key] = value;
      }
      write(); refresh();
    });
  });
  $('[data-done]', body).addEventListener('click', () => dlg.close());
}

// 设置面板改动后立刻作用到当前阅读器（不重载章节）
function applyModeForReader(keepIndex) {
  if (!reader || !reader.el) return;
  const el = reader.el;
  const scroller = $('#rs', el);
  const pages = $('#pages', el);
  if (!pages) return;
  const imgs = $$('img', pages);
  const mode = state.read.mode !== 'auto' ? state.read.mode : (window.matchMedia('(min-width:900px)').matches ? 'scroll' : 'strip');
  el.dataset.mode = mode;
  el.classList.toggle('fit-height', state.read.fit === 'height');
  el.classList.toggle('rtl', state.read.rtl);
  pages.style.transition = 'none';
  pages.style.transform = '';
  pages.style.height = '';
  if (mode === 'strip') {
    const visual = state.read.rtl ? imgs.length - 1 - keepIndex : keepIndex;
    requestAnimationFrame(() => {
      const h = Math.max(...imgs.map((i) => i.getBoundingClientRect().height || 0));
      if (h > 0) pages.style.height = h + 'px';
      pages.style.transform = 'translate3d(' + (-visual * 100) + '%,0,0)';
      pages.style.transition = '';
    });
    scroller.onscroll = null;
  } else if (mode === 'scroll') {
    scroller.onscroll = () => {
      const mid = scroller.scrollTop + scroller.clientHeight * 0.45;
      let idx = 0;
      imgs.forEach((img, i) => { if (img.offsetTop <= mid) idx = i; });
      const pg = $('#pg', el); if (pg) pg.textContent = (idx + 1) + ' / ' + imgs.length;
      if (reader) reader.index = idx;
    };
  }
  const pg = $('#pg', el); if (pg) pg.textContent = (keepIndex + 1) + ' / ' + imgs.length;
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