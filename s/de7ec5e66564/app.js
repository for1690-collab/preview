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

const ME_ZOOM = 15;      // 내 위치를 주인공으로 두는 첫 화면 배율(동네 블록 + 주변 300~500m). MapLibre 배율은 512px 타일 기준이라 Leaflet 16 과 같은 크기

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
      unknown: merged.hot == null && merged.ice == null,   // 값이 없으면 화면에 '미확인'
      temp: m.temp || null,                                  // 'hot'/'ice' = 그 온도만 판매
      priceNote: m.priceNote || '', priceSrc: m.priceSrc || '', priceAt: m.priceAt || '',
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
  if (S.radius && !toks.length) list = list.filter((s) => s.dist != null && s.dist <= S.radius + 30);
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
    ul.innerHTML = `<li class="emptybox">${S.q ? `검색어 “${esc(S.q.trim())}”에 맞는 ${bb ? esc(bb.name) + ' ' : ''}매장이 ${esc(S.regionLabel || '이 지역')}에 없습니다.` : `${esc(S.regionLabel || '이 지역')}에 ${bb ? esc(bb.name) + ' ' : ''}매장이 없습니다.`}${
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

/* ── 지도 (MapLibre GL · 실사 위성 하이브리드 + 3D 내비) ─────────────────────
   v1.0.0: 위성 사진 위에 반투명 도로·도로명·동 이름·지하철역만 얹은 하이브리드와,
   쿨그레이 바탕·3D 입체 건물·골드 도로의 테슬라 내비 스타일을 버튼 한 번으로 오간다.
   · 타일은 전부 무료·열쇠 없음(Esri World Imagery · OpenFreeMap 벡터).
   · 엔진(약 800KB)은 첫 화면을 그린 뒤에 받는다 — 로컬 vendor 우선, 실패하면 CDN 한 번.
   · 먼저 빈 배경 스타일로 지도를 띄워 마커·목록·가격이 곧바로 뜨게 하고,
     실제 스타일은 그 뒤에 세운다. 타일이 안 와도(오프라인·느린 회선) 마커는 그대로 남는다.
*/
const MAPK = {
  js: 'vendor/maplibre/maplibre-gl.js',
  css: 'vendor/maplibre/maplibre-gl.css',
  cdnJs: 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js',
  cdnCss: 'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css',
  light: 'https://tiles.openfreemap.org/styles/bright',    // 비상 폴백(스타일을 못 세울 때)
  dark: 'https://tiles.openfreemap.org/styles/fiord',
  loading: null, ready: false, styleOk: false, busy: false, styleFailed: false,
  styleTimer: null, retried: false, fallback: false
};
/* mode: 'sat' = 실사 위성 하이브리드(기본) · 'nav' = 3D 테슬라 내비 */
const MAPS = { dark: false, threeD: false, mode: 'sat' };
const MAP_MODE_KEY = 'cafegap.mapmode.v1';
const MAP_BLUE = '#2563EB';                    // A안(클린 라이트) 파란 포인트
const MAP_BLANK = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#F2F4F3' } }] };

/* ── 공개·무료 타일 ── */
const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const OFM_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const OFM_VECTOR = { type: 'vector', url: 'https://tiles.openfreemap.org/planet' };
const NAME_KO = ['coalesce', ['get', 'name:ko'], ['get', 'name'], ['get', 'name:nonlatin'], ['get', 'name:latin']];
const FONT = ['Noto Sans Regular'];

/* 도로 선폭 — 배율에 따라 부드럽게 굵어진다 (짝수 인자 = 배율, 선폭) */
function roadW() {
  return ['interpolate', ['exponential', 1.2], ['zoom']].concat(Array.prototype.slice.call(arguments));
}
function roadLayer(id, classes, color, width, extra) {
  return Object.assign({
    id: id, type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
    filter: ['all',
      ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
      ['match', ['get', 'class'], classes, true, false],
      ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width }
  }, extra || {});
}

/* ── 1) 실사 위성 하이브리드 ────────────────────────────────────────────────
   위성 사진은 그대로 두고, 그 위에 반투명 흰 도로선·도로명·동 이름·지하철역만 얹는다.
   상가 아이콘·작은 시설 이름은 넣지 않아 브랜드 핀이 한눈에 돋보인다. */
function satStyle() {
  const dark = MAPS.dark;
  const casing = dark ? 'rgba(6,10,14,.66)' : 'rgba(16,22,28,.48)';
  const roadMinor = dark ? 'rgba(255,255,255,.54)' : 'rgba(255,255,255,.66)';
  const roadMain = dark ? 'rgba(255,255,255,.78)' : 'rgba(255,255,255,.86)';
  const gold = dark ? 'rgba(255,204,106,.86)' : 'rgba(255,214,128,.94)';
  const halo = dark ? 'rgba(5,9,13,.92)' : 'rgba(10,15,20,.86)';
  const txt = dark ? 'rgba(246,249,252,.92)' : '#FFFFFF';
  const sub = dark ? 'rgba(226,236,246,.84)' : 'rgba(240,247,255,.92)';
  return {
    version: 8,
    glyphs: OFM_GLYPHS,
    sources: {
      sat: {
        type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 19,
        attribution: 'Esri, Maxar, Earthstar Geographics'
      },
      openmaptiles: OFM_VECTOR
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': dark ? '#0A0E12' : '#0F151B' } },
      { id: 'sat', type: 'raster', source: 'sat', paint: {
        'raster-opacity': 1, 'raster-fade-duration': 160,
        'raster-brightness-min': dark ? 0.02 : 0.06,
        'raster-brightness-max': dark ? 0.42 : 1,
        'raster-saturation': dark ? -0.35 : 0.06,
        'raster-contrast': dark ? 0.18 : 0.05
      } },

      /* 도로 — 어두운 테두리 위에 반투명 흰 선(사진이 비쳐 보인다) */
      roadLayer('sat-case-major', ['motorway', 'trunk'], casing, roadW(8, 1.5, 12, 3.8, 16, 7.2, 18, 12.6), { minzoom: 8 }),
      roadLayer('sat-case-pri', ['primary', 'secondary'], casing, roadW(10, 1.1, 12, 2.8, 16, 5.3, 18, 10.2), { minzoom: 10 }),
      roadLayer('sat-case-minor', ['tertiary', 'minor', 'service'], casing, roadW(13, 0.7, 14, 1.6, 16, 3.4, 18, 7.2), { minzoom: 13 }),
      roadLayer('sat-road-major', ['motorway', 'trunk'], gold, roadW(8, 0.8, 12, 2.7, 16, 5.4, 18, 10.4), { minzoom: 8 }),
      roadLayer('sat-road-pri', ['primary', 'secondary'], roadMain, roadW(10, 0.6, 12, 2, 16, 4.3, 18, 8.6)),
      roadLayer('sat-road-minor', ['tertiary', 'minor', 'service'], roadMinor, roadW(13, 0.4, 14, 1.1, 16, 2.6, 18, 5.4), { minzoom: 13 }),
      { id: 'sat-rail', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', minzoom: 13,
        filter: ['all', ['==', ['get', 'class'], 'rail'], ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: { 'line-color': 'rgba(235,241,247,.5)', 'line-width': roadW(13, 0.6, 16, 1.1, 18, 1.9), 'line-dasharray': [2, 2] } },

      /* 이름표 — 흰 글자 + 진한 테두리(네이버·카카오 위성 하이브리드와 같은 결) */
      { id: 'sat-place', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', minzoom: 9,
        filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet'], true, false],
        layout: { 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11.5, 13, 13.5, 16, 15.5],
          'text-max-width': 8, 'text-padding': 4, 'text-allow-overlap': false },
        paint: { 'text-color': txt, 'text-halo-color': halo, 'text-halo-width': 2.2, 'text-halo-blur': 0.3 } },
      { id: 'sat-roadname', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', minzoom: 12.5,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'], true, false],
        layout: { 'symbol-placement': 'line', 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 9.5, 15, 10.8, 17, 12.2],
          'text-rotation-alignment': 'map', 'text-padding': 2, 'text-keep-upright': true },
        paint: { 'text-color': txt, 'text-halo-color': halo, 'text-halo-width': 1.7, 'text-halo-blur': 0.2 } },
      { id: 'sat-subway', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 13.2,
        filter: ['all', ['has', 'name'],
          ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
          ['any',
            ['match', ['get', 'subclass'], ['subway', 'station', 'halt'], true, false],
            ['match', ['get', 'class'], ['rail', 'subway'], true, false]]],
        layout: { 'text-field': NAME_KO, 'text-font': FONT, 'text-anchor': 'top', 'text-offset': [0, 0.3],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13.2, 9.5, 16, 11, 18, 12],
          'text-max-width': 7, 'text-padding': 3, 'text-allow-overlap': false },
        paint: { 'text-color': sub, 'text-halo-color': 'rgba(18,44,84,.92)', 'text-halo-width': 1.7 } },
      { id: 'sat-poi-major', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 15.8,
        filter: ['all', ['has', 'name'],
          ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
          ['match', ['get', 'class'], ['townhall', 'university', 'museum', 'theatre', 'library', 'park',
            'stadium', 'shopping_mall', 'department_store', 'marketplace', 'airport', 'ferry_terminal'], true, false]],
        layout: { 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 15.4, 9.5, 17, 10.8, 18, 12],
          'text-max-width': 9, 'text-padding': 3, 'text-allow-overlap': false },
        paint: { 'text-color': 'rgba(255,255,255,.94)', 'text-halo-color': halo, 'text-halo-width': 1.5 } }
    ]
  };
}

/* ── 2) 3D 테슬라 내비 (벡터) ────────────────────────────────────────────────
   쿨그레이 바탕 · 실제 높이의 3D 건물 · 흰색/골드 도로 · 정돈된 공원·하천 ·
   동 이름과 도로명만 남긴다(상가 POI 는 넣지 않는다). */
function navStyle() {
  const dark = MAPS.dark;
  const C = dark ? {
    bg: '#12171D', land: '#171D25', park: '#1A2721', grass: '#1C2822', water: '#132533', waterline: '#1B3346',
    bld: ['#2A323D', '#313A47', '#3A4553', '#46525F'], casing: '#05080C',
    minor: '#44505E', pri: '#586675', gold: '#AC8A3C', rail: '#3A4450',
    label: '#CBD5E0', roadlabel: '#909DAC', halo: '#0C1117'
  } : {
    bg: '#F3F4F6', land: '#ECEFF3', park: '#D8E5DA', grass: '#D6E3D9', water: '#C2D8E6', waterline: '#B0CBDB',
    bld: ['#FFFFFF', '#FCFDFE', '#F6F9FB', '#EEF2F7'], casing: '#BFC8D3',
    minor: '#FFFFFF', pri: '#FFFFFF', gold: '#F0B94F', rail: '#CBD4DE',
    label: '#2C3440', roadlabel: '#4D596B', halo: '#FFFFFF'
  };
  const H = ['coalesce', ['get', 'render_height'], ['get', 'height'], 7];
  const B = ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0];
  return {
    version: 8,
    glyphs: OFM_GLYPHS,
    light: { anchor: 'viewport', color: '#FFFFFF', intensity: 0.22 },
    sources: { openmaptiles: OFM_VECTOR },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': C.bg } },
      { id: 'nav-landuse', type: 'fill', source: 'openmaptiles', 'source-layer': 'landuse', minzoom: 9,
        filter: ['match', ['get', 'class'], ['residential', 'neighbourhood', 'commercial', 'retail', 'industrial'], true, false],
        paint: { 'fill-color': C.land, 'fill-opacity': 0.9 } },
      { id: 'nav-park', type: 'fill', source: 'openmaptiles', 'source-layer': 'park',
        filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
        paint: { 'fill-color': C.park, 'fill-opacity': 1 } },
      { id: 'nav-grass', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover', minzoom: 9,
        filter: ['match', ['get', 'class'], ['grass', 'wood', 'scrub'], true, false],
        paint: { 'fill-color': C.grass, 'fill-opacity': 0.95 } },
      { id: 'nav-water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water',
        filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': C.water } },
      { id: 'nav-waterway', type: 'line', source: 'openmaptiles', 'source-layer': 'waterway', minzoom: 10,
        paint: { 'line-color': C.waterline, 'line-width': roadW(11, 0.6, 14, 1.5, 18, 3.6) } },

      /* 건물 바닥(2D) — 3D 로 기울여도 발자국이 또렷하게 남는다 */
      { id: 'nav-bld-flat', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13,
        paint: { 'fill-color': dark ? '#1E252E' : '#F5F8FB', 'fill-opacity': 1 } },
      /* 3D 건물 — 실제 높이(render_height)와 정점 음영으로 입체감을 준다 */
      { id: 'nav-bld', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13,
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], H,
            0, C.bld[0], 12, C.bld[1], 30, C.bld[2], 70, C.bld[3]],
          'fill-extrusion-height': H,
          'fill-extrusion-base': B,
          'fill-extrusion-opacity': 0.98,
          'fill-extrusion-vertical-gradient': true
        } },

      /* 도로 — 회색 테두리 + 흰색(골드 간선) */
      roadLayer('nav-case-major', ['motorway', 'trunk', 'primary'], C.casing, roadW(7, 1.8, 12, 4.2, 16, 8, 18, 16), { minzoom: 6 }),
      roadLayer('nav-case-pri', ['secondary', 'tertiary'], C.casing, roadW(11, 1.2, 13, 2.8, 16, 6, 18, 12)),
      roadLayer('nav-case-minor', ['minor', 'service'], C.casing, roadW(13, 0.8, 15, 2.3, 17, 5, 18, 8.2), { minzoom: 13 }),
      roadLayer('nav-road-major', ['motorway', 'trunk', 'primary'], C.gold, roadW(7, 1, 12, 3, 16, 6.2, 18, 13.6), { minzoom: 6 }),
      roadLayer('nav-road-pri', ['secondary', 'tertiary'], C.pri, roadW(11, 0.7, 13, 2, 16, 4.8, 18, 10)),
      roadLayer('nav-road-minor', ['minor', 'service'], C.minor, roadW(13, 0.5, 15, 1.6, 17, 3.8, 18, 6.8), { minzoom: 13 }),
      { id: 'nav-bld-outline', type: 'line', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14.5,
        paint: { 'line-color': dark ? '#39434F' : '#D5DDE6', 'line-width': 0.7, 'line-opacity': 0.9 } },
      { id: 'nav-rail', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', minzoom: 12,
        filter: ['all', ['==', ['get', 'class'], 'rail'], ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: { 'line-color': C.rail, 'line-width': roadW(12, 0.6, 16, 1.2, 18, 2) } },

      /* 이름표 — 동 이름·도로명·지하철역만 깔끔하게 */
      { id: 'nav-place', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', minzoom: 9,
        filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet'], true, false],
        layout: { 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 13, 13, 16, 15],
          'text-letter-spacing': 0.02, 'text-max-width': 8, 'text-padding': 5, 'text-allow-overlap': false },
        paint: { 'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 1.8 } },
      { id: 'nav-roadname', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', minzoom: 13,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'], true, false],
        layout: { 'symbol-placement': 'line', 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 9.5, 15, 10.8, 17, 12],
          'text-rotation-alignment': 'map', 'text-padding': 3, 'text-keep-upright': true },
        paint: { 'text-color': C.roadlabel, 'text-halo-color': C.halo, 'text-halo-width': 1.4 } },
      { id: 'nav-subway', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 13.2,
        filter: ['all', ['has', 'name'],
          ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
          ['any',
            ['match', ['get', 'subclass'], ['subway', 'station', 'halt'], true, false],
            ['match', ['get', 'class'], ['rail', 'subway'], true, false]]],
        layout: { 'text-field': NAME_KO, 'text-font': FONT, 'text-anchor': 'top', 'text-offset': [0, 0.3],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13.2, 9.5, 16, 11, 18, 12],
          'text-max-width': 7, 'text-padding': 4, 'text-allow-overlap': false },
        paint: { 'text-color': dark ? '#9FB6D4' : '#4B6382', 'text-halo-color': C.halo, 'text-halo-width': 1.4 } },
      { id: 'nav-poi', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 15.2,
        filter: ['all', ['has', 'name'],
          ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
          ['match', ['get', 'class'], ['park', 'university', 'townhall', 'library', 'museum',
            'stadium', 'shopping_mall', 'theatre'], true, false]],
        layout: { 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 15.2, 9.5, 17, 10.5],
          'text-max-width': 9, 'text-padding': 4, 'text-allow-overlap': false },
        paint: { 'text-color': dark ? '#AEB9C7' : '#7A8696', 'text-halo-color': C.halo, 'text-halo-width': 1.2 } }
    ]
  };
}

function mapLinkOnce(href) {
  return new Promise((res) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href;
    l.onload = res; l.onerror = res;            // 실패해도 다음 경로로 넘어간다
    document.head.appendChild(l);
  });
}
function mapScriptOnce(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => res();
    s.onerror = () => rej(new Error('map script'));
    document.head.appendChild(s);
  });
}
/* 엔진 지연 로드 — 로컬 vendor 가 없거나 깨졌을 때만 CDN 으로 한 번 더 시도한다. */
function ensureMapLibre() {
  if (window.maplibregl) return Promise.resolve();
  if (MAPK.loading) return MAPK.loading;
  MAPK.loading = mapLinkOnce(MAPK.css)
    .then(() => mapScriptOnce(MAPK.js))
    .catch(() => mapLinkOnce(MAPK.cdnCss).then(() => mapScriptOnce(MAPK.cdnJs)))
    .then(() => { if (!window.maplibregl) throw new Error('maplibre-gl'); })
    .catch((e) => { MAPK.loading = null; throw e; });
  return MAPK.loading;
}
function mapHasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}
/* 지도 자리 안내문 — 실패했을 때는 재시도 버튼과 함께 */
function mapNotice(text, retry) {
  const box = $('#mapNotice'), msg = $('#mapNoticeMsg'), rb = $('#mapRetry');
  if (!box) return;
  if (!text) { box.hidden = true; return; }
  if (msg) msg.textContent = text;
  if (rb) rb.hidden = !retry;
  box.hidden = false;
}
function initMap() {
  const start = () => {
    mapNotice('지도 준비 중…', false);
    ensureMapLibre().then(() => {
      // WebGL 이 없는 브라우저에서도 목록·검색은 그대로 쓸 수 있다
      if (!mapHasWebGL()) {
        document.body.classList.add('map-failed');
        mapNotice('이 기기에서는 지도를 표시할 수 없습니다.', false);
        return;
      }
      setupMap();
    }).catch(() => {
      document.body.classList.add('map-failed');
      mapNotice('지도를 불러오지 못했습니다.', true);
    });
  };
  const retry = () => {
    mapNotice('지도 준비 중…', false);
    ensureMapLibre().then(() => {
      if (S.map) loadFullStyle(); else setupMap();
    }).catch(() => mapNotice('지도를 불러오지 못했습니다.', true));
  };
  const bindRetry = () => { const rb = $('#mapRetry'); if (rb && !rb.__bound) { rb.__bound = 1; rb.onclick = retry; } };
  bindRetry();
  // 첫 페인트를 막지 않는다 — 두 프레임 뒤(=화면이 그려진 뒤)에 800KB 를 받기 시작한다.
  const later = () => requestAnimationFrame(() => requestAnimationFrame(() => { bindRetry(); start(); }));
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
}

/* 배율·경도 → 세계 픽셀(512 * 2^z). Leaflet project/unproject 자리를 대신한다. */
function mercY(lat) {
  const s = Math.sin(clamp(lat, -85.051129, 85.051129) * Math.PI / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}
function projectAt(lat, lng, z) {
  const w = 512 * Math.pow(2, z);
  return { x: (lng + 180) / 360 * w, y: mercY(lat) * w };
}
function unprojectAt(x, y, z) {
  const w = 512 * Math.pow(2, z);
  const n = Math.PI - 2 * Math.PI * (y / w);
  return {
    lng: x / w * 360 - 180,
    lat: 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
  };
}

function setupMap() {
  if (S.map || !window.maplibregl) return;
  let m;
  try {
    m = new maplibregl.Map({
      container: 'map',
      style: MAP_BLANK,                  // 빈 배경으로 먼저 띄운다 — 실제 스타일은 곧이어
      center: [S.center.lng, S.center.lat],
      zoom: 11,
      pitch: MAPS.threeD ? 55 : 0,
      bearing: MAPS.threeD ? -15 : 0,
      attributionControl: false,          // 저작자 표기는 화면 아래 고정 칩(#mapCredits)으로 최소 표기
      fadeDuration: 120,
      maxPitch: 70,
      pitchWithRotate: false,
      dragRotate: false,
      renderWorldCopies: false
    });
  } catch (e) {
    document.body.classList.add('map-failed');
    mapNotice('이 기기에서는 지도를 표시할 수 없습니다.', false);
    return;
  }
  S.map = m;
  window.__map = m;
  window.__mapErrors = [];
  window.__mapState = () => ({
    engine: 'maplibre', ready: MAPK.ready, styleOk: MAPK.styleOk, styleFailed: MAPK.styleFailed,
    dark: MAPS.dark, threeD: MAPS.threeD, mode: MAPS.mode, fallback: MAPK.fallback,
    markers: Object.keys(S.markers).length, movedByUser: S.movedByUser, flying: S.flying
  });
  m.on('error', (e) => {
    const msg = e && e.error ? (e.error.message || String(e.error)) : String(e);
    if (window.__mapErrors.length < 40) window.__mapErrors.push(msg);
    // 스타일 자체를 못 세운 경우(오프라인 등)만 안내 — 타일 한 장 실패로는 띄우지 않는다
    if (MAPK.styleOk || MAPK.styleFailed) return;
    clearTimeout(MAPK.graceTimer);
    MAPK.graceTimer = setTimeout(() => { if (!MAPK.styleOk) mapStyleFailed(); }, 2500);
  });
  try { m.touchZoomRotate.disableRotation(); m.keyboard.disableRotation(); } catch (e) {}

  // 사용자가 직접 옮겼을 때만 자동 추적을 멈춘다(프로그램 이동은 silentView·flying 으로 걸러진다)
  const markUser = () => { if (!S.silentView && !S.flying) S.movedByUser = true; };
  m.on('dragstart', markUser);
  m.on('zoomstart', markUser);
  m.on('moveend', scheduleMarkers);
  m.on('zoomend', scheduleMarkers);
  m.on('webglcontextlost', () => mapNotice('지도를 다시 불러오는 중…', false));
  m.on('webglcontextrestored', () => { mapNotice(null); try { drawMarkers(visibleStores()); drawMe(); drawRadiusCircle(); } catch (e) {} });

  m.once('load', () => {
    MAPK.ready = true; MAPK.busy = false;
    mapNotice(null);
    document.body.classList.add('map-ready');
    try { drawMe(); drawRadiusCircle(); } catch (e) {}   // 타일이 없어도 내 위치 점은 뜨게
    try { drawMarkers(visibleStores()); } catch (e) {}
    try { replayView(); } catch (e) {}
    // 빈 배경을 한 프레임 그린 뒤 실제 스타일·타일을 세운다(첫 화면 체감 보호)
    setTimeout(loadFullStyle, 60);
  });
  m.on('style.load', () => {
    if (!MAPK.ready) return;             // 첫 빈 스타일 로드는 위 load 핸들러가 처리
    MAPK.styleOk = true; MAPK.styleFailed = false; MAPK.busy = false;
    clearTimeout(MAPK.styleTimer);
    mapNotice(null);
    decorateStyle();
    ensureOverlays();
    drawMe();
    drawRadiusCircle();
    drawMarkers(visibleStores());
  });
}

/* 지금 모드·테마의 스타일을 세운다. 실패하면 폴백 스타일 한 번, 그것도 안 되면 마커만 남긴다. */
function loadFullStyle() {
  if (!S.map || !MAPK.ready) return;
  const style = MAPS.mode === 'nav' ? navStyle() : satStyle();
  MAPK.busy = true; MAPK.styleOk = false; MAPK.styleFailed = false;
  clearTimeout(MAPK.styleTimer);
  MAPK.styleTimer = setTimeout(() => { if (!MAPK.styleOk) mapStyleFailed(); }, 15000);
  try {
    S.map.setStyle(style, { diff: false });
  } catch (e) { mapStyleFailed(); }
}
function mapStyleFailed() {
  if (MAPK.styleFailed) return;
  MAPK.styleFailed = true; MAPK.styleOk = false; MAPK.busy = false;
  clearTimeout(MAPK.styleTimer);
  // 마지막 수단 — 검증된 OpenFreeMap 공개 스타일로 한 번만 다시 시도한다
  if (!MAPK.fallback && S.map) {
    MAPK.fallback = true;
    try {
      S.map.setStyle(MAPS.dark ? MAPK.dark : MAPK.light, { diff: false });
      MAPK.styleTimer = null;
      return;
    } catch (e) { /* 아래 안내로 넘어간다 */ }
  }
  drawMarkers(visibleStores());          // 마커는 빈 배경 위에서도 그대로 보인다
  mapNotice('지도를 불러오지 못했습니다.', true);
}

/* 엔진이 늦게 떠서 놓친 시점을 한 번 되살린다(내 위치·반경·지역 맞추기). */
function replayView() {
  if (!S.map || !MAPK.ready) return;
  if (S.radius) { applyRadiusView(false); return; }
  if (S.geoCentered && S.myPos && !S.movedByUser) { centerOnPoint(S.myPos.lat, S.myPos.lng, ME_ZOOM); return; }
  if (S.pendingFit) { S.pendingFit = false; fitView(visibleStores()); }
}

/* ── 폴백(OpenFreeMap 공개 스타일)일 때만 쓰는 옛 보정들 ── */
function koreanLabels() {
  try {
    const st = S.map.getStyle(); if (!st || !st.layers) return;
    const kor = ['coalesce', ['get', 'name:ko'], ['get', 'name'], ['get', 'name:nonlatin'], ['get', 'name:latin'], ['get', 'name_en']];
    st.layers.forEach((l) => {
      if (l.type !== 'symbol') return;
      const tf = l.layout && l.layout['text-field'];
      const str = JSON.stringify(tf === undefined ? '' : tf);
      if (str.indexOf('name:nonlatin') >= 0 || str.indexOf('name_en') >= 0 || str.indexOf('"name"') >= 0) {
        try { S.map.setLayoutProperty(l.id, 'text-field', kor); } catch (e) {}
      }
    });
  } catch (e) {}
}
function firstSymbolId() {
  try {
    const ls = (S.map.getStyle().layers || []);
    const l = ls.find((x) => x.type === 'symbol');
    return l ? l.id : undefined;
  } catch (e) { return undefined; }
}
function mapSrc() {
  const st = (S.map && S.map.getStyle()) || {};
  const srcs = Object.keys(st.sources || {});
  return srcs.indexOf('openmaptiles') >= 0 ? 'openmaptiles' : (srcs[0] || null);
}
function addDongLabels() {
  try {
    const m = S.map; if (!m || m.getLayer('donglabels')) return;
    const src = mapSrc(); if (!src) return;
    const st = m.getStyle() || {};
    let font = FONT;
    const sym = (st.layers || []).find((l) => l.type === 'symbol' && l.layout && l.layout['text-font']);
    if (sym) font = sym.layout['text-font'];
    m.addLayer({
      id: 'donglabels', type: 'symbol', source: src, 'source-layer': 'place', minzoom: 10,
      filter: ['match', ['get', 'class'],
        ['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet'], true, false],
      layout: {
        'text-field': NAME_KO, 'text-font': font,
        'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 13, 13, 16, 14],
        'text-max-width': 8, 'text-padding': 2, 'text-allow-overlap': false
      },
      paint: {
        'text-color': '#4B4238',
        'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.8
      }
    }, firstSymbolId());
  } catch (e) {}
}
function enrichStyle() {
  try {
    const m = S.map; const st = m.getStyle() || {};
    const src = mapSrc();
    let hasBld = false;
    (st.layers || []).forEach((l) => {
      const id = (l.id || '').toLowerCase(), sl = l['source-layer'] || '';
      if ((sl === 'water' || sl === 'waterway') && l.type === 'fill') {
        try { m.setPaintProperty(l.id, 'fill-color', MAPS.dark ? '#132A3C' : '#A8D3EC'); } catch (e) {}
      }
      if (sl === 'building' && l.type === 'fill') {
        hasBld = true;
        try {
          m.setPaintProperty(l.id, 'fill-color', MAPS.dark ? '#2C2825' : '#EFE6DA');
          m.setPaintProperty(l.id, 'fill-opacity', 0.95);
        } catch (e) {}
      }
    });
    if (!hasBld && src) {
      m.addLayer({
        id: 'bld2d', type: 'fill', source: src, 'source-layer': 'building', minzoom: 12.5,
        paint: { 'fill-color': MAPS.dark ? '#2C2825' : '#EFE6DA', 'fill-opacity': 0.95 }
      }, firstSymbolId());
    }
  } catch (e) {}
}
function addDetailLayers() {
  try {
    const m = S.map; if (!m) return;
    const src = mapSrc(); if (!src) return;
    if (!m.getLayer('poilabels')) {
      m.addLayer({
        id: 'poilabels', type: 'symbol', source: src, 'source-layer': 'poi', minzoom: 14,
        filter: ['all', ['has', 'name'], ['match', ['get', 'class'],
          ['cafe', 'restaurant', 'convenience', 'school', 'hospital', 'pharmacy', 'bank', 'park',
            'subway', 'bus', 'railway', 'townhall', 'library', 'marketplace'], true, false]],
        layout: { 'text-field': NAME_KO, 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9.5, 16, 11, 18, 12.5],
          'text-max-width': 9, 'text-padding': 1.5, 'text-allow-overlap': false },
        paint: { 'text-color': MAPS.dark ? '#9EAAB8' : '#7A7064',
                 'text-halo-color': MAPS.dark ? 'rgba(20,24,30,.9)' : 'rgba(255,255,255,.95)',
                 'text-halo-width': 1.5 }
      }, firstSymbolId());
    }
  } catch (e) {}
}

/* 사용자 입장의 첫 질문은 "여기가 어디냐" — 동 이름을 우리 데이터로 직접 띄운다.
   (타일의 place 레이어는 한국 동 이름이 거의 비어 있다) */
function dongGeoJson() {
  const arr = allStores();
  const g = new Map();
  arr.forEach((s) => {
    if (s.x == null || s.y == null || !s.a) return;
    const m = s.a.match(/([가-힣]{1,6}(?:동|읍|면))(\d+가)?/);
    if (!m) return;
    const key = m[1] + (m[2] || '');
    let v = g.get(key);
    if (!v) { v = { n: 0, x: 0, y: 0 }; g.set(key, v); }
    v.n += 1; v.x += s.x; v.y += s.y;
  });
  const feats = [];
  g.forEach((v, key) => {
    if (v.n < 3) return;
    feats.push({ type: 'Feature', properties: { name: key },
      geometry: { type: 'Point', coordinates: [v.x / v.n, v.y / v.n] } });
  });
  return { type: 'FeatureCollection', features: feats };
}
function addDongNames() {
  try {
    const m = S.map; if (!m || !MAPK.styleOk) return;
    const data = dongGeoJson();
    const sat = MAPS.mode === 'sat' && !MAPK.fallback;
    const ink = sat ? 'rgba(255,255,255,.96)' : (MAPS.dark ? '#C3CDD8' : '#4E463C');
    const halo = sat ? 'rgba(9,14,19,.88)' : (MAPS.dark ? 'rgba(15,20,26,.9)' : 'rgba(255,255,255,.94)');
    if (m.getSource('dongnames')) {
      m.getSource('dongnames').setData(data);
      if (m.getLayer('dongname')) {
        m.setPaintProperty('dongname', 'text-color', ink);
        m.setPaintProperty('dongname', 'text-halo-color', halo);
      }
      return;
    }
    m.addSource('dongnames', { type: 'geojson', data });
    m.addLayer({
      id: 'dongname', type: 'symbol', source: 'dongnames', minzoom: 11, maxzoom: 17.6,
      layout: {
        'text-field': ['get', 'name'], 'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 12, 15, 15.5, 17, 17],
        'text-letter-spacing': 0.06, 'text-allow-overlap': false, 'text-padding': 8
      },
      paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 2 }
    }, firstSymbolId());
  } catch (e) {}
}

function decorateStyle() {
  if (!S.map || !MAPK.styleOk) return;
  if (MAPK.fallback) {                   // 폴백 스타일은 옛 보정을 그대로 입힌다
    koreanLabels(); addDongLabels(); enrichStyle(); addDetailLayers();
  }
  addDongNames();
}

/* 지도 모드(위성 ↔ 3D지도)·야간·각도 버튼 상태를 한곳에서 맞춘다 */
function syncMapBtns() {
  const sat = MAPS.mode !== 'nav';
  const set = (id, on) => { const b = $('#' + id); if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); } };
  set('modeSat', sat); set('modeNav', !sat);
  set('pitch2d', !MAPS.threeD); set('pitch3d', MAPS.threeD);
  set('themeBtn', MAPS.dark);
  document.body.classList.toggle('map-sat', sat);
  document.body.classList.toggle('map-dark', MAPS.dark);
}

/* 위성(실사 하이브리드) ↔ 3D지도(테슬라 내비) — 누르면 스타일과 시점을 함께 바꾼다 */
function setMapMode(mode) {
  const next = mode === 'nav' ? 'nav' : 'sat';
  if (MAPS.mode === next && MAPK.styleOk) return;
  MAPS.mode = next;
  MAPK.fallback = false;
  store.set(MAP_MODE_KEY, next);
  MAPS.threeD = (next === 'nav');
  store.set('cafegap.map3d.v1', MAPS.threeD);
  syncMapBtns();
  if (!S.map || !MAPK.ready) return;
  try {
    S.map.stop();
    S.map.easeTo({ pitch: MAPS.threeD ? 55 : 0, bearing: MAPS.threeD ? -15 : 0, duration: 700, essential: true });
  } catch (e) {}
  loadFullStyle();
}

/* 야간 모드 — 같은 모드에서 사진은 어둡게, 벡터는 야간 팔레트로 */
function setMapTheme(dark) {
  MAPS.dark = !!dark;
  MAPK.fallback = false;
  store.set('cafegap.mapstyle.v1', MAPS.dark ? 'dark' : 'light');
  syncMapBtns();
  if (!S.map || !MAPK.ready) return;
  loadFullStyle();
}
/* 2D ↔ 3D 각도(피치) — 기본은 2D, 3D지도로 들어가면 55° */
function setMap3D(on) {
  MAPS.threeD = !!on;
  store.set('cafegap.map3d.v1', MAPS.threeD);
  syncMapBtns();
  if (!S.map || !MAPK.ready) return;
  try {
    S.map.easeTo({ pitch: MAPS.threeD ? 55 : 0, bearing: MAPS.threeD ? -15 : 0, duration: 800, essential: true });
  } catch (e) {}
}
function restoreMapPrefs() {
  MAPS.dark = store.get('cafegap.mapstyle.v1', 'light') === 'dark';
  MAPS.mode = store.get(MAP_MODE_KEY, 'sat') === 'nav' ? 'nav' : 'sat';
  const saved3d = store.get('cafegap.map3d.v1', null);
  MAPS.threeD = saved3d === null ? (MAPS.mode === 'nav') : saved3d === true;
  syncMapBtns();
}

/* 지도 캔버스 크기(MapLibre 에는 getSize 가 없어 컨테이너에서 읽는다) */
function mapSize() {
  const c = (S.map && S.map.getContainer && S.map.getContainer()) || $('#map');
  return c ? { x: c.clientWidth, y: c.clientHeight } : { x: innerWidth, y: innerHeight };
}
/* 화면에서 지도가 실제로 보이는 세로 구간(상단 바 아래 ~ 하단 시트 위). 고정값이 아니라 실측. */
function mapVisibleBand() {
  const H = S.map ? mapSize().y : innerHeight;
  const tb = $('#topbar');
  const tbr = tb ? tb.getBoundingClientRect() : null;
  const top = tbr ? clamp(tbr.bottom + 6, 0, H - 200) : 0;
  const sheet = $('#sheet');
  const shr = sheet ? sheet.getBoundingClientRect() : null;
  const bottom = shr ? clamp(shr.top - 6, top + 140, H) : H;
  return { top, bottom, mid: (top + bottom) / 2, height: bottom - top, H };
}
/* 지도 중심을 그대로 옮긴다(시트 보정 없음) */
function mapJumpTo(lat, lng, zoom) {
  if (!S.map || lat == null || lng == null) return;
  S.silentView = true;
  try { S.map.jumpTo({ center: [lng, lat], zoom: zoom || S.map.getZoom() }); } finally { S.silentView = false; }
}
/* 한 지점이 '보이는 지도 영역'의 세로 한가운데에 오도록 시점을 잡는다(하단 시트 보정). */
function centerOnPoint(lat, lng, zoom) {
  if (!S.map || lat == null || lng == null) return;
  const z = zoom || ME_ZOOM;
  const band = mapVisibleBand();
  const size = mapSize();
  const p = projectAt(lat, lng, z);
  const c = unprojectAt(p.x, p.y + (size.y / 2 - band.mid), z);
  mapJumpTo(c.lat, c.lng, z);
}
/* 기존 호출부(상세 열기 등) 호환 */
function mapCenterTo(lat, lng, zoom) { centerOnPoint(lat, lng, zoom); }

/* ── 원(정확도·반경) GeoJSON ── */
function circleRing(lng, lat, rMeters, n) {
  const R = 6378137, pts = [];
  const la = lat * Math.PI / 180;
  for (let i = 0; i <= n; i++) {
    const a = i * Math.PI * 2 / n;
    const dLat = rMeters * Math.sin(a) / R * 180 / Math.PI;
    const dLng = rMeters * Math.cos(a) / (R * Math.cos(la)) * 180 / Math.PI;
    pts.push([lng + dLng, lat + dLat]);
  }
  return pts;
}
function emptyFC() { return { type: 'FeatureCollection', features: [] }; }
function polygonFC(rings) {
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: rings } }] };
}
const WORLD_RING = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
/* 반경 밖만 살짝 어둡게: 바깥(세계)을 채우고 반경 안을 구멍으로 뚫는다 */
function maskFC(c, radius) {
  return polygonFC([WORLD_RING, circleRing(c.lng, c.lat, radius, 96).reverse()]);
}
/* 반경 밖 어둡게 / 반경 선 / 정확도 원 — 스타일을 바꿔도 다시 깔린다 */
function ensureOverlays() {
  if (!S.map || !MAPK.styleOk) return;
  const m = S.map;
  const before = firstSymbolId();
  const addSrc = (id) => { if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data: emptyFC() }); };
  const addLayer = (def) => { if (!m.getLayer(def.id)) m.addLayer(def, before); };
  try {
    addSrc('radius-mask');
    addSrc('radius-ring');
    addSrc('me-acc');
    addLayer({ id: 'radius-mask-fill', type: 'fill', source: 'radius-mask', paint: { 'fill-color': '#101820', 'fill-opacity': 0.20 } });
    addLayer({ id: 'radius-fill', type: 'fill', source: 'radius-ring', paint: { 'fill-color': MAP_BLUE, 'fill-opacity': 0.05 } });
    addLayer({ id: 'radius-line', type: 'line', source: 'radius-ring', paint: { 'line-color': MAP_BLUE, 'line-opacity': 0.85, 'line-width': 1.8, 'line-dasharray': [2.4, 2.4] } });
    addLayer({ id: 'me-acc-fill', type: 'fill', source: 'me-acc', paint: { 'fill-color': MAP_BLUE, 'fill-opacity': 0.12 } });
    addLayer({ id: 'me-acc-line', type: 'line', source: 'me-acc', paint: { 'line-color': MAP_BLUE, 'line-opacity': 0.55, 'line-width': 1.4 } });
  } catch (e) {}
}
function setOverlayData(id, data) {
  if (!S.map || !MAPK.styleOk) return;
  const src = S.map.getSource(id);
  if (src) { try { src.setData(data); } catch (e) {} }
}

/* 내 위치(파란 점 + 정확도 원) */
function drawMe() {
  if (!S.map || !MAPK.ready) return;
  if (!S.myPos) {                       // 위치를 아직 모를 때는 가짜 점을 찍지 않는다
    if (S.meMarker) { try { S.meMarker.remove(); } catch (e) {} S.meMarker = null; }
    setOverlayData('me-acc', emptyFC()); S.meCircle = null;
    return;
  }
  const lnglat = [S.myPos.lng, S.myPos.lat];
  if (!S.meMarker) {
    const el = document.createElement('div');
    el.className = 'mecoffeedot';
    el.innerHTML = '<i class="mehalo"></i><i class="mecore"></i><span class="melabel">내 위치</span>';
    S.meMarker = new maplibregl.Marker({ element: el, anchor: 'center', pitchAlignment: 'viewport' })
      .setLngLat(lnglat).addTo(S.map);
  } else S.meMarker.setLngLat(lnglat);
  ensureOverlays();
  const acc = Number(S.myAcc);
  if (acc > 0) {
    const r = Math.min(acc, 3000);
    setOverlayData('me-acc', polygonFC([circleRing(lnglat[0], lnglat[1], r, 64)]));
    S.meCircle = true;
  } else { setOverlayData('me-acc', emptyFC()); S.meCircle = null; }
}

/* 반경 원(500m/1km/3km) — 어디까지가 그 반경인지 지도에 그린다 */
function radiusBase() { return S.myPos || S.center; }
function radiusRing(c, radius, n) {
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.max(0.15, Math.cos(c.lat * Math.PI / 180)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([c.lng + dLng * Math.cos(t), c.lat + dLat * Math.sin(t)]);
  }
  pts.push(pts[0]);
  return pts;
}
function drawRadiusCircle() {
  if (!S.map || !MAPK.ready) return;
  ensureOverlays();
  const c = radiusBase();
  if (!S.radius || !c) {
    setOverlayData('radius-ring', emptyFC());
    setOverlayData('radius-mask', emptyFC());
    S.radiusCircle = null; S.radiusMask = null;
    return;
  }
  setOverlayData('radius-ring', polygonFC([radiusRing(c, S.radius, 96)]));
  setOverlayData('radius-mask', maskFC({ lng: c.lng, lat: c.lat }, S.radius));
  S.radiusCircle = true; S.radiusMask = true;
}

/* 보이는 지도 영역(상단 바 아래 ~ 하단 시트 위)의 한가운데에 (lat,lng)이 오는 중심 */
function bandCenter(lat, lng, z) {
  const band = mapVisibleBand();
  const size = mapSize();
  const p = projectAt(lat, lng, z);
  const c = unprojectAt(p.x, p.y + (size.y / 2 - band.mid), z);
  return [c.lat, c.lng];
}
/* 원 지름이 보이는 영역의 짧은 쪽을 93% 채우는 배율(0.25 단위) — 화면에 보이는 구간 ≈ 그 반경 */
function radiusZoom(lat) {
  const band = mapVisibleBand();
  const size = mapSize();
  const short = Math.max(160, Math.min(size.x, band.height));
  const D = short * 0.93;
  const mpp0 = 156543.03392 * Math.cos(lat * Math.PI / 180);   // 배율 0에서 1px 이 덮는 미터
  const z = Math.log2(D * mpp0 / (2 * S.radius)) - 1;   // MapLibre 배율 = 512px 타일 기준(-1)
  return Math.max(10, Math.min(16, Math.round(z * 4) / 4));
}
/* 반경 시점 이동 — 목표 중심·배율로 flyTo. 연달아 누르면 이전 애니메이션을 끊고 마지막 목표로 잇는다. */
function flyView(lat, lng, z, animate) {
  if (!S.map || !MAPK.ready) return;
  const c = bandCenter(lat, lng, z);
  const id = ++S.flyId;
  S.silentView = true; S.flying = true;
  const done = () => {
    if (id !== S.flyId) return;              // 뒤이은 이동이 있으면 그쪽 상태를 건드리지 않는다
    S.flying = false; S.silentView = false; S.flyTimer = null;
  };
  clearTimeout(S.flyTimer);
  S.flyTimer = setTimeout(done, 1400);       // 애니메이션이 취소돼도 상태가 잠기지 않게
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (animate && !calm) {
    S.map.once('moveend', done);
    // 네이버·카카오 지도처럼 확대/축소는 제자리에서 부드럽게 — 크게 날아갔다 오지 않는다
    const cur = S.map.getZoom();
    const dz = Math.abs(z - cur);
    const dur = Math.max(260, Math.min(620, 220 + dz * 130));
    S.map.easeTo({ center: [c[1], c[0]], zoom: z, duration: dur, easing: (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2, essential: true });
  } else {
    try { S.map.jumpTo({ center: [c[1], c[0]], zoom: z }); } finally { done(); }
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
    if (S.flying || (S.map && S.map.isMoving())) { setTimeout(scheduleMarkers, 120); return; }   // 애니메이션 끝난 뒤로 미룬다
    drawMarkers(visibleStores());
  });
}
/* MapLibre 마커 요소 — Leaflet divIcon 과 같은 그림(로고 원 + 가격 칩)을 쓴다 */
function makeMarkerEl(html, size, zOff, onClick) {
  const el = document.createElement('div');
  el.className = 'mkw';
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.zIndex = String(1000 + (zOff || 0));
  el.innerHTML = html;
  el.__click = onClick || null;
  el.addEventListener('click', (ev) => { ev.stopPropagation(); if (el.__click) el.__click(); });
  return el;
}
/* 겹친 핀 분산 — 화면에서 가까운 핀끼리 조금씩 밀어 서로 가리지 않게 한다.
   처음 자리에서 밀어내는 방식이라 핀 사이의 상대 위치·건물 배치는 그대로 남고,
   같은 좌표에 여러 매장이 있을 때만 작은 원처럼 퍼진다. 좌표는 건드리지 않고 화면 픽셀만 민다. */
function spreadPins(items, zoom, inPix) {
  const out = new Map();
  if (items.length < 2) return out;
  let k = 0;
  const pts = [];
  items.forEach((s) => {
    const p = projectAt(s.y, s.x, zoom);
    // 화면 밖으로 멀리 떨어진 핀까지 밀어낼 필요는 없다(보이지 않는 자리) — 화면 근처만 다룬다.
    if (inPix && s.id !== S.selectedId && !inPix(p.x, p.y, 260, 260)) return;
    // 같은 좌표에 겹쳐 있을 때 퍼지는 방향 — 좌·우부터 번갈아(순서가 늘 같아 새로고침해도 자리가 바뀌지 않는다)
    const ang = (k % 2 ? Math.PI : 0) + Math.floor(k / 2) * 1.1;
    k += 1;
    pts.push({ id: s.id, x: p.x, y: p.y, ox: p.x, oy: p.y,
      size: s.id === S.selectedId ? 56 : 28, ang });
  });
  if (pts.length < 2) return out;
  const cell = 44;
  const gridAt = () => {
    const g = new Map();
    pts.forEach((p) => {
      const k = Math.floor(p.x / cell) + ':' + Math.floor(p.y / cell);
      let a = g.get(k); if (!a) g.set(k, a = []); a.push(p);
    });
    return g;
  };
  for (let iter = 0; iter < 14; iter++) {
    const grid = gridAt();
    let moved = false;
    for (const p of pts) {
      const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const arr = grid.get(gx + ':' + gy); if (!arr) continue;
        for (const q of arr) {
          if (q === p) continue;
          const need = (p.size + q.size) / 2 + 4;   // 28px 핀 두 개면 32px, 선택 핀이 끼면 38px
          let dx = q.x - p.x, dy = q.y - p.y;
          if (dx > cell || dx < -cell || dy > cell || dy < -cell) continue;
          const d = Math.hypot(dx, dy);
          if (d >= need) continue;
          let ux, uy;
          if (d < 0.01) { ux = Math.cos(q.ang); uy = Math.sin(q.ang); }
          else { ux = dx / d; uy = dy / d; }
          const push = (need - d) / 2 + 0.4;
          p.x -= ux * push; p.y -= uy * push;
          q.x += ux * push; q.y += uy * push;
          moved = true;
        }
      }
    }
    // 선택한 핀 위에 붙는 가격 칩(.mkp)도 자리를 차지한다 — 칩에 걸리는 이웃 핀은 위로 비켜 세운다.
    const selPt = S.selectedId ? pts.find((q) => q.id === S.selectedId) : null;
    if (selPt) {
      const chip = { x1: selPt.x - 28, x2: selPt.x + 28, y1: selPt.y - 62, y2: selPt.y - 39 };
      for (const p of pts) {
        if (p === selPt) continue;
        const box = { x1: p.x - p.size / 2 - 1, x2: p.x + p.size / 2 + 1, y1: p.y - p.size - 1, y2: p.y + 1 };
        if (box.x2 <= chip.x1 || box.x1 >= chip.x2 || box.y2 <= chip.y1 || box.y1 >= chip.y2) continue;
        p.y = chip.y1 - 1 - p.size;
        moved = true;
      }
    }
    if (!moved) break;
  }
  pts.forEach((p) => {
    let dx = p.x - p.ox, dy = p.y - p.oy;
    const d = Math.hypot(dx, dy), LIM = 64;        // 건물 자리에서 너무 멀어지지 않게
    if (d > LIM) { dx = dx * LIM / d; dy = dy * LIM / d; }
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    out.set(p.id, [Math.round(dx), Math.round(dy)]);
  });
  return out;
}
/* 이름표 자리 — 밀어낸 핀 자리를 기준으로 위/아래를 골라 이름표끼리·다른 핀을 가리지 않게 놓는다.
   자리가 없으면 그 이름표만 숨긴다(지금까지와 같은 방식). */
function placeLabelLanes(solo, offs, zoom, showLabel, inPix) {
  const lanes = new Map();
  if (!showLabel) return lanes;
  const near = solo.filter((s) => {
    const p = projectAt(s.y, s.x, zoom);
    return !inPix || s.id === S.selectedId || inPix(p.x, p.y, 90, 90);
  });
  const geo = new Map();
  near.forEach((s) => {
    const p = projectAt(s.y, s.x, zoom);
    const off = offs.get(s.id) || [0, 0];
    const size = s.id === S.selectedId ? 40 : 28;
    const x = p.x + off[0], y = p.y + off[1];
    const nm = (S.brands[s.b] || {}).short || '';
    const w = Math.max(40, nm.length * 12 + 20);
    geo.set(s.id, { x, y, size, w });
  });
  const blockers = [];
  near.forEach((s) => {
    const g = geo.get(s.id);
    const bd = g.size === 40 ? 3 : 2.5;
    // 흰 테두리 안쪽(색이 칠해진 원)만 가리면 안 되는 자리로 본다 — 이름표는 흰 테두리에 살짝 닿는 게 정상
    blockers.push({ x1: g.x - g.size / 2 + bd, x2: g.x + g.size / 2 - bd, y1: g.y - g.size + bd, y2: g.y - bd });
    if (s.id === S.selectedId) blockers.push({ x1: g.x - 32, x2: g.x + 32, y1: g.y - g.size + bd - 26, y2: g.y - g.size + bd - 2 });
  });
  const placed = [];
  const hit = (a, b) => !(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2);
  near.slice()
    .sort((a, b) => (a.dist == null ? 1e12 : a.dist) - (b.dist == null ? 1e12 : b.dist))
    .forEach((s) => {
      if (s.id === S.selectedId) return;          // 선택한 핀은 이름표 대신 가격 칩을 단다
      const g = geo.get(s.id);
      // 실제 CSS 자리 그대로 — 이름표는 .mk2 의 테두리 안쪽(padding box) 기준으로 붙는다.
      const bd = g.size === 40 ? 3 : 2.5;          // .mk2 border-width (.sel 은 3px)
      const lh = 22;                               // 11.5px 글자 + 위아래 4px + 테두리
      const upTop = g.y - g.size + bd - 2 - lh, dnTop = g.y - bd + 3;
      const pad = 1;
      const up = { x1: g.x - g.w / 2 - pad, x2: g.x + g.w / 2 + pad, y1: upTop - pad, y2: upTop + lh + pad };
      const dn = { x1: g.x - g.w / 2 - pad, x2: g.x + g.w / 2 + pad, y1: dnTop - pad, y2: dnTop + lh + pad };
      for (const lane of ['up', 'dn']) {
        const box = lane === 'up' ? up : dn;
        if (blockers.some((b) => hit(box, b))) continue;
        if (placed.some((b) => hit(box, b))) continue;
        lanes.set(s.id, lane); placed.push(box); return;
      }
    });
  return lanes;
}
function drawMarkers(list) {
  if (!S.map || !MAPK.ready) return;
  const zoom = S.map.getZoom();
  // 같은 조건이면 다시 그리지 않는다(드래그·미세 이동에서 수백 마커 DOM 을 매번 건드리지 않게)
  // 핀 분산은 목록 전체의 자리에서 나오므로 목록 지문(해시)까지 서명에 넣는다.
  let idHash = 0;
  for (let i = 0; i < list.length; i++) {
    const id = String(list[i].id);
    for (let c = 0; c < id.length; c++) idHash = (idHash * 31 + id.charCodeAt(c)) | 0;
    idHash = (idHash * 7 + i) | 0;
  }
  const sig = [zoom.toFixed(3), S.regionKey || '', S.brand, S.radius, S.selectedId || '',
    list.length, list.length ? list[0].id : '', list.length ? list[list.length - 1].id : '', idHash].join('|');
  if (sig === S.drawSig && Object.keys(S.markers).length) return;
  S.drawSig = sig;
  // 배율 15 이하이거나 3km·지역 전체를 볼 때는 가격 칩을 숨겨 겹침을 줄인다.
  const showLabel = zoom >= 14.5 && S.radius < 3000;   // 3km·지역 전체에서는 이름표를 숨긴다
  const cellMin = zoom >= 16 ? 0 : (zoom >= 15 ? 30 : (zoom >= 14 ? 38 : 48));
  const clusterMin = 2;
  const keep = {};
  // 내 바로 옆 매장(가까운 순 3곳, 250m 이내)은 클러스터 숫자에 묻히지 않고 단독 핀으로 세운다.
  const nearIds = new Set();
  if (S.myPos) {
    list.filter((s) => s.dist != null).slice().sort((a, b) => a.dist - b.dist)
      .slice(0, 3).forEach((s) => { if (s.dist <= 250) nearIds.add(s.id); });
  }
  const put = (key, lngLat, html, size, anchor, zOff, onClick, off) => {
    keep[key] = true;
    const o = off || [0, 0];
    const mk = S.markers[key];
    if (mk) {
      // 같은 그림이면 다시 그리지 않는다(마커 DOM·로고 다시 그리기 → 깜빡임 방지)
      if (mk.sig !== html) { mk.el.innerHTML = html; mk.sig = html; }
      mk.el.style.width = size + 'px'; mk.el.style.height = size + 'px';
      mk.el.style.zIndex = String(1000 + (zOff || 0));
      mk.el.__click = onClick || null;
      mk.marker.setLngLat(lngLat);
      mk.marker.setOffset(o);
    } else {
      const el = makeMarkerEl(html, size, zOff, onClick);
      const marker = new maplibregl.Marker({ element: el, anchor, offset: o, pitchAlignment: 'viewport' })
        .setLngLat(lngLat).addTo(S.map);
      S.markers[key] = { marker, el, sig: html };
    }
  };
  const drawStore = (s) => {
    const sel = s.id === S.selectedId;
    const b = S.brands[s.b] || { color: '#999', ink: '#fff' };
    const size = sel ? 40 : 28;
    const pr = sel ? mainPrice(s) : null;
    const chip = pr ? `<span class="mkp">${won(pr.value)}</span>` : '';
    const nm = b.short || b.name || '';
    const lane = lanes.get(s.id);
    const lab = (showLabel && !sel && lane) ? `<span class="mknm${lane === 'dn' ? ' dn' : ''}">${esc(nm)}</span>` : '';
    const inner = `<b class="mkm">${esc((b.mark || b.initial || '?').slice(0, 1))}</b>`;
    const html = `<div class="mk2${sel ? ' sel' : ''}" style="--bc:${b.color || '#999'};--bi:${b.ink || '#fff'}" title="${esc(s.n)}"><span class="mkc">${inner}</span>${lab}${chip}</div>`;
    put(s.id, [s.x, s.y], html, size, 'bottom', sel ? 1500 : (nearIds.has(s.id) ? 900 : 0), () => openDetail(s.id), offs.get(s.id));
  };
  // 줌 배율에 따른 격자 클러스터(라이브러리 없이). 화면 밖으로 나가도 흔들리지 않게 월드 픽셀로 묶는다.
  const groups = new Map();
  const singles = [];
  list.forEach((s) => {
    if (s.y == null || s.c === 'a') return;
    if (nearIds.has(s.id)) { singles.push(s); return; }
    if (!cellMin) { singles.push(s); return; }
    const p = projectAt(s.y, s.x, zoom);
    const k = Math.floor(p.x / cellMin) + ':' + Math.floor(p.y / cellMin);
    let g = groups.get(k);
    if (!g) { g = { y: 0, x: 0, n: 0, items: [] }; groups.set(k, g); }
    g.y += s.y; g.x += s.x; g.n += 1; g.items.push(s);
  });
  // 단독으로 그릴 매장(클러스터로 접히지 않는 것)을 먼저 모아 겹침을 푼다.
  const solo = singles.slice();
  const folded = new Map();
  groups.forEach((g, k) => {
    if (g.n < clusterMin || g.items.some((s) => s.id === S.selectedId)) g.items.forEach((s) => solo.push(s));
    else folded.set(k, g);
  });
  const vsize = mapSize();
  const vmid = projectAt(S.map.getCenter().lat, S.map.getCenter().lng, zoom);
  const inPix = (x, y, px, py) => Math.abs(x - vmid.x) <= vsize.x / 2 + px && Math.abs(y - vmid.y) <= vsize.y / 2 + py;
  const offs = spreadPins(solo, zoom, inPix);
  const lanes = placeLabelLanes(solo, offs, zoom, showLabel, inPix);
  solo.forEach(drawStore);
  folded.forEach((g, k) => {
    const lat = g.y / g.n, lng = g.x / g.n;
    const size = g.n >= 100 ? 46 : (g.n >= 20 ? 40 : 34);
    const html = `<div class="mkcl" style="width:${size}px;height:${size}px;font-size:${g.n >= 100 ? 11 : 12}px">${g.n}</div>`;
    put('cl:' + k, [lng, lat], html, size, 'center', 600, () => { flyToPoint(lat, lng, Math.min(S.map.getZoom() + 1, 17)); });
  });
  Object.keys(S.markers).forEach((id) => {
    if (!keep[id]) { try { S.markers[id].marker.remove(); } catch (e) {} delete S.markers[id]; }
  });
}
/* 클러스터를 눌렀을 때 그 자리로 한 단계 확대 */
function flyToPoint(lat, lng, z) {
  if (!S.map) return;
  S.silentView = true;
  try { S.map.easeTo({ center: [lng, lat], zoom: z, duration: 420, essential: true }); } finally { S.silentView = false; }
}
function bindMapResize() {
  let t = null;
  const again = () => {
    if (!S.map) return;
    S.map.resize();
    S.drawSig = '';                      // 크기가 바뀌면 마커 자리를 다시 계산한다
    if (S.radius) applyRadiusView(false);
    else if (S.geoCentered && S.myPos && !S.movedByUser) centerOnPoint(S.myPos.lat, S.myPos.lng, S.map.getZoom());
    drawMarkers(visibleStores());
  };
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(again, 160); });
  window.addEventListener('orientationchange', () => { clearTimeout(t); t = setTimeout(again, 260); });
}
function fitView(list) {
  if (!S.map || !MAPK.ready) return;
  const pts = list.filter((s) => s.y != null && s.c !== 'a').map((s) => [s.x, s.y]).slice(0, 400);
  if (!pts.length) return;
  pts.push([S.center.lng, S.center.lat]);
  const band = mapVisibleBand();
  const bounds = pts.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0]));
  const pad = { top: Math.round(band.top + 12), bottom: Math.round(band.H - band.bottom + 12), left: 30, right: 30 };
  let cam = null;
  try { cam = S.map.cameraForBounds(bounds, { padding: pad, maxZoom: 15 }); } catch (e) {}
  if (!cam) { const c = bounds.getCenter(); cam = { center: [c.lng, c.lat], zoom: 14 }; }
  S.silentView = true;
  try { S.map.jumpTo(cam); } finally { S.silentView = false; S.drawSig = ''; }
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
  if (S.map && s.y != null) mapJumpTo(s.y, s.x, Math.max(S.map.getZoom(), 14));
}

function renderDetail(s) {
  const b = S.brands[s.b] || { name: s.b, color: '#999', ink: '#fff', initial: '?', menu: [] };
  const menu = effectiveMenu(s);
  const mp = mainPrice(s);
  $('#detailSide').textContent = mp ? '아메리카노 ' + won(mp.value) : '가격 미확인';
  const base = S.myPos || S.center;
  const dist = haversine(base, s);
  const distLabel = S.myPos ? '내 위치에서' : '이 지역 중심에서';

  const rows = menu.map((m) => {
    let cell;
    const T = (t) => `<span class="temp">${t}</span>`;
    if (m.hot == null && m.ice == null) cell = `<span class="temp">미확인</span>`;
    else if (m.hot != null && m.ice != null && m.hot === m.ice) cell = won(m.ice);
    else if (m.hot != null && m.ice != null) cell = `${T('HOT')}${won(m.hot)}<br>${T('ICE')}${won(m.ice)}`;
    else if (m.ice != null) cell = `${T('ICE')}${won(m.ice)}`;
    else cell = `${T('HOT')}${won(m.hot)}`;
    const partial = !m.temp && ((m.hot == null) !== (m.ice == null));
    const mi = `assets/menu/${encodeURIComponent(s.b + '-' + m.key)}.webp?v=4`;
    const ph = `assets/menu/${encodeURIComponent(s.b + '-' + m.key)}.webp`;
    return `<tr><td class="mimg"><img src="${mi}" width="44" height="44" alt="" loading="lazy" decoding="async" onerror="if(!this.dataset.f){this.dataset.f=1;this.src='assets/menu/_ph-${esc(s.b)}.webp';}"></td>
      <td class="mn">${esc(m.label)}${partial ? '<span class="mnote">다른 온도 가격 미확인</span>' : ''}</td><td class="pr${m.changed ? ' changed' : ''}">${cell}</td></tr>`;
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
  if ($('#detailEdit')) $('#detailEdit').onclick = () => { openAdmin(); S.adminStoreId = s.id; renderEditor(s.id); };
  $('#detailGoRegion').onclick = () => {
    $('#detailPage').classList.remove('open');
    $('#detailPage').setAttribute('aria-hidden', 'true');
    if (S.map && s.y != null) mapJumpTo(s.y, s.x, 13);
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
      <span class="stf-tag">${u.role === 'admin' ? '관리자' : '회원'}</span>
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

function pendingCardHtml() {
  if (!S.adm) return `<details class="acc" open><summary>가입 승인 대기 <i>불러오는 중…</i></summary><div class="accbody"><div class="stf-empty">불러오는 중…</div></div></details>`;
  const pend = S.adm.pending || [];
  let h = `<details class="acc"${pend.length ? ' open' : ''}><summary>가입 승인 대기 <b>${pend.length}명</b></summary><div class="accbody">`;
  if (!pend.length) h += `<div class="stf-empty">대기 중인 신청이 없습니다.</div>`;
  pend.forEach((u) => {
    h += `<div class="stf-row"><div class="who"><b>${esc(u.name)}</b><em>${esc(u.id)}</em>
      <div class="meta">${esc(u.mask || '휴대폰 미기재')} · 신청 ${esc(String(u.gb || '').slice(0, 10) || '미상')}</div>
      <div class="meta">${esc(u.emailMask || '이메일 미기재')}${u.ageBand ? ' · ' + esc(u.ageBand) : ''}${u.marketing ? ' · 마케팅 동의' : ''}</div></div>
      <div class="stf-btns">
        <button class="stf-b" data-adm="approve" data-id="${esc(u.id)}">승인</button>
        <button class="stf-b danger" data-adm="reject" data-id="${esc(u.id)}">거절</button>
      </div></div>`;
  });
  return h + `</div></details>`;
}

function membersCardHtml() {
  const us = (S.adm && S.adm.users) || [];
  let h = `<details class="acc"><summary>가입자 관리 <b>${us.length}명</b></summary><div class="accbody">`;
  if (!us.length) h += `<div class="stf-empty">아직 가입한 회원이 없습니다.</div>`;
  else {
    h += `<div style="display:flex;gap:6px;margin:2px 0 10px"><input id="mbrQ" type="search" placeholder="이름·아이디로 찾기"
      style="flex:1;height:34px;border:1.5px solid #EDE3DE;border-radius:10px;padding:0 9px;font-size:13px">
      <button class="stf-b" id="mbrReload">새로고침</button></div><div id="mbrList">`;
    us.forEach((u) => {
      h += `<div class="stf-row" data-q="${esc(((u.name || '') + ' ' + (u.id || '') + ' ' + (u.nickname || '')).toLowerCase())}">
        <div class="who"><b>${esc(u.name)}</b><em>${esc(u.id)}</em>`
        + (u.status !== 'active' ? `<span class="stf-tag off">${u.status === 'blocked' ? '사용 중지' : '승인 대기'}</span>` : `<span class="stf-tag">사용 중</span>`)
        + `<div class="meta">${esc(u.mask || '휴대폰 미기재')}${u.nickname ? ' · ' + esc(u.nickname) : ''}${u.ageBand ? ' · ' + esc(u.ageBand) : ''}</div>
        <div class="meta">${esc(u.emailMask || '이메일 미기재')}${u.marketing ? ' · 마케팅 동의' : ''}</div>
        <div class="meta">가입 ${esc(String(u.gb || '').slice(0, 10) || '미상')} · 최근 로그인 ${esc(String(u.last || '').slice(0, 16) || '없음')}</div></div>
        <div class="stf-btns">
          <button class="stf-b small" data-adm="reset" data-id="${esc(u.id)}">비밀번호 초기화</button>
          <button class="stf-b small" data-adm="status" data-id="${esc(u.id)}" data-v="${u.status === 'active' ? 'blocked' : 'active'}">${u.status === 'active' ? '사용 중지' : '사용 재개'}</button>
          <button class="stf-b small danger" data-adm="del" data-id="${esc(u.id)}">삭제</button>
        </div></div>`;
    });
    h += `</div>`;
  }
  h += `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed #F0E5DF">
    <div class="sub" style="margin:0 0 5px">비밀번호를 잊은 회원의 이메일을 적으면 계정을 찾아 초기화할 수 있습니다.</div>
    <div style="display:flex;gap:6px"><input id="admEmail" type="email" inputmode="email" placeholder="name@example.com"
      style="flex:1;height:34px;border:1.5px solid #EDE3DE;border-radius:10px;padding:0 9px;font-size:13px">
      <button class="stf-b" id="admFind">찾기</button></div>
    <div class="sub" id="admFindMsg" style="margin-top:5px"></div></div>`;
  if (S.tempPass) {
    const tp = S.tempPass;
    h += `<div class="stf-temp"><div class="tx"><b>${esc(tp.name)}(${esc(tp.id)})</b> 임시 비밀번호입니다.<br>
      이 화면을 닫으면 다시 볼 수 없습니다. 본인에게 직접 전해 주세요.</div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:8px">
        <code style="flex:1">${esc(tp.pw)}</code>
        <button class="stf-b" data-adm="copy" data-pw="${esc(tp.pw)}">복사</button></div></div>`;
  }
  return h + `</div></details>`;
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
  const q = $('#mbrQ');
  if (q) q.oninput = () => {
    const v = q.value.trim().toLowerCase();
    $$('#mbrList .stf-row').forEach((r) => { r.style.display = (!v || (r.dataset.q || '').indexOf(v) >= 0) ? '' : 'none'; });
  };
  const rl = $('#mbrReload');
  if (rl) rl.onclick = () => { S.adm = null; renderAdmin(); };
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
    if (!confirm('이 회원의 가입을 승인할까요?\n승인하면 커피값 데이터를 볼 수 있습니다.')) return;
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
    if (!confirm('이 회원의 비밀번호를 새 임시 비밀번호로 바꿀까요?\n(원래 비밀번호는 관리자도 볼 수 없습니다.)')) return;
    R.rpc('adminResetPass', id).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '초기화하지 못했습니다.'); return; }
      S.tempPass = { id: r.id, name: r.name, pw: r.tempPass };
      S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '초기화하지 못했습니다.'));
    return;
  }
  if (name === 'status') {
    if (!confirm(data.v === 'blocked' ? '이 회원의 사용을 중지할까요? 지금 쓰는 로그인도 끊깁니다.' : '이 회원의 사용을 다시 열까요?')) return;
    R.rpc('adminSetStatus', id, data.v).then((r) => {
      if (!r || !r.ok) { toast((r && r.error) || '바꾸지 못했습니다.'); return; }
      toast(data.v === 'blocked' ? '사용을 중지했습니다.' : '사용을 다시 열었습니다.'); S.adm = null; loadAdminUsers(true);
    }).catch((e) => toast(e.message || '바꾸지 못했습니다.'));
    return;
  }
  if (name === 'del') {
    if (!confirm('이 회원 계정을 완전히 지울까요? 되돌릴 수 없습니다.')) return;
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
      + `<div class="warnbox" style="margin-top:12px">매장 가격 수정과 회원 승인은 관리자(동환 님)만 할 수 있습니다.</div>`;
    bindAccount();
    return;
  }
  if (S.adminStoreId) { renderEditor(S.adminStoreId); return; }
  title.textContent = '관리자 모드'; side.textContent = '동환 님';
  const list = visibleStores().slice(0, 30);
  body.innerHTML = pendingCardHtml() + membersCardHtml()
    + accountCardHtml(u)
    + `<details class="acc"><summary>매장 가격 수정 <i>매장을 골라 값을 고칩니다</i></summary><div class="accbody">
      <div class="warnbox">고친 값은 이 기기에만 저장됩니다(목업).</div>
      ${list.map((s) => `<button class="storepick" data-id="${esc(s.id)}">
      ${brandLogo(S.brands[s.b], 96)
      ? `<span class="sl sl-logo"><img class="blogo" data-fb="initial" data-b="${esc(s.b)}" src="${brandLogo(S.brands[s.b], 96)}" ${logoWH(S.brands[s.b], 16)} alt="" loading="lazy" decoding="async"></span>`
      : `<span class="sl" style="background:${(S.brands[s.b] || {}).color || '#999'};color:#fff">${esc(((S.brands[s.b] || {}).initial || '?').slice(0, 1))}</span>`}
      <span class="nm"><b>${esc(s.n)}</b><span>${esc((S.brands[s.b] || {}).name || '')}</span></span><span class="ch">수정›</span></button>`).join('')}</div></details>`;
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
    <div class="pricelist">${menu.map((m) => `<div class="editrow"><div class="lbl">${esc(m.label)}</div>
      <div class="pin"><span>HOT</span><input class="edin" data-k="${m.key}" data-t="hot" type="number" inputmode="numeric" value="${m.hot != null ? m.hot : ''}" placeholder="-"></div>
      <div class="pin"><span>ICE</span><input class="edin" data-k="${m.key}" data-t="ice" type="number" inputmode="numeric" value="${m.ice != null ? m.ice : ''}" placeholder="-"></div>
    </div>`).join('')}</div>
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
    if (S.sort !== 'distance') {           // 목록은 항상 내 위치에서 가까운 순
      S.sort = 'distance';
      $$('#sortSeg button').forEach((x) => x.classList.toggle('on', x.dataset.s === 'distance'));
    }
    render();
  });
}

function bindUI() {
  $('#radiusSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.radius = Number(b.dataset.r);
    $$('#radiusSeg button').forEach((x) => x.classList.toggle('on', x === b));
    S.sort = 'distance';
    $$('#sortSeg button').forEach((x) => x.classList.toggle('on', x.dataset.s === 'distance'));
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
  const tb = $('#themeBtn'); if (tb) tb.onclick = () => setMapTheme(!MAPS.dark);   // 야간 지도
  const ms = $('#modeSat'); if (ms) ms.onclick = () => setMapMode('sat');           // 실사 위성 하이브리드
  const mn = $('#modeNav'); if (mn) mn.onclick = () => setMapMode('nav');           // 3D 테슬라 내비
  const p2 = $('#pitch2d'); if (p2) p2.onclick = () => setMap3D(false);             // 2D 각도
  const p3 = $('#pitch3d'); if (p3) p3.onclick = () => setMap3D(true);              // 3D 각도
  const tt = $('#tiltBtn'); if (tt) tt.onclick = () => setMap3D(!MAPS.threeD);     // 옛 버튼 호환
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
  restoreMapPrefs();      // 지도 테마(라이트/야간)·3D 선택 복원
  initMap();              // 지도(MapLibre)는 목록 뒤에 초기화 — 첫 렌더를 막지 않는다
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
