/* 커피값 v0.4 — 전국판
 * 구조: data/index.json(브랜드·지역 인덱스) → 지역 data/stores/{시도}-{시군구}[-n].json
 *      → 전국 매장 검색은 data/search.json(이름·브랜드·지역번호만, 검색할 때만 받는다)
 * 지도 마커는 '연 지역'만. 목록은 지역 단위 지연 로드. 이웃 지역은 유휴 시간에 미리 받는다.
 * 다른 지역 미리 보기: 지역 선택(최근 본 지역·즐겨찾기 포함) + 지역명 검색 + 전국 매장 검색.
 */
const CFG = {
  indexUrl: 'data/index.json',
  searchUrl: 'data/search.json',
  menusUrl: 'data/menus.json',
  areasUrl: 'data/areas.json',
  geoUrl: 'data/geo.json',
  regionUrl: (k, p) => `data/stores/${encodeURIComponent(k)}${p ? '-' + p : ''}.json`,
  keyPin: 'cafegap.pin.v1',
  keyOverrides: 'cafegap.overrides.v1',
  keyHistory: 'cafegap.history.v1',
  keyRegion: 'cafegap.region.v1',
  keyRecents: 'cafegap.recents.v1',
  keyFavs: 'cafegap.favs.v1',
  defaultPin: '1234',
  prefetchRadiusKm: 22,
  prefetchMax: 3,
  searchMinChars: 2
};

const S = {
  brands: {}, brandList: [], regions: [], regionById: {},
  menuKeys: [], center: null, centerLabel: '', myPos: null,
  regionKey: null, regionStores: {},        // key -> array
  overrides: {}, history: [], pin: CFG.defaultPin,
  recents: [], favs: [],
  brand: 'all', sort: 'distance', radius: 0, q: '',
  searchData: null, searchLoading: false,
  menus: null, areas: null, geo: null,
  map: null, markers: {}, meMarker: null, meCircle: null, myAcc: null, radiusCircle: null, radiusMask: null,
  flyId: 0, flyTimer: null, flying: false, markerRAF: 0,
  geoCentered: false, movedByUser: false, silentView: false,   // 지도 시점: 첫 GPS 확정 때 한 번만 내 위치로
  selectedId: null, adminStoreId: null, adm: null, admLoading: false, tempPass: null,
  timings: { started: performance.now() }
};

const ME_ZOOM = 16;      // 내 위치를 주인공으로 두는 첫 화면 배율(동네 블록 + 주변 300~500m)

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (n) => (n == null || isNaN(n)) ? '' : Number(n).toLocaleString('ko-KR') + '원';
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

function haversine(a, b) {
  if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const R = 6371000, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const la1 = a.lat * Math.PI / 180, la2 = b.lat * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => m == null || isNaN(m) ? '' : (m < 1000 ? Math.round(m / 10) * 10 + 'm' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + 'km');

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

/* ── 가격 ── */
function brandMenu(key) {
  if (S.menus && S.menus[key]) return S.menus[key];
  return [];
}
async function ensureMenus() {
  if (S.menus) return;
  try {
    const r = await fetch(CFG.menusUrl, { cache: 'force-cache' });
    const d = await r.json();
    S.menus = d.brands || {};
    S.menuKeys = d.menuKeys || S.menuKeys;
  } catch (e) { S.menus = {}; }
}
async function ensureAreas() {
  if (S.areas) return;
  try {
    const r = await fetch(CFG.areasUrl, { cache: 'force-cache' });
    S.areas = await r.json();
    S.regions.forEach((rg) => { rg.subs = S.areas[rg.key] || []; });
  } catch (e) { S.areas = {}; }
}

function effectiveMenu(s) {
  const b = S.brands[s.b];
  if (!b) return [];
  const seedOv = s.ov || {}, userOv = S.overrides[s.id] || {};
  return brandMenu(s.b).map((m) => {
    const base = { hot: m.hot, ice: m.ice };
    const merged = Object.assign({}, base);
    [seedOv[m.key], userOv[m.key]].forEach((ov) => {
      if (!ov) return;
      if (ov.hot != null) merged.hot = ov.hot;
      if (ov.ice != null) merged.ice = ov.ice;
    });
    const uv = userOv[m.key];
    return {
      key: m.key, label: m.label, hot: merged.hot, ice: merged.ice, base,
      est: !!m.est,
      changed: !!uv && ((uv.hot != null && uv.hot !== base.hot) || (uv.ice != null && uv.ice !== base.ice))
    };
  });
}
function mainPrice(s) {
  let m = effectiveMenu(s).find((x) => x.key === 'americano');
  if (!m) {
    const b = S.brands[s.b];
    if (b && b.am) m = Object.assign({ key: 'americano', label: '아메리카노' }, b.am);
    else return null;
  }
  const v = m.ice != null ? m.ice : m.hot;
  if (v == null) return null;
  return { value: v, hot: m.hot, ice: m.ice, diffHot: (m.hot != null && m.ice != null && m.hot !== m.ice) ? m.hot : null };
}

/* ── 위치·지역 ── */
async function ensureGeoIndex() {
  if (S.geo) return;
  try {
    const r = await fetch(CFG.geoUrl, { cache: 'force-cache' });
    S.geo = await r.json();
  } catch (e) { S.geo = []; }
}
function nearestRegionByDong(lat, lng) {
  if (!S.geo || !S.geo.length) return null;
  let best = null;
  for (const [y, x, ri] of S.geo) {
    const d = (lat - y) * (lat - y) + (lng - x) * (lng - x) * 0.62;
    if (!best || d < best.d) best = { d, ri };
  }
  return best ? S.regions[best.ri] : null;
}
function nearestRegion(lat, lng) {
  let best = null;
  S.regions.forEach((r) => {
    if (r.lat == null) return;
    const d = haversine({ lat, lng }, { lat: r.lat, lng: r.lng });
    if (!best || d < best.d) best = { d, r };
  });
  return best ? best.r : null;
}
function neighborsOf(key, limit) {
  const me = S.regionById[key];
  if (!me || me.lat == null) return [];
  return S.regions
    .filter((r) => r.key !== key && r.lat != null)
    .map((r) => ({ r, d: haversine({ lat: me.lat, lng: me.lng }, { lat: r.lat, lng: r.lng }) }))
    .filter((x) => x.d <= CFG.prefetchRadiusKm * 1000)
    .sort((a, b) => a.d - b.d)
    .slice(0, limit)
    .map((x) => x.r.key);
}

async function loadRegion(key, opts) {
  opts = opts || {};
  if (!key) return;
  if (S.regionStores[key] && !opts.force) {
    S.regionKey = key;
    rememberRegion(key);
    computeLocal();
    render();
    updateLocPill();
    return;
  }
  const t0 = performance.now();
  const btn = $('#regionName');
  if (btn && !opts.silent) btn.textContent = '불러오는 중…';
  const meta = S.regionById[key];
  const parts = (meta && meta.parts) || 1;
  try {
    const urls = parts > 1
      ? Array.from({ length: parts }, (_, i) => CFG.regionUrl(key, i + 1))
      : [CFG.regionUrl(key)];
    const payloads = await Promise.all(urls.map((u) => fetch(u, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : { stores: [] })).catch(() => ({ stores: [] }))));
    S.regionStores[key] = payloads.reduce((a, d) => a.concat(d.stores || []), []).map((s) => Object.assign({}, s, {
      region: key,
      lat: s.y != null ? s.y : null,
      lng: s.x != null ? s.x : null,
      c: s.c || 'e'      // v0.6: 지역 파일에서 확정 좌표('e')는 생략되어 있다
    }));
    S.timings['region_' + key] = Math.round(performance.now() - t0);
    if (!opts.silent) {
      S.regionKey = key;
      rememberRegion(key);
      computeLocal();
      render();
      updateLocPill();
      prefetchNeighbors(key);
    }
  } catch (e) {
    if (!opts.silent) toast('지역 정보를 불러오지 못했습니다.');
  }
}

function updateLocPill() {
  const el = $('#locText');
  if (!el) return;
  if (S.myPos) el.textContent = '현재 위치 · ' + (S.regionLabel || '');
  else el.textContent = S.regionLabel ? '선택 지역 · ' + S.regionLabel : '위치 미확인';
}

function computeLocal() {
  // 지금 보고 있는 지역이 내 위치 근처인지 (멀리 보는 중이면 거리 대신 주소만 보여 준다)
  const r = S.regionById[S.regionKey];
  S.inLocal = !S.myPos ? false : !!(r && r.lat != null && haversine(S.myPos, { lat: r.lat, lng: r.lng }) < 25000);
}

function rememberRegion(key) {
  try { localStorage.setItem(CFG.keyRegion, key); } catch (e) {}
  S.recents = [key].concat((S.recents || []).filter((k) => k !== key)).slice(0, 6);
  store.set(CFG.keyRecents, S.recents);
}

let pfTimer = null;
function prefetchNeighbors(key) {
  const list = neighborsOf(key, CFG.prefetchMax);
  const go = () => {
    list.forEach((k, i) => {
      if (S.regionStores[k]) return;
      setTimeout(() => loadRegion(k, { silent: true }), i * 260);
    });
  };
  if (pfTimer) clearTimeout(pfTimer);
  // 첫 화면(목록·지도)이 그려진 뒤로 미룬다 — 이웃 지역 파일이 첫 화면 전송과 경쟁하지 않게.
  const later = () => { pfTimer = setTimeout(go, 1600); };
  if ('requestIdleCallback' in window) pfTimer = requestIdleCallback(later, { timeout: 4000 });
  else later();
}

/* ── 목록 ── */
function allStores() {
  return S.regionKey && S.regionStores[S.regionKey] ? S.regionStores[S.regionKey] : [];
}
function visibleStores() {
  const toks = queryTokens(S.q.trim());
  let list = allStores().filter((s) => {
    if (S.brand !== 'all' && s.b !== S.brand) return false;
    if (toks.length) {
      const b = S.brands[s.b] || {};
      const hay = (s.n + ' ' + (b.name || '') + ' ' + (s.a || '') + ' ' + (s.n || '')).toLowerCase();
      if (!toks.every((t) => hay.indexOf(t) >= 0)) return false;
    }
    return true;
  }).map((s) => Object.assign({}, s, { dist: haversine(S.center, s) }));
  if (S.radius) list = list.filter((s) => s.dist != null && s.dist <= S.radius + 30);
  const far = (x) => (x == null ? Infinity : x);
  if (S.sort === 'price') {
    list.sort((a, b) => {
      const pa = mainPrice(a), pb = mainPrice(b);
      const va = pa ? pa.value : Infinity, vb = pb ? pb.value : Infinity;
      if (va !== vb) return va - vb;
      const da = far(a.dist), db = far(b.dist);
      return da === db ? 0 : (da < db ? -1 : 1);
    });
  } else {
    list.sort((a, b) => {
      const da = far(a.dist), db = far(b.dist);
      if (da === db) return a.n.localeCompare(b.n, 'ko');
      return da < db ? -1 : 1;
    });
  }
  return list;
}

/* 브랜드 로고 (assets/brands/{키}-96·192.webp). 데이터에 logo가 없으면 빈 문자열 → 기존 색 점·이니셜로 폴백 */
function brandLogo(b, size) {
  return b && b.logo ? `${b.logo}-${size}.webp` : '';
}
function logoWH(b, h) {
  const ar = b && b.logoAspect ? b.logoAspect : 1;
  return `width="${Math.round(h * ar)}" height="${h}"`;
}
/* 로고 파일을 못 받으면 색 점·이니셜·브랜드 사진으로 조용히 폴백 */
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.classList.contains('blogo') || img.dataset.fbDone) return;
  img.dataset.fbDone = '1';
  const b = S.brands[img.dataset.b] || {};
  const kind = img.dataset.fb;
  if (kind === 'photo') {
    img.parentNode.innerHTML = `<img class="sthumb" src="assets/stores/brand-${esc(img.dataset.b)}-160.webp?v=3" width="56" height="56" alt="" loading="lazy" decoding="async">`;
  } else if (kind === 'photo640') {
    img.className = '';
    img.src = `assets/stores/brand-${esc(img.dataset.b)}-640.webp?v=3`;
    img.alt = '';
  } else if (kind === 'dot') {
    const i = document.createElement('i');
    i.className = 'b';
    i.style.background = b.color || '#999';
    img.replaceWith(i);
  } else {
    const p = img.parentNode;
    p.textContent = (b.initial || '?').slice(0, 1);
    if (b.color) { p.style.background = b.color; p.style.color = b.ink || '#fff'; }
  }
}, true);
function storeThumb(s) {
  const b = S.brands[s.b] || {};
  const lg = s.p ? '' : brandLogo(b, 96);
  if (lg) {
    return `<span class="sthumb sthumb-logo"><img class="blogo" data-fb="photo" data-b="${esc(s.b)}" src="${lg}" ${logoWH(b, 40)} alt="" loading="lazy" decoding="async"></span>`;
  }
  const base = s.p ? `assets/stores/${encodeURIComponent(s.id)}` : `assets/stores/brand-${s.b}`;
  return `<img class="sthumb" src="${base}-160.webp?v=3" srcset="${base}-160.webp?v=3 160w, ${base}-320.webp?v=3 320w" sizes="56px" width="56" height="56" alt="" loading="lazy" decoding="async">`;
}

/* ── 전국 검색 ── */
async function ensureSearchIndex() {
  if (S.searchData || S.searchLoading) return S.searchData;
  S.searchLoading = true;
  try {
    const t0 = performance.now();
    const r = await fetch(CFG.searchUrl, { cache: 'force-cache' });
    S.searchData = await r.json();
    S.timings.searchIndexMs = Math.round(performance.now() - t0);
  } catch (e) {
    S.searchData = { rows: [], regions: [] };
  }
  S.searchLoading = false;
  return S.searchData;
}

function queryTokens(q) {
  return String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
}
function globalMatches(q) {
  if (!S.searchData || !q || q.length < CFG.searchMinChars) return [];
  const toks = queryTokens(q);
  if (!toks.length) return [];
  const out = [];
  const bcodes = Array.isArray(S.searchData.brands) ? S.searchData.brands : null;
  for (const row of S.searchData.rows) {
    const i = row.indexOf('|');
    const j = row.indexOf('|', i + 1);
    let b = row.slice(0, i);
    if (bcodes) b = bcodes[parseInt(b, 16)] || b;   // v0.6: 한 글자 브랜드 코드
    const n = row.slice(i + 1, j), ri = +row.slice(j + 1);
    const bn = (S.brands[b] || {}).name || '';
    const hay = (bn + ' ' + n + ' ' + bn.replace(/\s/g, '')).toLowerCase();
    if (toks.every((t) => hay.indexOf(t) >= 0)) {
      out.push({ b, n, ri });
      if (out.length >= 60) break;
    }
  }
  return out;
}

function renderGlobalResults(q) {
  const box = $('#globalResults');
  if (!box) return;
  if (!q || q.length < CFG.searchMinChars) { box.innerHTML = ''; box.hidden = true; return; }
  if (!S.searchData) {
    box.hidden = false;
    box.innerHTML = `<div class="gshead">전국 매장 검색 준비 중…</div>`;
    ensureSearchIndex().then(() => renderGlobalResults(S.q));
    return;
  }
  const hits = globalMatches(q);
  if (!hits.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = `<div class="gshead">전국 검색 <b>${hits.length}곳</b><span>다른 지역 매장도 바로 열 수 있습니다</span></div>
    <div class="gslist">${hits.map((h) => {
    const b = S.brands[h.b] || { name: h.b, color: '#999', ink: '#fff', initial: '?' };
    const r = S.regions[h.ri] || { key: '', sido: '', name: '' };
    const lg = brandLogo(b, 96);
    return `<button class="gsrow" data-b="${esc(h.b)}" data-n="${esc(h.n)}" data-rk="${esc(r.key)}">
        ${lg
      ? `<span class="gio gio-logo"><img class="blogo" data-fb="initial" data-b="${esc(h.b)}" src="${lg}" ${logoWH(b, 18)} alt="" loading="lazy" decoding="async"></span>`
      : `<span class="gio" style="background:${b.color};color:${b.ink || '#fff'}">${esc((b.initial || '?').slice(0, 1))}</span>`}
        <span class="gname"><b>${esc(h.n)}</b><span>${esc(b.name)} · ${esc(r.sido)} ${esc(r.name)}</span></span>
        <span class="go">›</span></button>`;
  }).join('')}</div>`;
  $$('#globalResults .gsrow').forEach((btn) => {
    btn.onclick = () => openFromSearch(btn.dataset.b, btn.dataset.n, btn.dataset.rk);
  });
}

async function openFromSearch(brandKey, name, rkey) {
  if (!rkey) return;
  const r = S.regionById[rkey];
  if (r && r.lat != null && rkey !== S.regionKey) {
    S.center = { lat: r.lat, lng: r.lng };
    S.centerLabel = r.sido + ' ' + r.name;
    S.regionLabel = S.centerLabel;
    S.myPos = null;
    drawMe();
    S.pendingFit = true;
  }
  await loadRegion(rkey);
  updateLocPill();
  const found = (S.regionStores[rkey] || []).find((s) => s.b === brandKey && s.n === name);
  S.q = '';
  const inp = $('#searchInput'); if (inp) inp.value = '';
  render();
  renderGlobalResults('');
  if (found) openDetail(found.id);
  else toast('해당 지역에서 매장을 찾지 못했습니다.');
}

function renderList(list) {
  const ul = $('#storeList');
  if (!list.length) {
    const bb = S.brand !== 'all' ? (S.brands[S.brand] || {}) : null;
    const hasGlobal = S.q && S.searchData && globalMatches(S.q.trim()).length > 0;
    ul.innerHTML = `<li class="emptybox">${esc(S.regionLabel || '이 지역')}에 ${bb ? esc(bb.name) + ' ' : ''}매장이 없습니다.${
      hasGlobal ? '<br>위 전국 검색 결과에서 매장을 눌러 보세요.'
        : (S.q ? '<br>검색어를 지우거나 지역을 바꿔 보세요.' : '<br>지역을 골라 보세요.')}</li>`;
    return;
  }
  const shown = list.slice(0, 400);
  ul.innerHTML = shown.map((s) => {
    const b = S.brands[s.b] || { name: s.b, color: '#999', ink: '#fff', initial: '?' };
    const mp = mainPrice(s);
    const priceHtml = mp
      ? `<div class="p">${won(mp.value)}</div>${mp.diffHot ? `<div class="h">핫 ${won(mp.diffHot)}</div>` : ''}`
      : `<div class="na">가격 미확인</div>`;
    const approx = s.c === 'a' || s.c === 'n' ? '<span class="tag">위치 근사</span>' : '';
    return `<li><button class="scard${s.id === S.selectedId ? ' sel' : ''}" data-id="${esc(s.id)}">
      ${storeThumb(s)}
      <div class="smain">
        <div class="sbrand">${esc(b.name)}${approx}</div>
        <div class="sname">${esc(s.n)}</div>
        <div class="smeta">${s.dist != null && S.inLocal ? esc(fmtDist(s.dist)) + (s.a ? ' · ' : '') : ''}${esc(s.a || '주소 정보 없음')}</div>
      </div>
      <div class="sprice">${priceHtml}</div>
    </button></li>`;
  }).join('') + (list.length > shown.length
    ? `<li class="listfoot">${list.length - shown.length}곳은 목록에 표시하지 않았습니다. 브랜드나 검색어로 좁혀 보세요.</li>` : '');
}

function renderChipCounts(list) {
  $$('#brandChips .chip').forEach((c) => {
    const k = c.dataset.brand;
    const n = k === 'all' ? list.length : list.filter((s) => s.b === k).length;
    const span = $('.n', c);
    if (span) span.textContent = n ? String(n) : '';
  });
}

function renderSummary(list) {
  const el = $('#summary');
  const prices = list.map((s) => mainPrice(s)).filter(Boolean).map((p) => p.value);
  const low = prices.length ? Math.min.apply(null, prices) : null;
  const parts = [`<b>${esc(S.regionLabel || '지역')}</b> · 매장 <b>${list.length}곳</b>`];
  if (low != null) parts.push(`아메리카노 최저 <b>${won(low)}</b>`);
  el.innerHTML = `<span class="s1">${parts.join(' · ')}</span>`;
}

/* ── 지도 ── */
function initMap() {
  if (typeof L === 'undefined') return;
  S.map = L.map('map', { zoomControl: false, attributionControl: true, preferCanvas: true,
    zoomSnap: 0.25, zoomDelta: 0.5 })   // 소수 배율 — 반경 단계가 훅 튀지 않고 원 크기에 맞춰 잡힌다
    .setView([S.center.lat, S.center.lng], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap', keepBuffer: 4,
    updateWhenIdle: false, updateWhenZooming: false   // 비행 중 타일 갈아끼우기 멈춤 — 빈칸·깜빡임 방지
  }).addTo(S.map);
  S.svg = L.svg({ padding: 0.4 });   // 원(정확도·반경)은 캔버스 대신 SVG 로 그려 선명하게
  // 사용자가 지도를 직접 옮기거나 지역·매장으로 시점이 잡히면, 늦게 온 GPS로 끌어오지 않는다.
  S.map.on('dragstart zoomstart', () => { if (!S.silentView && !S.flying) S.movedByUser = true; });
  // 배율이 바뀌면 가격 칩·클러스터를 그 배율에 맞게 다시 그린다.
  // 애니메이션 중에는 그리지 않고(마커가 튀지 않게) 끝난 뒤 한 번만.
  S.map.on('zoomend moveend', scheduleMarkers);
  drawMe();
  bindMapResize();
}
/* 화면에서 지도가 실제로 보이는 세로 구간(상단 바 아래 ~ 하단 시트 위). 고정값이 아니라 실측. */
function mapVisibleBand() {
  const H = S.map ? S.map.getSize().y : innerHeight;
  const tb = $('#topbar');
  const tbr = tb ? tb.getBoundingClientRect() : null;
  const top = tbr ? clamp(tbr.bottom + 6, 0, H - 200) : 0;
  const sheet = $('#sheet');
  const shr = sheet ? sheet.getBoundingClientRect() : null;
  const bottom = shr ? clamp(shr.top - 6, top + 140, H) : H;
  return { top, bottom, mid: (top + bottom) / 2, height: bottom - top, H };
}
/* 한 지점이 '보이는 지도 영역'의 세로 한가운데에 오도록 시점을 잡는다(하단 시트 보정).   지도 중심을 그만큼 위로 올려, 내 위치 점이 시트에 가리지 않게 한다. */
function centerOnPoint(lat, lng, zoom) {
  if (!S.map || lat == null || lng == null) return;
  const z = zoom || ME_ZOOM;
  const band = mapVisibleBand();
  const size = S.map.getSize();
  const target = S.map.project([lat, lng], z);
  const center = S.map.unproject(target.add([0, size.y / 2 - band.mid]), z);
  S.silentView = true;
  try { S.map.setView([center.lat, center.lng], z, { animate: false }); } finally { S.silentView = false; }
}
/* 기존 호출부(상세 열기 등) 호환 */
function mapCenterTo(lat, lng, zoom) { centerOnPoint(lat, lng, zoom); }

function drawMe() {
  if (!S.map) return;
  if (!S.myPos) {           // 위치를 아직 모를 때는 가짜 점을 찍지 않는다
    if (S.meMarker) { S.map.removeLayer(S.meMarker); S.meMarker = null; }
    if (S.meCircle) { S.map.removeLayer(S.meCircle); S.meCircle = null; }
    return;
  }
  const latlng = [S.myPos.lat, S.myPos.lng];
  if (!S.meMarker) {
    S.meMarker = L.marker(latlng, {
      zIndexOffset: 3000, interactive: false, keyboard: false,
      icon: L.divIcon({
        className: '', iconSize: [22, 22], iconAnchor: [11, 11],
        html: '<div class="mecoffeedot"><i class="mehalo"></i><i class="mecore"></i><span class="melabel">내 위치</span></div>'
      })
    }).addTo(S.map);
  } else S.meMarker.setLatLng(latlng);
  const acc = Number(S.myAcc);
  if (acc > 0) {
    const r = Math.min(acc, 3000);
    if (!S.meCircle) {
      S.meCircle = L.circle(latlng, { radius: r, color: '#2C7BE5', weight: 1.8, opacity: .62,
        fillColor: '#2C7BE5', fillOpacity: .10, interactive: false, className: 'meacc', renderer: S.svg }).addTo(S.map);
    } else { S.meCircle.setLatLng(latlng); S.meCircle.setRadius(r); }
  } else if (S.meCircle) { S.map.removeLayer(S.meCircle); S.meCircle = null; }
}

/* 반경 원(500m/1km/3km) — 어디까지가 그 반경인지 지도에 그린다 */
function radiusBase() { return S.myPos || S.center; }
function radiusRing(c, radius, n) {
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.max(0.15, Math.cos(c.lat * Math.PI / 180)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([c.lat + dLat * Math.sin(t), c.lng + dLng * Math.cos(t)]);
  }
  return pts;
}
function drawRadiusCircle() {
  if (!S.map) return;
  const c = radiusBase();
  if (!S.radius || !c) {
    if (S.radiusCircle) { S.map.removeLayer(S.radiusCircle); S.radiusCircle = null; }
    if (S.radiusMask) { S.map.removeLayer(S.radiusMask); S.radiusMask = null; }
    return;
  }
  if (!S.radiusCircle) {
    S.radiusCircle = L.circle([c.lat, c.lng], { radius: S.radius, color: '#2C7BE5', weight: 1.8,
      opacity: .8, dashArray: '7 7', fillColor: '#2C7BE5', fillOpacity: .06, interactive: false,
      className: 'rcircle', renderer: S.svg }).addTo(S.map);
  } else { S.radiusCircle.setLatLng([c.lat, c.lng]); S.radiusCircle.setRadius(S.radius); }
  drawRadiusMask(c);
  S.radiusCircle.bringToFront();
  if (S.meCircle) S.meCircle.bringToFront();
}
/* 반경 밖을 살짝 어둡게 덮어 '이 안이 3km'가 한눈에 읽히게 한다(지도를 자르지는 않는다) */
const WORLD_RING = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
function drawRadiusMask(c) {
  if (!S.map || !c) return;
  const rings = [WORLD_RING, radiusRing(c, S.radius, 96)];
  if (!S.radiusMask) {
    S.radiusMask = L.polygon(rings, { stroke: false, fillColor: '#12100E', fillOpacity: .20,
      interactive: false, className: 'rmask', renderer: S.svg }).addTo(S.map);
  } else S.radiusMask.setLatLngs(rings);
}

/* 보이는 지도 영역(상단 바 아래 ~ 하단 시트 위)의 한가운데에 (lat,lng)이 오는 중심 */
function bandCenter(lat, lng, z) {
  const band = mapVisibleBand();
  const size = S.map.getSize();
  const p = S.map.project([lat, lng], z);
  const c = S.map.unproject(p.add([0, size.y / 2 - band.mid]), z);
  return [c.lat, c.lng];
}
/* 원 지름이 보이는 영역의 짧은 쪽을 93% 채우는 배율(0.25 단위) — 화면에 보이는 구간 ≈ 그 반경 */
function radiusZoom(lat) {
  const band = mapVisibleBand();
  const size = S.map.getSize();
  const short = Math.max(160, Math.min(size.x, band.height));
  const D = short * 0.93;
  const mpp0 = 156543.03392 * Math.cos(lat * Math.PI / 180);   // 배율 0에서 1px 이 덮는 미터
  const z = Math.log2(D * mpp0 / (2 * S.radius));
  return Math.max(11, Math.min(17, Math.round(z * 4) / 4));}
/* 반경 시점 이동 — 목표 중심·배율로 flyTo. 연달아 누르면 이전 애니메이션을 끊고 마지막 목표로 잇는다. */
function flyView(lat, lng, z, animate) {
  if (!S.map) return;
  const c = bandCenter(lat, lng, z);
  const id = ++S.flyId;
  S.silentView = true; S.flying = true;
  const done = () => {
    if (id !== S.flyId) return;              // 뒤이은 이동이 있으면 그쪽 상태를 건드리지 않는다
    S.flying = false; S.silentView = false; S.flyTimer = null;
  };
  clearTimeout(S.flyTimer);
  S.flyTimer = setTimeout(done, 1400);       // 애니메이션이 취소돼도 상태가 잠기지 않게
  if (animate) {
    S.map.once('moveend', done);
    S.map.flyTo(c, z, { animate: true, duration: 0.7, easeLinearity: 0.35 });
  } else {
    try { S.map.setView(c, z, { animate: false }); } finally { done(); }
  }
}

/* 반경에 맞춰 지도를 그 반경만큼 확대·이동(보이는 영역을 원이 90~95% 채운다) */
function applyRadiusView(animate) {
  if (!S.map) return;
  drawRadiusCircle();
  const c = radiusBase();
  if (!S.radius) {                       // 지역 전체: 원·마스크를 지우고 내 위치(또는 지역)로
    if (S.myPos) flyView(S.myPos.lat, S.myPos.lng, ME_ZOOM, !!animate);
    else fitView(visibleStores());
    if (!animate) drawMarkers(visibleStores());
    return;
  }
  if (!c) return;
  flyView(c.lat, c.lng, radiusZoom(c.lat), !!animate);
  if (!animate) drawMarkers(visibleStores());
}

function scheduleMarkers() {
  if (S.markerRAF) return;
  S.markerRAF = requestAnimationFrame(() => {
    S.markerRAF = 0;
    if (!S.regionKey) return;
    if (S.flying || S.map._animatingZoom) { setTimeout(scheduleMarkers, 120); return; }   // 애니메이션 끝난 뒤로 미룬다
    drawMarkers(visibleStores());
  });
}
function drawMarkers(list) {
  if (!S.map) return;
  const zoom = S.map.getZoom();
  // 배율 15 이하이거나 3km·지역 전체를 볼 때는 가격 칩을 숨겨 겹침을 줄인다.
  const showPrice = zoom >= 16 && S.radius < 3000;   // 3km에서는 칩을 숨긴다
  const cellMin = zoom >= 17 ? 0 : (zoom >= 16 ? 30 : (zoom >= 15 ? 38 : 48));
  const clusterMin = 2;
  const keep = {};
  // 가격 칩은 서로 겹치지 않게 가까운 매장부터 차례로 자리를 잡고, 자리가 없는 칩은 숨긴다.
  const pts = new Map();
  list.forEach((s) => { if (s.y != null && s.c !== 'a') pts.set(s.id, S.map.project([s.y, s.x], zoom)); });
  const chipOk = new Set();
  if (showPrice) {
    const placed = [];
    list.filter((s) => pts.has(s.id)).slice()
      .sort((a, b) => (a.dist == null ? 1e12 : a.dist) - (b.dist == null ? 1e12 : b.dist))
      .forEach((s) => {
        const p = pts.get(s.id);
        const box = { x1: p.x - 26, x2: p.x + 26, y1: p.y - 52, y2: p.y - 22 };
        if (placed.some((q) => !(box.x2 < q.x1 || box.x1 > q.x2 || box.y2 < q.y1 || box.y1 > q.y2))) return;
        placed.push(box); chipOk.add(s.id);
      });
  }
  const put = (key, latlng, icon, zOff, onClick, sig) => {
    keep[key] = true;
    const mk = S.markers[key];
    if (mk) {
      // 같은 그림이면 setIcon 을 다시 하지 않는다(마커 DOM·로고 다시 그리기 → 깜빡임 방지)
      if (mk.__sig !== sig) { mk.setIcon(icon); mk.__sig = sig; }
      mk.setLatLng(latlng); mk.setZIndexOffset(zOff);
    } else {
      const nm = L.marker(latlng, { icon, zIndexOffset: zOff, riseOnHover: true }).addTo(S.map);
      nm.__sig = sig;
      if (onClick) nm.on('click', onClick);
      S.markers[key] = nm;
    }
  };
  const drawStore = (s) => {
    const sel = s.id === S.selectedId;
    const b = S.brands[s.b] || { color: '#999', ink: '#fff' };
    const size = sel ? 40 : 28;
    const logo = s.p ? '' : brandLogo(b, 96);
    const pr = (showPrice && (sel || chipOk.has(s.id))) ? mainPrice(s) : null;
    const chip = pr ? `<span class="mkp">${won(pr.value)}</span>` : '';
    const inner = logo
      ? `<img class="blogo" data-fb="initial" data-b="${esc(s.b)}" src="${logo}" width="${Math.round(size * 0.78)}" height="${Math.round(size * 0.78)}" alt="" loading="eager" decoding="async">`
      : `<b>${esc((b.initial || '?').slice(0, 2))}</b>`;
    const html = `<div class="mk2${sel ? ' sel' : ''}" style="--bc:${b.color || '#999'};--bi:${b.ink || '#fff'}" title="${esc(s.n)}"><span class="mkc">${inner}</span>${chip}</div>`;
    const icon = L.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2, size], html });
    put(s.id, [s.y, s.x], icon, sel ? 1500 : 0, () => openDetail(s.id), html);
  };
  // 줌 배율에 따른 격자 클러스터(라이브러리 없이). 화면 밖으로 나가도 흔들리지 않게 월드 픽셀로 묶는다.
  const groups = new Map();
  const singles = [];
  list.forEach((s) => {
    if (s.y == null || s.c === 'a') return;
    if (!cellMin) { singles.push(s); return; }
    const p = S.map.project([s.y, s.x], zoom);
    const k = Math.floor(p.x / cellMin) + ':' + Math.floor(p.y / cellMin);
    let g = groups.get(k);
    if (!g) { g = { y: 0, x: 0, n: 0, items: [] }; groups.set(k, g); }
    g.y += s.y; g.x += s.x; g.n += 1; g.items.push(s);
  });
  singles.forEach(drawStore);
  groups.forEach((g, k) => {
    if (g.n < clusterMin || g.items.some((s) => s.id === S.selectedId)) { g.items.forEach(drawStore); return; }
    const lat = g.y / g.n, lng = g.x / g.n;
    const size = g.n >= 100 ? 46 : (g.n >= 20 ? 40 : 34);
    const html = `<div class="mkcl" style="width:${size}px;height:${size}px;font-size:${g.n >= 100 ? 11 : 12}px">${g.n}</div>`;
    const icon = L.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2], html });
    put('cl:' + k, [lat, lng], icon, 600, () => { S.map.setView([lat, lng], Math.min(zoom + 1, 18)); }, html);
  });
  Object.keys(S.markers).forEach((id) => {
    if (!keep[id]) { S.map.removeLayer(S.markers[id]); delete S.markers[id]; }
  });
}
function bindMapResize() {
  let t = null;
  const again = () => {
    if (!S.map) return;
    S.map.invalidateSize(false);
    if (S.radius) applyRadiusView(false);
    else if (S.geoCentered && S.myPos && !S.movedByUser) centerOnPoint(S.myPos.lat, S.myPos.lng, S.map.getZoom());
    drawMarkers(visibleStores());
  };
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(again, 160); });
  window.addEventListener('orientationchange', () => { clearTimeout(t); t = setTimeout(again, 260); });
}
function fitView(list) {
  if (!S.map) return;
  const pts = list.filter((s) => s.y != null && s.c !== 'a').map((s) => [s.y, s.x]).slice(0, 400);
  if (!pts.length) return;
  pts.push([S.center.lat, S.center.lng]);
  const band = mapVisibleBand();
  S.silentView = true;
  try {
    S.map.fitBounds(L.latLngBounds(pts), {
      paddingTopLeft: [30, Math.round(band.top + 12)],
      paddingBottomRight: [30, Math.round(band.H - band.bottom + 12)],
      maxZoom: 16, animate: false
    });
  } finally { S.silentView = false; }
}

/* ── 렌더 ── */
function render() {
  const list = visibleStores();
  renderChipCounts(list);
  renderSummary(list);
  renderList(list);
  drawMarkers(list);
  const rn = $('#regionName');
  if (rn) rn.textContent = S.regionLabel || '지역 선택';
  if (S.pendingFit) { S.pendingFit = false; fitView(list); }
}

/* ── 상세 ── */
const ICO = {
  pin: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>',
  clock: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 7.5V12l3 2"/></svg>',
  info: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.4M12 7.8v.2"/></svg>'
};

function findStore(id) {
  return allStores().find((x) => x.id === id) || null;
}

async function openDetail(id) {
  const s = findStore(id);
  if (!s) return;
  if (!S.menus) await ensureMenus();
  S.selectedId = id;
  renderDetail(s);
  $('#detailPage').classList.add('open');
  $('#detailPage').setAttribute('aria-hidden', 'false');
  render();
  if (S.map && s.y != null) S.map.setView([s.y, s.x], Math.max(S.map.getZoom(), 15));
}

function renderDetail(s) {
  const b = S.brands[s.b] || { name: s.b, color: '#999', ink: '#fff', initial: '?', menu: [] };
  const menu = effectiveMenu(s).filter((m) => m.hot != null || m.ice != null);
  const mp = mainPrice(s);
  $('#detailSide').textContent = mp ? '아메리카노 ' + won(mp.value) : '가격 미확인';
  const base = S.myPos || S.center;
  const dist = haversine(base, s);
  const distLabel = S.myPos ? '내 위치에서' : '이 지역 중심에서';

  const rows = menu.map((m) => {
    let cell;
    if (m.hot != null && m.ice != null && m.hot === m.ice) cell = won(m.ice);
    else if (m.hot != null && m.ice != null) cell = `${won(m.hot)}<span class="temp">HOT</span><br>${won(m.ice)}<span class="temp">ICE</span>`;
    else if (m.ice != null) cell = `${won(m.ice)}<span class="temp">ICE</span>`;
    else cell = `${won(m.hot)}<span class="temp">HOT</span>`;
    const mi = `assets/menu/${encodeURIComponent(s.b + '-' + m.key)}.webp?v=3`;
    return `<tr><td class="mimg"><img src="${mi}" width="44" height="44" alt="" loading="lazy" decoding="async"></td>
      <td class="mn">${esc(m.label)}</td><td class="pr${m.changed ? ' changed' : ''}">${cell}</td></tr>`;
  }).join('');

  const others = allStores().filter((x) => x.b === s.b && x.id !== s.id)
    .map((x) => Object.assign({}, x, { dist: haversine(base, x) }))
    .sort((a, c) => (a.dist == null ? Infinity : a.dist) - (c.dist == null ? Infinity : c.dist))
    .slice(0, 3);
  const sbRows = others.map((o) => {
    const p = mainPrice(o);
    return `<div class="sbrow"><div class="nm">${esc(o.n)}<div class="ds">${o.dist == null ? '거리 미확인' : esc(fmtDist(o.dist))}</div></div>
      <div class="pv">${p ? won(p.value) : '미확인'}</div></div>`;
  }).join('');

  const idq = encodeURIComponent(s.id);
  const galleryLogo = !s.p ? brandLogo(b, 192) : '';
  const gallery = [1, 2, 3].map((n) => {
    if (n === 1 && galleryLogo) {
      return `<figure class="gslide glogo"><img class="blogo" data-fb="photo640" data-b="${esc(s.b)}" src="${galleryLogo}" width="192" height="192" alt="${esc(b.name)} 로고" loading="eager" decoding="async"></figure>`;
    }
    const f = !s.p ? `assets/stores/brand-${s.b}-640.webp?v=3`
      : (n === 1 ? `assets/stores/${idq}-640.webp?v=3` : `assets/stores/${idq}-640-${n}.webp?v=3`);
    return `<figure class="gslide"><img src="${f}" width="640" height="420" alt="${esc(s.n)} 매장 사진" loading="${n === 1 ? 'eager' : 'lazy'}" decoding="async"></figure>`;
  }).join('');

  const coordNote = s.c === 'e' ? '' : (s.c === 'a' ? '<span class="badge warn">위치 근사(지역 중심)</span>' : '<span class="badge warn">위치 근사(도로 기준)</span>');

  $('#detailBody').innerHTML = `
    <div class="gallery"><div class="gtrack">${gallery}</div><div class="gdots"><i></i><i></i><i></i></div></div>
    <div class="dhero">
      ${(() => {
      const lg = brandLogo(b, 96);
      return lg
        ? `<div class="slogo slogo-logo"><img class="blogo" data-fb="initial" data-b="${esc(s.b)}" src="${lg}" ${logoWH(b, 30)} alt="" decoding="async"></div>`
        : `<div class="slogo" style="background:${b.color};color:${b.ink || '#fff'}">${esc(b.initial || '?')}</div>`;
    })()}
      <div><h1>${esc(s.n)}</h1><div class="bname">${esc(b.name)}${b.fullName ? ' · ' + esc(b.fullName) : ''}</div></div>
    </div>
    <div class="metarows">
      <div class="metarow">${ICO.pin}<span>${esc(s.a || '주소 정보 없음')}</span></div>
      <div class="metarow">${ICO.pin}<span>${distLabel} ${dist == null ? '거리 미확인' : esc(fmtDist(dist))}</span></div>
      ${s.h ? `<div class="metarow">${ICO.clock}<span>${esc(s.h)}</span></div>` : ''}
      ${s.t ? `<div class="metarow">${ICO.info}<span>${esc(s.t)}</span></div>` : ''}
      <div class="metarow">${ICO.info}<span>전국 ${b.nationalStores ? b.nationalStores.toLocaleString('ko-KR') + '곳' : '매장 수 미확인'}</span></div>
    </div>
    ${coordNote ? `<div class="badgebar">${coordNote}</div>` : ''}
    <div class="panel">
      <h2>매장 가격<span class="hint">${esc(b.name)}</span></h2>
      ${menu.length ? `<table class="pricetable"><tbody>${rows}</tbody></table>` : `<p class="notice">이 매장의 가격이 아직 입력되지 않았습니다.</p>`}
    </div>
    ${others.length ? `<div class="panel"><h2>같은 브랜드 다른 매장<span class="hint">매장마다 가격이 다릅니다</span></h2><div class="samebrand">${sbRows}</div></div>` : ''}
    <div class="actions">
      ${isAdminUser() ? '<button class="btn primary" id="detailEdit">가격 수정 (관리자)</button>' : ''}
      <button class="btn ghost" id="detailGoRegion">이 지역 지도 열기</button>
    </div>`;
  if ($('#detailEdit')) $('#detailEdit').onclick = () => { S.adminStoreId = s.id; openAdmin(); };
  $('#detailGoRegion').onclick = () => {
    $('#detailPage').classList.remove('open');
    $('#detailPage').setAttribute('aria-hidden', 'true');
    if (S.map && s.y != null) S.map.setView([s.y, s.x], 14);
  };
  bindGallery();
}

function bindGallery() {
  const track = $('.gtrack'), dots = $$('.gdots i');
  if (!track) return;
  const up = () => {
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    dots.forEach((d, n) => d.classList.toggle('on', n === i));
  };
  track.addEventListener('scroll', up, { passive: true });
  up();
}

/* ── 지역 선택 ── */
async function openRegions() {
  if (!S.areas) { await ensureAreas(); }
  renderRegions('');
  $('#regionPage').classList.add('open');
  $('#regionPage').setAttribute('aria-hidden', 'false');
  const inp = $('#regionSearch');
  if (inp) setTimeout(() => inp.focus(), 60);
}
function isFav(k) { return (S.favs || []).indexOf(k) >= 0; }
function toggleFav(k) {
  S.favs = isFav(k) ? S.favs.filter((x) => x !== k) : [k].concat(S.favs || []);
  store.set(CFG.keyFavs, S.favs);
}

function renderRegions(q) {
  const body = $('#regionBody');
  const ql = (q || '').trim();
  const key = S.regionKey;
  const rowHtml = (r) => `<div class="rrow">
      <button class="rbtn${r.key === key ? ' on' : ''}" data-rk="${esc(r.key)}">
        <span class="rn">${esc(r.name)}<i class="sub">${esc((r.subs || []).slice(0, 2).join(' · '))}</i></span>
        <span class="n">${r.count ? r.count.toLocaleString('ko-KR') + '곳' : '준비 중'}</span>
      </button>
      <button class="star${isFav(r.key) ? ' on' : ''}" data-fav="${esc(r.key)}" aria-label="즐겨찾기">★</button>
    </div>`;

  let html = `<input id="regionSearch" class="searchinput" style="width:100%;margin:6px 0 10px" placeholder="지역 검색 (예: 부천, 해운대, 분당)" value="${esc(ql)}">`;

  if (!ql) {
    const recent = (S.recents || []).map((k) => S.regionById[k]).filter(Boolean);
    const favs = (S.favs || []).map((k) => S.regionById[k]).filter(Boolean);
    if (favs.length) {
      html += `<div class="rgroup">즐겨찾는 지역</div><div class="rklist">${favs.map((r) =>
        `<button class="rkchip" data-rk="${esc(r.key)}">★ ${esc(r.sido)} ${esc(r.name)}<span>${r.count}곳</span></button>`).join('')}</div>`;
    }
    if (recent.length) {
      html += `<div class="rgroup">최근 본 지역</div><div class="rklist">${recent.map((r) =>
        `<button class="rkchip" data-rk="${esc(r.key)}">${esc(r.sido)} ${esc(r.name)}<span>${r.count}곳</span></button>`).join('')}</div>`;
    }
  }

  html += '<div class="rlist">';
  const bySido = {};
  S.regions.forEach((r) => { (bySido[r.sido] = bySido[r.sido] || []).push(r); });
  const score = (r, sido) => {
    if (!ql) return 0;
    if (r.name === ql) return 5;
    if (r.name.indexOf(ql) === 0) return 4;
    if (r.name.indexOf(ql) >= 0) return 3;
    if ((r.subs || []).some((d) => d.indexOf(ql) === 0)) return 2;
    if ((r.subs || []).some((d) => d.indexOf(ql) >= 0)) return 1;
    if (sido.indexOf(ql) >= 0) return 0.5;
    return 0;
  };
  let found = 0;
  Object.keys(bySido).forEach((sido) => {
    let list = bySido[sido]
      .map((r) => ({ r, sc: score(r, sido) }))
      .filter((x) => !ql || x.sc > 0)
      .sort((a, b) => (b.sc - a.sc) || (b.r.count - a.r.count));
    if (!list.length) return;
    found += list.length;
    html += `<div class="rgroup">${esc(sido)}</div>`;
    list.forEach((x) => { html += rowHtml(x.r); });
  });
  html += '</div>';
  if (ql && !found) {
    html = html.replace('<div class="rlist"></div>', '') + `<div class="emptybox">‘${esc(ql)}’ 지역이 없습니다.<br>매장명으로 찾으려면 아래 검색창에 브랜드나 매장명을 넣어 보세요.</div>`;
  }
  body.innerHTML = html;
  bindRegionBody();
  $('#regionSearch').oninput = (e) => {
    const v = e.target.value;
    const sel = e.target.selectionStart;
    renderRegions(v);
    const el = $('#regionSearch');
    if (el) { el.focus(); el.setSelectionRange(sel, sel); }
  };
}

function bindRegionBody() {
  $$('#regionBody [data-rk]').forEach((btn) => {
    btn.onclick = () => {
      const rk = btn.dataset.rk;
      const r = S.regionById[rk];
      $('#regionPage').classList.remove('open');
      $('#regionPage').setAttribute('aria-hidden', 'true');
      if (r && r.lat != null) {
        S.center = { lat: r.lat, lng: r.lng };
        S.centerLabel = r.sido + ' ' + r.name;
        S.regionLabel = S.centerLabel;
        S.myPos = null;
        drawMe();
        S.pendingFit = true;
      }
      loadRegion(rk);
    };
  });
  $$('#regionBody [data-fav]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      toggleFav(btn.dataset.fav);
      renderRegions($('#regionSearch') ? $('#regionSearch').value : '');
    };
  });
}

/* ── 관리자 ── */
function cafeUser() { return (window.CafeAuth && window.CafeAuth.user) || null; }
function isAdminUser() { const u = cafeUser(); return !!u && u.role === 'admin'; }

function openAdmin() {
  $('#adminPage').classList.add('open');
  $('#adminPage').setAttribute('aria-hidden', 'false');
  S.adminStoreId = null;
  renderAdmin();
}

function accountCardHtml(u) {
  const nick = u.nickname ? `<em style="font-style:normal;font-size:11.5px;color:#9B9285;font-weight:700">${esc(u.nickname)}</em>` : '';
  const em = u.emailMask ? `이메일 ${esc(u.emailMask)}` : '이메일 없음 — 비밀번호 재설정 안내를 받을 수 없습니다';
  let h = `<div class="stf-card"><h3>내 계정</h3>
    <div class="acct-line"><b>${esc(u.name || u.id)}</b>${nick}<span>${esc(u.id)}</span>
      <span class="stf-tag">${u.role === 'admin' ? '관리자' : '직원'}</span>
      <button class="acct-out" id="acctLogout">로그아웃</button></div>
    <div class="sub" style="margin:6px 0 0">${em}<br>${u.marketing ? '마케팅 정보 수신에 동의함' : '마케팅 정보 수신에 동의하지 않음'}</div>
    <div class="sub" style="margin:4px 0 0">${u.role === 'admin' ? '가입 신청은 모두 이 계정으로 모입니다. 승인·거절도 여기서 합니다.' : '가입 승인은 관리자(동환 님)만 합니다.'}</div>`;
  if (u.profileNeeded) {
    h += `<div style="margin-top:10px;padding-top:9px;border-top:1px dashed #F0E5DF">
      <h3 style="font-size:12.5px;margin:0 0 3px">정보 보완</h3>
      <div class="sub" style="margin:0 0 6px">가입할 때 받지 않았던 항목입니다. 이메일을 넣어 두면 비밀번호를 잊었을 때 관리자가 찾아 줄 수 있습니다.</div>
      <div style="display:flex;gap:6px"><input id="acctNick" maxlength="12" placeholder="닉네임" value="${esc(u.nickname || '')}"
        style="flex:1;height:34px;border:1.5px solid #EDE3DE;border-radius:10px;padding:0 9px;font-size:13px">
      <input id="acctEmail" type="email" inputmode="email" placeholder="name@example.com${u.emailMask ? ' (현재 ' + esc(u.emailMask) + ')' : ''}"
        style="flex:1.4;height:34px;border:1.5px solid #EDE3DE;border-radius:10px;padding:0 9px;font-size:13px"></div>
      <div class="stf-btns" style="margin-top:6px"><button class="stf-b small" id="acctSave">저장</button></div>
      <div class="sub" id="acctMsg" style="margin-top:4px;color:#B03A50"></div></div>`;
  }
  h += `</div>`;
  return h;
}

function bindAccount() {
  const b = $('#acctLogout');
  if (b) b.onclick = () => {
    if (!confirm('로그아웃할까요? 다음에는 아이디와 비밀번호로 다시 들어옵니다.')) return;
    if (window.CafeAuth) window.CafeAuth.logout();
  };
  const s = $('#acctSave');
  if (s) s.onclick = () => {
    const nick = ($('#acctNick') || {}).value || '';
    const email = ($('#acctEmail') || {}).value || '';
    const m = $('#acctMsg');
    const payload = { consent: { required: true, marketing: !!(cafeUser() || {}).marketing } };
    if (nick.trim()) payload.nickname = nick.trim();
    if (email.trim()) payload.email = email.trim();
    if (!payload.nickname && !payload.email) { if (m) m.textContent = '닉네임이나 이메일 중 하나는 적어 주세요.'; return; }
    s.disabled = true;
    window.CafeAuth.profileUpdate(payload).then((r) => {
        s.disabled = false;
        if (!r || !r.ok) { if (m) m.textContent = (r && r.error) || '저장하지 못했습니다.'; return; }
        toast('저장했습니다.');
        renderAdmin();
      }).catch(() => { s.disabled = false; if (m) m.textContent = '서버에 연결하지 못했습니다.'; });
  };
}

function staffCardHtml() {
  if (!S.adm) return `<div class="stf-card"><h3>직원 관리</h3><div class="stf-empty">불러오는 중…</div></div>`;
  const d = S.adm, pend = d.pending || [], us = d.users || [];
  let h = `<div class="stf-card"><h3>가입 승인 대기 ${pend.length}명</h3>`;
  if (!pend.length) h += `<div class="stf-empty">대기 중인 신청이 없습니다.</div>`;
  pend.forEach((u) => {
    h += `<div class="stf-row"><div class="who"><b>${esc(u.name)}</b><em>${esc(u.id)}</em>
      <div class="meta">${esc(u.mask || '휴대폰 미기재')} · ${esc(String(u.gb || '').slice(0, 10))}</div>
      <div class="meta">${esc(u.emailMask || '이메일 미기재')}${u.ageBand ? ' · ' + esc(u.ageBand) : ''}${u.marketing ? ' · 마케팅 동의' : ''}</div></div>
      <div class="stf-btns">
        <button class="stf-b" data-adm="approve" data-id="${esc(u.id)}">승인</button>
        <button class="stf-b danger" data-adm="reject" data-id="${esc(u.id)}">거절</button>
      </div></div>`;
  });
  h += `</div>`;

  h += `<div class="stf-card"><h3>직원 ${us.length}명</h3>`;
  if (!us.length) h += `<div class="stf-empty">아직 승인된 직원이 없습니다.</div>`;
  us.forEach((u) => {
    h += `<div class="stf-row"><div class="who"><b>${esc(u.name)}</b><em>${esc(u.id)}</em>`
      + (u.status !== 'active' ? `<span class="stf-tag off">${u.status === 'blocked' ? '사용 중지' : '승인 대기'}</span>` : '')
      + `<div class="meta">${esc(u.mask || '')} · 최근 로그인 ${esc(String(u.last || '').slice(0, 16) || '없음')}</div>
      <div class="meta">${esc(u.emailMask || '이메일 미기재')}${u.ageBand ? ' · ' + esc(u.ageBand) : ''}${u.marketing ? ' · 마케팅 동의' : ''}</div></div>
      <button class="stf-b small" data-adm="reset" data-id="${esc(u.id)}">비밀번호 초기화</button></div>
      <div class="stf-btns" style="padding:0 0 4px 0">
        <button class="stf-b small" data-adm="status" data-id="${esc(u.id)}" data-v="${u.status === 'active' ? 'blocked' : 'active'}">${u.status === 'active' ? '사용 중지' : '사용 재개'}</button>
        <button class="stf-b small danger" data-adm="del" data-id="${esc(u.id)}">삭제</button>
      </div>`;
  });
  h += `</div>`;

  if (S.tempPass) {
    const tp = S.tempPass;
    h += `<div class="stf-temp"><div class="tx"><b>${esc(tp.name)}(${esc(tp.id)})</b> 임시 비밀번호입니다.<br>
      이 화면을 닫으면 다시 볼 수 없습니다. 본인에게 직접 전해 주세요.</div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:8px">
        <code style="flex:1">${esc(tp.pw)}</code>
        <button class="stf-b" data-adm="copy" data-pw="${esc(tp.pw)}">복사</button></div>
      <div class="sub" style="margin-top:6px">그 직원이 이 번호로 로그인하면 바로 본인 비밀번호로 바꾸는 화면이 뜹니다.</div></div>`;
  }
  h += `<div style="margin-top:10px;padding-top:9px;border-top:1px dashed #F0E5DF">
    <div class="sub" style="margin:0 0 5px">비밀번호를 잊은 사람이 이메일을 말하면 여기서 계정을 찾아 [비밀번호 초기화]를 해 줍니다.</div>
    <div style="display:flex;gap:6px"><input id="admEmail" type="email" inputmode="email" placeholder="name@example.com"
      style="flex:1;height:34px;border:1.5px solid #EDE3DE;border-radius:10px;padding:0 9px;font-size:13px">
      <button class="stf-b" id="admFind">찾기</button></div>
    <div class="sub" id="admFindMsg" style="margin-top:5px"></div></div>`;
  h += `<div class="stf-btns" style="margin-top:12px"><button class="stf-b" data-adm="reload">새로고침</button></div>`;
  return h;
}

function loadAdminUsers(force) {
  if (!isAdminUser()) return;
  if (S.adm && !force) return;
  if (S.admLoading) return;
  S.admLoading = true;
  window.CafeAuth.rpc('adminUsers').then((r) => {
    S.admLoading = false;
    if (r && r.ok) { S.adm = r; if ($('#adminPage').classList.contains('open')) renderAdmin(); }
  }).catch(() => { S.admLoading = false; });
}

function bindStaffCard() {
  $$('#adminBody [data-adm]').forEach((b) => {
    b.onclick = () => adminAct(b.dataset.adm, b.dataset.id, b.dataset, b);
  });
  const f = $('#admFind');
  if (f) f.onclick = () => {
    const em = ($('#admEmail') || {}).value || '';
    const m = $('#admFindMsg');
    if (!em.trim()) { if (m) m.textContent = '이메일을 적어 주세요.'; return; }
    f.disabled = true;
    window.CafeAuth.rpc('adminFindByEmail', em.trim()).then((r) => {
      f.disabled = false;
      if (!r || !r.ok) { if (m) m.textContent = (r && r.error) || '찾지 못했습니다.'; return; }
      if (m) m.innerHTML = `계정 <b>${esc(r.id)}</b>(${esc(r.name)}${r.nickname ? ' · ' + esc(r.nickname) : ''}) — ${r.status === 'pending' ? '가입 승인 대기' : r.status === 'active' ? '사용 중' : '사용 중지'} · ${esc(r.mask || '휴대폰 미기재')}`;
    }).catch(() => { f.disabled = false; if (m) m.textContent = '서버에 연결하지 못했습니다.'; });
  };
}

function adminAct(name, id, data) {
  const R = window.CafeAuth;
  if (name === 'reload') { S.adm = null; loadAdminUsers(true); return; }
  if (name === 'copy') {
    try { navigator.clipboard.writeText(data.pw); toast('복사했습니다.'); } catch (e) { toast('복사하지 못했습니다.'); }
    return;
  }
  if (name === 'approve') {
    if (!confirm('이 직원의 가입을 승인할까요?\n승인하면 커피값 데이터를 볼 수 있습니다.')) return;
    R.rpc('adminApprove', id).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '승인하지 못했습니다.'); return; }
      toast('승인했습니다.'); S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '승인하지 못했습니다.'));
    return;
  }
  if (name === 'reject') {
    if (!confirm('이 가입 신청을 거절하고 지울까요?')) return;
    R.rpc('adminReject', id).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '거절하지 못했습니다.'); return; }
      toast('거절했습니다.'); S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '거절하지 못했습니다.'));
    return;
  }
  if (name === 'reset') {
    if (!confirm('이 직원의 비밀번호를 새 임시 비밀번호로 바꿀까요?\n(원래 비밀번호는 관리자도 볼 수 없습니다.)')) return;
    R.rpc('adminResetPass', id).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '초기화하지 못했습니다.'); return; }
      S.tempPass = { id: r.id, name: r.name, pw: r.tempPass };
      S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '초기화하지 못했습니다.'));
    return;
  }
  if (name === 'status') {
    if (!confirm(data.v === 'blocked' ? '이 직원의 사용을 중지할까요? 지금 쓰는 로그인도 끊깁니다.' : '이 직원의 사용을 다시 열까요?')) return;
    R.rpc('adminSetStatus', id, data.v).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '바꾸지 못했습니다.'); return; }
      toast(data.v === 'blocked' ? '사용을 중지했습니다.' : '사용을 다시 열었습니다.'); S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '바꾸지 못했습니다.'));
    return;
  }
  if (name === 'del') {
    if (!confirm('이 직원 계정을 완전히 지울까요? 되돌릴 수 없습니다.')) return;
    R.rpc('adminDelete', id).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '지우지 못했습니다.'); return; }
      toast('지웠습니다.'); S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '지우지 못했습니다.'));
  }
}

function renderAdmin() {
  const body = $('#adminBody'), side = $('#adminSide'), title = $('#adminTitle');
  const u = cafeUser();
  if (!u) {
    title.textContent = '내 계정'; side.textContent = '';
    body.innerHTML = `<div class="admlock"><h2>로그인이 필요합니다</h2><p>화면을 새로 열어 주세요.</p></div>`;
    return;
  }
  if (!isAdminUser()) {
    title.textContent = '내 계정'; side.textContent = '';
    body.innerHTML = accountCardHtml(u)
      + `<div class="warnbox" style="margin-top:12px">매장 가격 수정과 직원 승인은 관리자(동환 님)만 할 수 있습니다.</div>`;
    bindAccount();
    return;
  }
  if (S.adminStoreId) { renderEditor(S.adminStoreId); return; }
  title.textContent = '관리자 모드'; side.textContent = '동환 님';
  const list = visibleStores().slice(0, 30);
  body.innerHTML = `<div class="adminsec"><h3>직원 관리</h3></div>` + staffCardHtml()
    + accountCardHtml(u)
    + `<div class="adminsec"><h3 style="margin-top:16px">매장 가격 수정</h3>
      <div class="warnbox">고친 값은 이 기기에만 저장됩니다(목업).</div>
      ${list.map((s) => `<button class="storepick" data-id="${esc(s.id)}">
      ${brandLogo(S.brands[s.b], 96)
      ? `<span class="sl sl-logo"><img class="blogo" data-fb="initial" data-b="${esc(s.b)}" src="${brandLogo(S.brands[s.b], 96)}" ${logoWH(S.brands[s.b], 16)} alt="" loading="lazy" decoding="async"></span>`
      : `<span class="sl" style="background:${(S.brands[s.b] || {}).color || '#999'};color:#fff">${esc(((S.brands[s.b] || {}).initial || '?').slice(0, 1))}</span>`}
      <span class="nm"><b>${esc(s.n)}</b><span>${esc((S.brands[s.b] || {}).name || '')}</span></span><span class="ch">수정›</span></button>`).join('')}</div>`;
  bindStaffCard();
  bindAccount();
  $$('.storepick').forEach((b) => { b.onclick = () => openEditor(b.dataset.id); });
  loadAdminUsers(false);
}

function openEditor(id) {
  S.adminStoreId = id;
  $('#adminPage').classList.add('open');
  $('#adminPage').setAttribute('aria-hidden', 'false');
  if (!isAdminUser()) { renderAdmin(); return; }
  renderEditor(id);
}
function renderEditor(id) {
  const s = findStore(id);
  if (!s) return;
  const b = S.brands[s.b] || {};
  $('#adminTitle').textContent = '가격 수정';
  $('#adminSide').textContent = s.n;
  const menu = effectiveMenu(s);
  $('#adminBody').innerHTML = `<div class="adminsec"><h3>${esc(s.n)}</h3>
    ${menu.map((m) => `<div class="editrow"><div class="lbl">${esc(m.label)}</div>
      <div class="pin"><span>HOT</span><input class="edin" data-k="${m.key}" data-t="hot" type="number" inputmode="numeric" value="${m.hot != null ? m.hot : ''}" placeholder="-"></div>
      <div class="pin"><span>ICE</span><input class="edin" data-k="${m.key}" data-t="ice" type="number" inputmode="numeric" value="${m.ice != null ? m.ice : ''}" placeholder="-"></div>
    </div>`).join('')}
    <button class="btn primary" id="savePrice" style="margin-top:12px">저장</button></div>`;
  $('#savePrice').onclick = () => {
    const ov = S.overrides[s.id] || {};
    $$('.edin').forEach((inp) => {
      const k = inp.dataset.k, t = inp.dataset.t, v = inp.value.trim();
      ov[k] = ov[k] || {};
      if (v === '') delete ov[k][t]; else ov[k][t] = Number(v);
    });
    S.overrides[s.id] = ov;
    store.set(CFG.keyOverrides, S.overrides);
    toast('저장했습니다.');
    render();
    $('#adminPage').classList.remove('open');
  };
}

/* ── UI ── */
function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('on');
  setTimeout(() => t.classList.remove('on'), 1900);
}

function buildChips() {
  const wrap = $('#brandChips');
  wrap.innerHTML = S.brandList.map((b) => {
    const soon = (b.collected || 0) === 0;
    const lg = brandLogo(b, 96);
    const mark = lg
      ? `<span class="blw"><img class="bl blogo" data-fb="dot" data-b="${esc(b.key)}" src="${lg}" ${logoWH(b, 16)} alt="" loading="lazy" decoding="async"></span>`
      : `<i class="b" style="background:${b.color}"></i>`;
    return `<button class="chip${soon ? ' soon' : ''}" data-brand="${b.key}" title="${esc(b.name)}${soon ? ' · 매장 목록 준비 중' : (b.nationalStores ? ' · 전국 ' + b.nationalStores.toLocaleString('ko-KR') + '곳' : '')}">${mark}${esc(b.name)}${soon ? '<span class="soonbadge">준비중</span>' : '<span class="n"></span>'}</button>`;
  }).join('');
  wrap.insertAdjacentHTML('afterbegin', '<button class="chip on" data-brand="all">전체<span class="n"></span></button>');
  wrap.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    S.brand = chip.dataset.brand;
    $$('#brandChips .chip').forEach((c) => c.classList.toggle('on', c === chip));
    render();
  });
}

function bindUI() {
  $('#radiusSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.radius = Number(b.dataset.r);
    $$('#radiusSeg button').forEach((x) => x.classList.toggle('on', x === b));
    render();
    applyRadiusView(true);            // 지도도 그 반경으로 확대·이동
    const list = $('#storeList'); if (list) list.scrollTop = 0;
  });
  $('#sortSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.sort = b.dataset.s;
    $$('#sortSeg button').forEach((x) => x.classList.toggle('on', x === b));
    render();
  });
  $('#storeList').addEventListener('click', (e) => {
    const card = e.target.closest('.scard');
    if (card) openDetail(card.dataset.id);
  });
  $('#regionBtn').onclick = openRegions;
  let t = null;
  $('#searchInput').addEventListener('input', (e) => {
    clearTimeout(t);
    const v = e.target.value;
    t = setTimeout(() => {
      S.q = v;
      render();
      renderGlobalResults(v.trim());
    }, 140);
  });
  $$('[data-close]').forEach((b) => {
    b.onclick = () => {
      const p = b.dataset.close;
      $(`#${p}`).classList.remove('open');
      $(`#${p}`).setAttribute('aria-hidden', 'true');
      if (p === 'adminPage') S.adminStoreId = null;
    };
  });
  $('#adminBtn').onclick = openAdmin;
  $('#recenterBtn').onclick = () => {
    if (S.myPos) {                     // 내 위치로 + 지금 고른 반경 유지(전체면 배율 16)
      S.geoCentered = true; S.movedByUser = false;
      if (S.radius) applyRadiusView(true); else centerOnPoint(S.myPos.lat, S.myPos.lng, ME_ZOOM);
      updateLocPill();
      refreshFix();
    }
    else locate(true);
  };
  $('#retryGeo').onclick = () => locate(true);
}

/* ── 위치 ── */
async function locate(asked) {
  if (!navigator.geolocation) { geoFallback(); return; }
  $('#locPill').classList.add('warn');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      await ensureGeoIndex();      // 동 단위 좌표(geo.json 57KB)는 위치를 받은 뒤에만 받는다
      const lat = pos.coords.latitude, lng = pos.coords.longitude;
      S.center = { lat, lng };
      S.myPos = { lat, lng };
      S.myAcc = pos.coords.accuracy;
      drawMe();
      const r = nearestRegionByDong(lat, lng) || nearestRegion(lat, lng);
      if (r) {
        S.centerLabel = r.sido + ' ' + r.name;
        S.regionLabel = S.centerLabel;
        loadRegion(r.key);
      }
      // 위치를 새로 받았으면 지도를 그 자리로: 첫 확정이거나 다시 눌렀을 때(asked)는 항상.
      if (asked || !S.geoCentered) {
        if (asked || !S.movedByUser) centerOnPoint(lat, lng, ME_ZOOM);
        S.geoCentered = true;
        if (S.radius) applyRadiusView(false);
      }
      $('#locPill').classList.remove('warn');
      updateLocPill();
      $('#geobanner').hidden = true;
    },
    () => { $('#geobanner').hidden = false; geoFallback(); },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
  );
}
/* 재센터 때만 고정밀 위치를 조용히 한 번 더 받아 정확도 원을 갱신한다(실패해도 배너 없음). */
function refreshFix() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((pos) => {
    const lat = pos.coords.latitude, lng = pos.coords.longitude;
    S.myPos = { lat, lng }; S.center = { lat, lng };
    S.myAcc = pos.coords.accuracy;
    drawMe(); updateLocPill();
    if (S.geoCentered) {
      if (S.radius) applyRadiusView(false); else centerOnPoint(lat, lng, ME_ZOOM);
    }
  }, () => {}, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
}
function geoFallback() {
  const saved = (() => { try { return localStorage.getItem(CFG.keyRegion); } catch (e) { return null; } })();
  const r = (saved && S.regionById[saved]) || S.regionById['경기-부천시'] || S.regions[0];
  if (r) {
    S.center = { lat: r.lat, lng: r.lng };
    S.regionLabel = r.sido + ' ' + r.name;
    loadRegion(r.key);
  }
  $('#locPill').classList.add('warn');
  updateLocPill();
  $('#geoMsg').textContent = '현재 위치를 확인하지 못했습니다. 지역을 골라 보세요.';
}

/* ── 데이터를 열지 못했을 때: 원인을 화면에 남기고 다시 시도 버튼을 준다 ── */
function showLoadError(e) {
  let why = '서버에 연결하지 못했습니다.';
  const cse = (window.CafeSecure && window.CafeSecure.lastError) ? window.CafeSecure.lastError() : '';
  const m = String((e && e.message) || e || '');
  if (m === 'HTTP 500' || cse) why = '데이터를 푸는 중 오류가 생겼습니다.';
  if (/^fetch:/.test(cse) || /Failed to fetch|NetworkError|Load failed|네트워크/i.test(m)) why = '네트워크 연결을 확인해 주세요.';
  if (m === 'HTTP 404') why = '데이터 파일을 찾지 못했습니다.';
  window.__cafeLoadError = { message: m, secure: cse };
  const box = $('#storeList');
  if (!box) return;
  box.innerHTML = '<li class="emptybox" style="line-height:1.7">데이터를 읽지 못했습니다.<br>'
    + '<span style="font-size:12px;color:#9A8A82">' + esc(why) + '</span><br>'
    + '<button id="retryLoad" type="button" style="margin-top:10px;padding:8px 18px;border:1px solid #E4D8D1;background:#fff;border-radius:999px;font-size:13px;color:#2B211D">다시 시도</button>'
    + '</li>';
  const rb = $('#retryLoad');
  if (rb) rb.onclick = function () { rb.disabled = true; rb.textContent = '다시 여는 중…'; location.reload(); };
  try { if (window.console && console.warn) console.warn('[커피값] 데이터를 읽지 못했습니다', m, cse); } catch (er) {}
}

/* ── 부트 ── */
async function boot() {
  S.pin = store.get(CFG.keyPin, CFG.defaultPin) || CFG.defaultPin;
  S.overrides = store.get(CFG.keyOverrides, {}) || {};
  S.history = store.get(CFG.keyHistory, []) || [];
  S.recents = store.get(CFG.keyRecents, []) || [];
  S.favs = store.get(CFG.keyFavs, []) || [];

  const t0 = performance.now();
  let idx;
  try {
    const r = await fetch(CFG.indexUrl, { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    idx = await r.json();
  } catch (e) {
    showLoadError(e);
    return;
  }
  S.timings.indexMs = Math.round(performance.now() - t0);
  S.timings.indexBytes = Math.round(new Blob([JSON.stringify(idx)]).size);

  S.brands = {}; idx.brands.forEach((b) => { S.brands[b.key] = b; });
  S.brandList = idx.brands; S.menuKeys = idx.menuKeys; S.regions = idx.regions;
  S.regionById = {}; idx.regions.forEach((r) => { S.regionById[r.key] = r; });
  S.center = { lat: 37.4664, lng: 126.8224 };
  S.regionLabel = '경기 부천시';
  S.stats = idx.stats;

  buildChips(); bindUI();
  render();               // 목록을 먼저 그려 첫 화면을 띄운다
  initMap();              // 지도(Leaflet)는 목록 뒤에 초기화 — 첫 렌더를 막지 않는다
  drawMarkers(visibleStores());
  locate(false);
  // 전국 검색 인덱스는 첫 화면이 끝난 뒤 유휴 시간에 미리 받아 둔다(검색 첫 입력을 빠르게)
  const warm = () => setTimeout(() => ensureSearchIndex(), 4000);
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 8000 }); else warm();
  window.__cafeTimings = S.timings;
  window.__cafeReady = true;
}

function startBoot() {
  if (window.CafeAuth && window.CafeAuth.readyPromise) {
    window.CafeAuth.readyPromise.then(boot);
  } else {
    boot();
  }
}
startBoot();
