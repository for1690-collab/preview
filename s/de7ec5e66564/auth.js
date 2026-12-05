/* ================================================================================
   커피값 — 최초 접속 · 로그인 · 회원 가입(신청) · 관리자 승인
   디자인: A안 '클린 라이트' (design-mockups/a-clean-light.html)
   · 화면: 최초 접속(웰컴) → 로그인 → (관리자 없으면) 관리자 계정 만들기 / (직원이면) 회원 가입
   · 승인은 관리자(동환 님) 한 사람만 한다. 관리자는 첫 화면에서 본인이 직접 만든다.
   · 로그인에 성공하면 서버가 데이터 복호화 열쇠를 내려준다(앱 코드에는 열쇠가 없다).
   · 비밀번호는 서버에 해시로만 저장된다 — 이 파일은 비밀번호를 어디에도 남기지 않는다.
   ================================================================================ */
(function () {
  'use strict';

  var API = 'https://script.google.com/macros/s/AKfycbzoHIbKX67-3QinEKASUbc45OpPdJbTs0qyh_8IEUEbLUliRlM2VZRQ-XdIEZEe1DOKig/exec';
  var STORE_KEY = 'cafegap.auth.tok.v1';
  var WELCOME_KEY = 'cafegap.welcome.v1';       // 최초 접속 화면을 본 적이 있는지
  var NOARG = { authState: 1, authSetup: 1, authSignup: 1, authLogin: 1 };
  var A = window.CafeAuth = {
    tok: '', user: null, remember: true, key: null, ready: false, api: API,
    hasAdmin: null, busy: false, touched: false
  };

  /* ── 가입 폼 상태 (동의서를 보러 갔다 와도 입력이 남는다) ── */
  var SIGNUP_BRANDS = ['메가커피', '컴포즈커피', '스타벅스', '이디야', '빽다방', '투썸플레이스', '매머드', '바나프레소', '우지커피'];
  var CONSENT_VER = 'cp-consent-2026-12';
  var sg = { nick: '', email: '', phone: '', id: '', age: '', gen: '', it: [], area: '', c1: false, c2: false };

  /* ── 인라인 아이콘(외부 리소스 없이) ── */
  var I = {
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="9.5" rx="2.4"/><path d="M8.2 10.5V7.2a3.8 3.8 0 0 1 7.6 0v3.3"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.6"/><path d="m3.8 7.2 7.1 5.1a2 2 0 0 0 2.2 0l7.1-5.1"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.6h3l1.4 3.6-2 1.4a12 12 0 0 0 6 6l1.4-2 3.6 1.4v3a2 2 0 0 1-2.2 2A17.6 17.6 0 0 1 5 5.8a2 2 0 0 1 2-2.2Z"/></svg>',
    idcard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.6"/><circle cx="9" cy="11" r="2.1"/><path d="M5.8 16.4a3.6 3.6 0 0 1 6.4 0M14.5 10.2h4M14.5 13.4h3"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M2.6 12S6.3 5.9 12 5.9 21.4 12 21.4 12 17.7 18.1 12 18.1 2.6 12 2.6 12Z"/><circle cx="12" cy="12" r="2.7"/></svg>',
    eyeoff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4.2 4.4 19.8 19"/><path d="M9.7 6.2A9.7 9.7 0 0 1 12 5.9c5.7 0 9.4 6.1 9.4 6.1a16.9 16.9 0 0 1-3.4 3.9"/><path d="M6.3 8A16.6 16.6 0 0 0 2.6 12S6.3 18.1 12 18.1c1.2 0 2.4-.2 3.4-.6"/><path d="M9.8 9.9a3.1 3.1 0 0 0 4.3 4.3"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9.5 6 6 6-6"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    sort: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h10M4 17h6"/></svg>',
    filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="m9 4.5-5 2v13l5-2 6 2 5-2v-13l-5 2-6-2Z"/><path d="M9 4.5v13M15 6.5v13"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3.1 1.9"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4 7 12l8 8"/></svg>'
  };

  /* ── 작은 다리(iframe) RPC — 비밀번호가 주소창·기록에 남지 않는다 ── */
  var seq = 0, pend = {}, bridgeReady = false, waiters = [], made = false, target = null;
  function post(msg) {
    var w = target || window.parent || window;
    try { w.postMessage(msg, '*'); return true; } catch (e) { return false; }
  }
  function createBridge() {
    if (made) return; made = true;
    try {
      var f = document.createElement('iframe');
      f.id = 'cafe-bridge';
      f.setAttribute('aria-hidden', 'true');
      f.tabIndex = -1;
      f.style.cssText = 'position:fixed;left:-700px;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
      f.src = API + '?task=bridge&_=' + (+new Date());
      (document.body || document.documentElement).appendChild(f);
    } catch (e) {}
  }
  function onReady() {
    if (bridgeReady) return;
    bridgeReady = true;
    var w = waiters.slice(0); waiters.length = 0;
    for (var i = 0; i < w.length; i++) { try { w[i](); } catch (e) {} }
  }
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (!/^https:\/\/(([a-z0-9-]+\.)*googleusercontent\.com|script\.google\.com)$/i.test(String(ev.origin || ''))) return;
    if (d.type === 'cafe-bridge-ready') { if (ev.source) target = ev.source; onReady(); return; }
    if (d.type !== 'cafe-rpc-res') return;
    var id = String(d.id || ''), p = pend[id];
    if (!p) return;
    delete pend[id];
    try { clearTimeout(p.timer); } catch (e) {}
    if (d.ok) p.resolve(d.v); else p.reject(new Error(String(d.e || '서버 오류')));
  });
  function whenReady() {
    return new Promise(function (res, rej) {
      if (bridgeReady) { res(); return; }
      var done = false;
      waiters.push(function () { done = true; res(); });
      setTimeout(function () {
        if (done || bridgeReady) return;
        rej(new Error('서버 연결 통로가 열리지 않았습니다. 잠시 뒤 다시 시도해 주세요.'));
      }, 20000);
      if (!made) createBridge();
    });
  }
  function raw(fn, args) {
    return whenReady().then(function () {
      return new Promise(function (resolve, reject) {
        var id = 'c' + (++seq) + '_' + (+new Date());
        var timer = setTimeout(function () {
          if (!pend[id]) return;
          delete pend[id];
          reject(new Error('응답 시간 초과(45초). 잠시 뒤 다시 시도해 주세요.'));
        }, 45000);
        pend[id] = { resolve: resolve, reject: reject, timer: timer };
        if (!post({ type: 'cafe-rpc', id: id, fn: String(fn || ''), args: args || [] })) {
          delete pend[id]; clearTimeout(timer);
          reject(new Error('서버 연결 통로를 열지 못했습니다.'));
        }
      });
    });
  }
  /** 공개 호출 — 토큰이 필요한 함수에는 토큰을 첫 인자로 붙인다(서버 규칙). */
  function rpc(fn) {
    var args = Array.prototype.slice.call(arguments, 1);
    if (!NOARG[fn]) args.unshift(A.tok || '');
    return raw(fn, args);
  }
  A.rpc = rpc;

  /* ── 화면 도우미 ── */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function setMode(m) { try { document.body.setAttribute('data-gate-mode', m); } catch (e) {} }
  function gateEl() { return $('gate'); }
  function body(html) {
    var b = $('gateBody'); if (!b) return;
    closeSheet();
    b.innerHTML = html;
    A.viewSeq = (A.viewSeq || 0) + 1;   // 화면이 바뀌면 이전 요청의 결과가 새 화면을 건드리지 않게
    A.busy = false;
    var g = gateEl(); if (g) g.scrollTop = 0;
    wire();
  }

  /** 폼 단위 알림 — retry 를 주면 '다시 시도' 버튼이 붙는다. */
  function msg(t, ok, retry) {
    var m = $('gMsg'); if (!m) return;
    m.className = 'gate-msg' + (ok ? ' ok' : '');
    m.hidden = !t;
    m.innerHTML = '';
    if (!t) return;
    var s = document.createElement('span'); s.className = 't'; s.textContent = t; m.appendChild(s);
    if (retry) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gate-msg-retry'; b.textContent = '다시 시도';
      b.addEventListener('click', retry);
      m.appendChild(b);
    }
    if (!ok) { try { m.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
  }
  /** 칸 하나의 오류 — 입력칸 테두리와 문구를 같이 바꾼다. */
  function fieldErr(id, text) {
    var p = $(id + 'Err'), inp = $(id);
    if (p) { p.textContent = text || ''; p.hidden = !text; }
    if (inp) {
      if (text) inp.setAttribute('aria-invalid', 'true');
      else inp.removeAttribute('aria-invalid');
      var box = inp.closest ? inp.closest('.gate-box') : null;
      if (box) box.classList.toggle('err', !!text);
    }
  }
  function clearErrs(ids) { for (var i = 0; i < ids.length; i++) fieldErr(ids[i], ''); }
  function focusFirst(ids) {
    for (var i = 0; i < ids.length; i++) { var e = $(ids[i]); if (e) { try { e.focus(); } catch (x) {} return; } }
  }
  function netMsg(e) {
    var m = String((e && e.message) || '');
    if (/시간 초과/.test(m)) return '서버 응답이 늦어지고 있습니다. 잠시 뒤 다시 시도해 주세요.';
    if (/통로|연결하지 못|열지 못/.test(m)) return '서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.';
    return m || '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  }

  /* 입력칸 만들기 — 라벨·도움말·오류 자리를 한 벌로 만든다. */
  function field(o) {
    var described = o.help ? (o.id + 'Help ' + o.id + 'Err') : (o.id + 'Err');
    var inp = '<input id="' + o.id + '" type="' + (o.type || 'text') + '"'
      + ' autocomplete="' + (o.ac || 'off') + '"'
      + (o.im ? ' inputmode="' + o.im + '"' : '')
      + ' autocapitalize="' + (o.cap || 'off') + '"'
      + (o.spell === false ? ' autocorrect="off" spellcheck="false"' : '')
      + (o.max ? ' maxlength="' + o.max + '"' : '')
      + (o.hint ? ' enterkeyhint="' + o.hint + '"' : '')
      + ' placeholder="' + esc(o.ph || '') + '"'
      + (o.value != null ? ' value="' + esc(o.value) + '"' : '')
      + ' aria-required="' + (o.opt ? 'false' : 'true') + '"'
      + ' aria-describedby="' + described + '">';
    return '<div class="gate-f">'
      + '<label for="' + o.id + '">' + o.label + '</label>'
      + '<div class="gate-box">'
      + (o.icon ? '<span class="ic" aria-hidden="true">' + o.icon + '</span>' : '')
      + inp
      + (o.toggle ? '<button class="pw-tog" type="button" data-pw="' + o.id + '" aria-pressed="false" aria-label="비밀번호 보기">' + I.eye + '</button>' : '')
      + '</div>'
      + (o.help ? '<p class="gate-help" id="' + o.id + 'Help">' + o.help + '</p>' : '')
      + '<p class="gate-err" id="' + o.id + 'Err" role="alert" hidden></p>'
      + '</div>';
  }
  function selectField(id, label, options) {
    return '<div class="gate-f"><label for="' + id + '">' + label + '</label>'
      + '<div class="gate-box sel"><select id="' + id + '">' + options + '</select>'
      + '<span class="chev" aria-hidden="true">' + I.chev + '</span></div></div>';
  }
  function strength(id) {
    return '<div class="gate-strength" id="' + id + 'Str" hidden aria-hidden="true">'
      + '<i></i><i></i><i></i><b></b></div>';
  }

  /* 화면을 그린 뒤 입력칸에 붙는 동작들 */
  function wire() {
    var ids = ['gId', 'gPw', 'sId', 'sName', 'sEmail', 'sPw', 'sPw2', 'uNick', 'uEmail', 'uPhone', 'uId', 'uPw', 'uPw2', 'uArea', 'cPw', 'cPw2'];
    ids.forEach(function (id) {
      var i = $(id); if (!i) return;
      i.addEventListener('input', function () { fieldErr(id, ''); });
    });
    ['gId', 'gPw'].forEach(function (id) {
      var i = $(id); if (!i) return;
      i.addEventListener('input', function () { A.touched = true; });
    });
    ['sPw', 'uPw', 'cPw'].forEach(function (id) {
      var i = $(id); if (!i) return;
      i.addEventListener('input', function () { updateStrength(id); });
    });
    onEnter('gId', function () { var p = $('gPw'); if (p) p.focus(); });
    onEnter('gPw', doLogin);
    onEnter('sPw2', doSetup);
    onEnter('uPw2', doSignup);
    onEnter('cPw2', doChange);
    var chips = document.querySelectorAll('#gateCard .chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function (ev) { ev.preventDefault(); toggleChip(this); });
    }
    var agree1 = $('uAgree1');
    if (agree1) agree1.addEventListener('change', function () {
      var box = $('gateAgree');
      if (box && this.checked) box.classList.remove('err');
    });
  }
  function onEnter(id, fn) {
    var i = $(id); if (!i) return;
    i.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault(); fn();
    });
  }
  function pwScore(v) {
    if (!v) return 0;
    var s = 0;
    if (v.length >= 8) s++;
    if (v.length >= 12) s++;
    if (/[0-9]/.test(v) && /[A-Za-z]/.test(v)) s++;
    if (/[^A-Za-z0-9]/.test(v)) s++;
    return Math.min(3, s);
  }
  function updateStrength(id) {
    var el = $(id + 'Str'), inp = $(id);
    if (!el || !inp) return;
    var s = pwScore(inp.value);
    el.hidden = !inp.value;
    el.className = 'gate-strength' + (s ? ' s' + s : '');
    var b = el.querySelector('b');
    if (b) b.textContent = s >= 3 ? '좋음' : s === 2 ? '보통' : '약함';
  }
  function toggleChip(btn) {
    var b = btn.getAttribute('data-chip');
    var at = sg.it.indexOf(b);
    if (at >= 0) sg.it.splice(at, 1);
    else if (sg.it.length >= 5) { msg('관심 브랜드는 최대 5개까지 고를 수 있습니다.'); return; }
    else sg.it.push(b);
    btn.classList.toggle('on');
    var c = $('chipCount'); if (c) c.textContent = sg.it.length + '/5';
  }
  function togglePw(btn) {
    var inp = $(btn.getAttribute('data-pw')); if (!inp) return;
    var show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
    btn.classList.toggle('on', show);
    btn.innerHTML = show ? I.eyeoff : I.eye;
    try { inp.focus(); var v = inp.value; inp.setSelectionRange(v.length, v.length); } catch (e) {}
  }
  function setBusy(on, label, busyText) {
    var b = $('gLogin'); if (!b) return;
    A.busy = !!on;
    b.disabled = !!on;
    b.setAttribute('aria-busy', on ? 'true' : 'false');
    if (on) {
      if (!b.dataset.label) b.dataset.label = label || b.textContent || '';
      b.innerHTML = '<span class="gate-spin" aria-hidden="true"></span>' + (busyText || '처리 중…');
    } else {
      b.innerHTML = '';
      b.textContent = label || b.dataset.label || '확인';
    }
  }

  /* ── 동의서 시트 ── */
  var sheetEl = null;
  function ensureSheet() {
    if (sheetEl && document.body.contains(sheetEl)) return sheetEl;
    if (!sheetEl) {
      sheetEl = document.createElement('div');
      sheetEl.id = 'gateSheet';
      sheetEl.className = 'gate-sheet';
      sheetEl.hidden = true;
      sheetEl.addEventListener('click', function (ev) {
        var t = ev.target;
        if (t && t.closest && t.closest('[data-g="sheet-close"]')) closeSheet();
      });
    }
    (gateEl() || document.body).appendChild(sheetEl);
    return sheetEl;
  }
  function openSheet(title, sub, html, confirmLabel) {
    var s = ensureSheet();
    s.innerHTML = '<div class="gate-sheet-bd" aria-hidden="true"></div>'
      + '<div class="gate-sheet-in" role="dialog" aria-modal="true" aria-labelledby="gateSheetTitle">'
      + '<div class="gate-sheet-head"><div><b id="gateSheetTitle">' + esc(title) + '</b>'
      + '<span>' + esc(sub) + '</span></div>'
      + '<button class="gate-x" type="button" data-g="sheet-close" aria-label="닫기">' + I.x + '</button></div>'
      + '<div class="gate-sheet-body">' + html + '</div>'
      + '<button class="gate-btn" type="button" data-g="sheet-close">' + esc(confirmLabel || '확인') + '</button>'
      + '</div>';
    s.hidden = false;
    var g = gateEl(); if (g) g.style.overflow = 'hidden';
    requestAnimationFrame(function () { s.classList.add('open'); });
    var x = s.querySelector('.gate-x'); if (x) { try { x.focus(); } catch (e) {} }
  }
  function closeSheet() {
    if (!sheetEl || sheetEl.hidden) return;
    sheetEl.hidden = true;
    sheetEl.classList.remove('open');
    sheetEl.innerHTML = '';
    var g = gateEl(); if (g) g.style.overflow = '';
  }

  /* ── 저장값 ── */
  function snapSignup() {
    if (($('uNick') || $('uEmail'))) {
      sg.nick = ($('uNick') || {}).value || '';
      sg.email = ($('uEmail') || {}).value || '';
      sg.phone = ($('uPhone') || {}).value || '';
      sg.id = ($('uId') || {}).value || '';
      sg.age = ($('uAge') || {}).value || '';
      sg.gen = ($('uGen') || {}).value || '';
      sg.area = ($('uArea') || {}).value || '';
      sg.c1 = $('uAgree1') ? !!$('uAgree1').checked : sg.c1;
      sg.c2 = $('uAgree2') ? !!$('uAgree2').checked : sg.c2;
    }
  }
  function hideGate() {
    document.body.classList.remove('gated');
    setTimeout(function () {
      if (document.body.classList.contains('gated')) return;   // 그사이 다시 게이트를 띄웠으면 두고 본다
      var g = $('gate'); if (g) g.style.display = 'none';
    }, 60);
    window.dispatchEvent(new Event('resize'));
  }
  function deviceName() {
    try {
      var ua = navigator.userAgent || '';
      var m = ua.match(/iPhone|iPad|Android|Macintosh|Windows/);
      return (m ? m[0] : '기기') + (navigator.maxTouchPoints > 1 ? '·터치' : '');
    } catch (e) { return '기기'; }
  }
  function saveTok(tok, remember) {
    A.tok = String(tok || '');
    A.remember = !!remember;
    try {
      localStorage.removeItem(STORE_KEY); sessionStorage.removeItem(STORE_KEY);
      if (A.tok) (remember ? localStorage : sessionStorage).setItem(STORE_KEY, A.tok);
    } catch (e) {}
  }
  function readTok() {
    try { return localStorage.getItem(STORE_KEY) || sessionStorage.getItem(STORE_KEY) || ''; } catch (e) { return ''; }
  }
  function clearTok() {
    A.tok = '';
    try { localStorage.removeItem(STORE_KEY); sessionStorage.removeItem(STORE_KEY); } catch (e) {}
  }
  function welcomeSeen() {
    try { return localStorage.getItem(WELCOME_KEY) === '1'; } catch (e) { return true; }
  }
  function markWelcome() {
    try { localStorage.setItem(WELCOME_KEY, '1'); } catch (e) {}
  }
  /* 게이트가 떠 있는 동안 상태바 색을 딥그린으로(아이폰 PWA), 로그인하면 원래대로 */
  var themeOrig = null;
  function gateTheme(on) {
    try {
      var m = document.querySelector('meta[name="theme-color"]');
      if (!m) return;
      if (themeOrig === null) themeOrig = m.getAttribute('content') || '';
      m.setAttribute('content', on ? '#0B3B2E' : themeOrig);
    } catch (e) {}
  }

  /* ── 화면들 ── */
  function viewLoading() {
    setMode('loading');
    body('<div class="gate-skel" role="status" aria-live="polite">'
      + '<div class="gate-sk h1"></div><div class="gate-sk h2"></div>'
      + '<div class="gate-sk lb"></div><div class="gate-sk f"></div>'
      + '<div class="gate-sk lb"></div><div class="gate-sk f"></div>'
      + '<div class="gate-sk b"></div>'
      + '<p class="cap"><span class="gate-spin dark" aria-hidden="true"></span>앱을 여는 중… 확인되면 바로 열립니다</p></div>');
  }

  function viewWelcome() {
    setMode('welcome');
    var hasAdmin = A.hasAdmin !== false;
    body('<p class="gate-eyebrow">FRANCHISE CAFE PRICE</p>'
      + '<h1 class="gate-title">내 주변 카페,<br>한 잔 <em>가격</em>부터<br>비교하고 가요.</h1>'
      + '<p class="gate-lede">같은 브랜드라도 매장마다 가격이 다릅니다. 지금 있는 곳 주변 매장의 실제 판매가를 지도에서 바로 비교해 보세요.</p>'
      + '<ul class="gate-feats">'
      + '<li><span class="ic" aria-hidden="true">' + I.map + '</span><div><b>매장 단위 실제 가격</b>'
      + '<span>브랜드 평균이 아니라 그 매장의 가격으로</span></div></li>'
      + '<li><span class="ic" aria-hidden="true">' + I.sort + '</span><div><b>거리순·가격순 정렬</b>'
      + '<span>지금 갈 곳을 바로 고를 수 있게</span></div></li>'
      + '<li><span class="ic" aria-hidden="true">' + I.filter + '</span><div><b>지역·브랜드로 좁혀 보기</b>'
      + '<span>전국 매장 중 내 주변부터</span></div></li>'
      + '</ul>'
      + '<button class="gate-btn" type="button" data-g="start">' + (hasAdmin ? '시작하기' : '관리자 계정 만들기') + '</button>'
      + (hasAdmin ? '<button class="gate-btn ghost" type="button" data-g="signup">회원 가입</button>' : '')
      + '<p class="gate-fine">' + (hasAdmin
        ? '승인된 계정만 사용할 수 있습니다 · 가입은 관리자가 승인합니다'
        : '아직 관리자 계정이 없습니다. 첫 계정을 만들면 직원 가입을 승인할 수 있습니다.') + '</p>');
    markWelcome();
  }

  function viewLogin() {
    setMode('login');
    body('<div class="gate-h"><b>로그인</b><span>아이디와 비밀번호로 들어가 주세요.</span></div>'
      + field({ id: 'gId', label: '아이디', type: 'text', ac: 'username', ph: '아이디', icon: I.user, hint: 'next' })
      + field({ id: 'gPw', label: '비밀번호', type: 'password', ac: 'current-password', ph: '비밀번호', icon: I.lock, toggle: true, hint: 'go' })
      + '<label class="gate-rem"><input id="gRem" type="checkbox"' + (A.remember === false ? '' : ' checked') + '>'
      + '<span>이 기기에서 기억하기 <i>(14일)</i></span></label>'
      + '<div class="gate-msg" id="gMsg" role="alert" aria-live="assertive" hidden></div>'
      + '<button class="gate-btn" id="gLogin" type="button">로그인</button>'
      + '<div class="gate-links"><button type="button" data-g="signup">회원 가입</button>'
      + '<span class="sep" aria-hidden="true"></span><button type="button" data-g="findpw">비밀번호를 잊었어요</button></div>');
  }

  function viewSetup() {
    setMode('setup');
    body('<div class="gate-h"><b>관리자 계정 만들기</b><span>커피값의 첫 계정입니다. 관리자가 아직 없을 때만 나타납니다.</span></div>'
      + '<div class="gate-note top">이 계정이 직원 가입을 승인하고 매장 가격을 고칩니다. 한 번만 만들면 됩니다.</div>'
      + field({ id: 'sId', label: '아이디', type: 'text', ac: 'username', ph: '아이디', icon: I.user, value: 'admin' })
      + field({ id: 'sName', label: '이름', type: 'text', ph: '동환', icon: I.user, value: '동환', cap: 'words', spell: false })
      + field({ id: 'sEmail', label: '이메일 (선택)', type: 'email', ac: 'email', im: 'email', ph: 'name@example.com', icon: I.mail, opt: true, help: '비밀번호를 잊었을 때 찾는 데 씁니다. 나중에 넣어도 됩니다.' })
      + field({ id: 'sPw', label: '비밀번호 (8자 이상)', type: 'password', ac: 'new-password', ph: '8자 이상', icon: I.lock, toggle: true })
      + strength('sPw')
      + field({ id: 'sPw2', label: '비밀번호 확인', type: 'password', ac: 'new-password', ph: '한 번 더', icon: I.lock, toggle: true, hint: 'go' })
      + '<div class="gate-msg" id="gMsg" role="alert" aria-live="assertive" hidden></div>'
      + '<button class="gate-btn" id="gLogin" type="button">관리자로 시작하기</button>'
      + '<div class="gate-note">이 암호는 서버에 <b>암호화(해시)로만</b> 저장됩니다. 자비스도 볼 수 없습니다. '
      + '관리자 계정은 이 하나뿐이고, 회원 가입 승인은 이 계정으로만 할 수 있습니다.</div>');
  }

  function viewSignup() {
    setMode('signup');
    var ageOpts = '<option value=""' + (sg.age ? '' : ' selected') + '>선택 안 함</option>'
      + ['10대', '20대', '30대', '40대', '50대', '60대 이상'].map(function (a) {
          return '<option value="' + a + '"' + (sg.age === a ? ' selected' : '') + '>' + a + '</option>';
        }).join('');
    var genOpts = '<option value=""' + (sg.gen ? '' : ' selected') + '>선택 안 함</option>'
      + ['여성', '남성'].map(function (a) {
          return '<option value="' + a + '"' + (sg.gen === a ? ' selected' : '') + '>' + a + '</option>';
        }).join('');
    body('<div class="gate-h"><b>회원 가입</b><span>가입 신청 뒤 관리자 승인이 있어야 열립니다.</span></div>'
      + '<div class="gate-sec"><b>필수 정보</b><span>6개</span></div>'
      + field({ id: 'uNick', label: '닉네임', type: 'text', ac: 'nickname', ph: '2~12자', icon: I.user, value: sg.nick, max: 12, help: '앱에서 보여지는 이름입니다.' })
      + field({ id: 'uEmail', label: '이메일', type: 'email', ac: 'email', im: 'email', ph: 'name@example.com', icon: I.mail, value: sg.email, help: '비밀번호를 잊었을 때 찾는 데 씁니다.' })
      + field({ id: 'uPhone', label: '휴대폰 번호', type: 'tel', ac: 'tel', im: 'numeric', ph: '010-0000-0000', icon: I.phone, value: sg.phone, help: '본인 확인과 중복 가입 방지에만 쓰고, 다른 사람에게 보이지 않습니다.' })
      + field({ id: 'uId', label: '아이디', type: 'text', ac: 'username', ph: '영문·숫자 3~20자', icon: I.idcard, value: sg.id, help: '로그인할 때 쓰는 이름입니다.' })
      + field({ id: 'uPw', label: '비밀번호', type: 'password', ac: 'new-password', ph: '8자 이상', icon: I.lock, toggle: true })
      + strength('uPw')
      + field({ id: 'uPw2', label: '비밀번호 확인', type: 'password', ac: 'new-password', ph: '한 번 더', icon: I.lock, toggle: true, hint: 'go' })
      + '<div class="gate-sec"><b>선택 정보</b><span>넣지 않아도 가입할 수 있습니다</span></div>'
      + selectField('uAge', '연령대', ageOpts)
      + selectField('uGen', '성별', genOpts)
      + '<div class="gate-f"><div class="gate-fh"><label>관심 브랜드</label>'
      + '<span class="gate-chipcount" id="chipCount">' + sg.it.length + '/5</span></div>'
      + '<div class="gate-chips">'
      + SIGNUP_BRANDS.map(function (b) {
          return '<button type="button" class="chip' + (sg.it.indexOf(b) >= 0 ? ' on' : '') + '" data-chip="' + esc(b) + '">' + esc(b) + '</button>';
        }).join('')
      + '</div><p class="gate-help">최대 5개까지 고를 수 있습니다.</p></div>'
      + field({ id: 'uArea', label: '자주 가는 지역', type: 'text', ph: '예: 부천 옥길동', icon: I.map, value: sg.area, max: 20, opt: true })
      + '<div class="gate-agree" id="gateAgree"><div class="gate-agree-h"><b>약관 동의</b><span>필수 1 · 선택 1</span></div>'
      + '<div class="gate-chkrow"><label class="gate-chk"><input id="uAgree1" type="checkbox"' + (sg.c1 ? ' checked' : '') + '>'
      + '<span><b>[필수]</b> 개인정보 수집·이용 동의</span></label>'
      + '<button type="button" class="gate-link" data-g="doc" data-doc="privacy">보기</button></div>'
      + '<div class="gate-chkrow"><label class="gate-chk"><input id="uAgree2" type="checkbox"' + (sg.c2 ? ' checked' : '') + '>'
      + '<span><b class="opt">[선택]</b> 마케팅 정보 수신 동의</span></label>'
      + '<button type="button" class="gate-link" data-g="doc" data-doc="marketing">보기</button></div>'
      + '</div>'
      + '<div class="gate-msg" id="gMsg" role="alert" aria-live="assertive" hidden></div>'
      + '<button class="gate-btn" id="gLogin" type="button">가입 신청</button>'
      + '<button class="gate-back" type="button" data-g="login">' + I.back + ' 로그인으로</button>'
      + '<div class="gate-note">필수 항목은 닉네임·이메일·휴대폰·아이디·비밀번호입니다. '
      + '주민등록번호는 받지 않으며, 휴대폰 번호는 <b>중복 가입을 막는 데만</b> 씁니다. '
      + '탈퇴하면 바로 파기합니다(결제·문의 기록만 법정 기간 보관).</div>');
  }

  /* 동의서·처리방침 — 실제 사업자 정보는 ○○ (동환 님이 채울 자리) */
  var DOCS = {
    privacy: {
      title: '개인정보 수집·이용 동의',
      sub: '필수 동의 항목 · 시행 2026-12-05',
      html: '<table class="gate-tbl"><thead><tr><th>항목</th><th>목적</th><th>보유 기간</th></tr></thead><tbody>'
        + '<tr><td>아이디, 비밀번호</td><td>회원 식별·로그인</td><td>탈퇴 시 즉시 파기</td></tr>'
        + '<tr><td>이메일</td><td>비밀번호 재설정 안내</td><td>탈퇴 시 즉시 파기</td></tr>'
        + '<tr><td>휴대폰 번호</td><td>본인 확인, 중복 가입 방지</td><td>탈퇴 시 즉시 파기</td></tr>'
        + '<tr><td>닉네임</td><td>앱에서 보이는 이름</td><td>탈퇴 시 즉시 파기</td></tr>'
        + '<tr><td>연령대·성별·관심 브랜드·자주 가는 지역 <b>(선택)</b></td><td>통계·관심사 기반 안내</td>'
        + '<td>탈퇴 시 즉시 파기</td></tr>'
        + '</tbody></table>'
        + '<div class="gate-doc"><p>· 주민등록번호·여권번호·운전면허번호는 수집하지 않습니다.</p>'
        + '<p>· 필수 항목 동의를 거부할 수 있으나, 그 경우 가입할 수 없습니다. 선택 항목·마케팅 동의는 거부해도 가입에 영향이 없습니다.</p>'
        + '<p>· 결제·환불 기록과 소비자 불만·분쟁 처리 기록은 관계 법령(전자상거래법)에 따라 일정 기간 보관합니다(결제 기능은 현재 없습니다).</p>'
        + '<p>· 위탁·보관: 계정·데이터 저장은 Google Apps Script, 화면 제공은 GitHub Pages를 씁니다.</p>'
        + '<p class="gate-docfoot">사업자: ○○ · 대표: ○○ · 사업자등록번호: ○○ · 주소: ○○ · 개인정보 보호책임자: ○○ · 문의: ○○</p></div>'
    },
    marketing: {
      title: '마케팅 정보 수신 동의 (선택)',
      sub: '동의하지 않아도 가입·이용에 아무 영향이 없습니다',
      html: '<table class="gate-tbl"><thead><tr><th>보내는 것</th><th>방법</th><th>보유</th></tr></thead><tbody>'
        + '<tr><td>새 기능·이벤트·가격 소식</td><td>앱 알림, 가입할 때 적은 이메일</td><td>동의를 철회할 때까지</td></tr>'
        + '</tbody></table>'
        + '<div class="gate-doc"><p>· 동의는 언제든지 철회할 수 있습니다. 앱의 <b>내 계정</b>에서 해제하거나 관리자에게 알려 주세요.</p>'
        + '<p>· 광고성 정보는 밤 9시부터 다음 날 오전 8시까지 보내지 않습니다(정보통신망법).</p>'
        + '<p class="gate-docfoot">문의: ○○</p></div>'
    }
  };
  function openDoc(kind) {
    var d = DOCS[kind] || DOCS.privacy;
    openSheet(d.title, d.sub, d.html, '확인');
  }

  function viewPending(id) {
    setMode('pending');
    body('<div class="gate-h"><b>가입 신청 완료</b><span>관리자가 승인하면 로그인할 수 있습니다.</span></div>'
      + '<div class="gate-status"><div class="ic" aria-hidden="true">' + I.clock + '</div>'
      + '<b>지금은 승인을 기다리는 중입니다</b>'
      + '<p>승인 전에는 앱 자료가 열리지 않습니다.<br>관리자에게 이름과 아이디를 알려 주세요.</p>'
      + (id ? '<span class="gate-idline">내 아이디 <code>' + esc(id) + '</code></span>' : '')
      + '</div>'
      + '<ol class="gate-steps">'
      + '<li class="done"><span class="n" aria-hidden="true">' + I.check + '</span><div class="tx"><b>신청 접수</b>'
      + '<span>가입 신청이 서버에 저장되었습니다</span></div></li>'
      + '<li class="now"><span class="n">2</span><div class="tx"><b>관리자 승인 대기</b>'
      + '<span>관리자가 확인하면 승인됩니다</span></div></li>'
      + '<li><span class="n">3</span><div class="tx"><b>로그인</b>'
      + '<span>승인된 뒤 같은 아이디로 들어옵니다</span></div></li>'
      + '</ol>'
      + '<button class="gate-btn" type="button" data-g="login">로그인 화면으로</button>');
  }

  function viewFindPw() {
    setMode('findpw');
    body('<div class="gate-h"><b>비밀번호를 잊었어요</b><span>관리자가 임시 비밀번호를 만들어 줄 수 있습니다.</span></div>'
      + '<ol class="gate-steps">'
      + '<li class="now"><span class="n">1</span><div class="tx"><b>관리자에게 알려 주세요</b>'
      + '<span>가입할 때 적은 이름과 아이디를 말하면 찾기 쉽습니다</span></div></li>'
      + '<li><span class="n">2</span><div class="tx"><b>임시 비밀번호 받기</b>'
      + '<span>관리자가 [비밀번호 초기화]를 누르면 8자리 임시 번호가 한 번 보입니다</span></div></li>'
      + '<li><span class="n">3</span><div class="tx"><b>본인 비밀번호로 바꾸기</b>'
      + '<span>임시 번호로 로그인하면 바로 바꾸는 화면이 뜹니다</span></div></li>'
      + '</ol>'
      + '<div class="gate-note">비밀번호는 암호화(해시)되어 저장되므로 <b>관리자도 원래 비밀번호를 볼 수 없습니다.</b> '
      + '그래서 새로 만들어 드리는 방식입니다.</div>'
      + '<button class="gate-btn" type="button" data-g="login">로그인 화면으로</button>');
  }

  function viewChange() {
    setMode('change');
    var who = (A.user && A.user.id)
      ? '<span class="gate-idline">아이디 <code>' + esc(A.user.id) + '</code></span>' : '';
    body('<div class="gate-h"><b>비밀번호 바꾸기</b><span>임시 비밀번호로 들어왔습니다. 본인 비밀번호로 바꿔 주세요.</span></div>'
      + who
      + field({ id: 'cPw', label: '새 비밀번호', type: 'password', ac: 'new-password', ph: '8자 이상', icon: I.lock, toggle: true })
      + strength('cPw')
      + field({ id: 'cPw2', label: '새 비밀번호 확인', type: 'password', ac: 'new-password', ph: '한 번 더', icon: I.lock, toggle: true, hint: 'go' })
      + '<div class="gate-msg" id="gMsg" role="alert" aria-live="assertive" hidden></div>'
      + '<button class="gate-btn" id="gLogin" type="button">바꾸고 시작하기</button>'
      + '<div class="gate-note">바꾸면 이 기기에서는 그대로 이어서 쓸 수 있습니다. 다른 기기에서는 새 비밀번호로 로그인해 주세요.</div>');
  }

  /* ── 열쇠 풀기(데이터 복호화) ── */
  function unlock(keyB64) {
    if (!window.CafeSecure || !window.CafeSecure.isSecure || !window.CafeSecure.isSecure()) {
      A.key = keyB64 || '';
      return Promise.resolve();
    }
    if (!keyB64) return Promise.reject(new Error('데이터 열쇠를 받지 못했습니다.'));
    return window.CafeSecure.unlock(keyB64).then(function () { A.key = keyB64; });
  }

  function done(user) {
    A.user = user || null;
    A.ready = true;
    gateTheme(false);
    hideGate();
    note('');
    try {
      window.dispatchEvent(new CustomEvent('cafe-auth', { detail: { user: A.user } }));
    } catch (e) {}
    applyChrome();
    if (A.readyResolve) A.readyResolve(A.user);
  }
  function applyChrome() {
    var btn = document.getElementById('adminBtn');
    if (!btn) return;
    btn.setAttribute('aria-label', A.user && A.user.role === 'admin' ? '관리자 — 직원 관리·가격' : '내 계정');
    if (A.user && A.user.role === 'admin') {
      rpc('adminUsers').then(function (r) {
        if (!r || !r.ok) return;
        var n = (r.pending || []).length;
        if (!n) return;
        var dot = document.createElement('i');
        dot.className = 'dotbadge';
        btn.appendChild(dot);
      }).catch(function () {});
    }
  }

  /* ── 동작 ── */
  function doLogin() {
    if (A.busy) return;
    var idEl = $('gId'), pwEl = $('gPw');
    if (!idEl || !pwEl) return;
    var vseq = A.viewSeq;
    var id = idEl.value.trim();
    var pw = pwEl.value;
    var rem = $('gRem') ? !!$('gRem').checked : true;
    clearErrs(['gId', 'gPw']); msg('');
    var bad = false;
    if (!id) { fieldErr('gId', '아이디를 넣어 주세요.'); bad = true; }
    if (!pw) { fieldErr('gPw', '비밀번호를 넣어 주세요.'); bad = true; }
    if (bad) { focusFirst(!id ? ['gId', 'gPw'] : ['gPw']); return; }
    setBusy(true, '로그인', '로그인 중…');
    rpc('authLogin', id, pw, rem, deviceName()).then(function (r) {
      if (!r || r.ok !== true) {
        if (vseq !== A.viewSeq) return;             // 그사이 다른 화면으로 갔으면 조용히 지나간다
        setBusy(false, '로그인');
        if (r && r.pending) { viewPending(id); return; }
        msg((r && r.error) || '로그인하지 못했습니다.');
        return;
      }
      saveTok(r.token, rem);
      if (r.mustChange) { if (vseq !== A.viewSeq) return; A.user = r.user || A.user; setBusy(false, '로그인'); viewChange(); return; }
      unlock(r.key).then(function () { done(r.user); }).catch(function (e) {
        if (vseq !== A.viewSeq) return;
        setBusy(false, '로그인');
        msg(e.message || '데이터 열쇠를 받지 못했습니다.');
      });
    }).catch(function (e) {
      if (vseq !== A.viewSeq) return;
      setBusy(false, '로그인');
      msg(netMsg(e), false, doLogin);
    });
  }

  function doSetup() {
    if (A.busy) return;
    var vseq = A.viewSeq;
    var id = (($('sId') || {}).value || '').trim();
    var name = (($('sName') || {}).value || '').trim();
    var email = (($('sEmail') || {}).value || '').trim();
    var pw = ($('sPw') || {}).value || '';
    var pw2 = ($('sPw2') || {}).value || '';
    clearErrs(['sId', 'sName', 'sEmail', 'sPw', 'sPw2']); msg('');
    var bad = [];
    if (!id) { fieldErr('sId', '아이디를 넣어 주세요.'); bad.push('sId'); }
    if (pw.length < 8) { fieldErr('sPw', '비밀번호는 8자 이상으로 정해 주세요.'); bad.push('sPw'); }
    if (!pw2) { fieldErr('sPw2', '비밀번호를 한 번 더 적어 주세요.'); bad.push('sPw2'); }
    else if (pw !== pw2) { fieldErr('sPw2', '비밀번호 두 개가 서로 다릅니다.'); bad.push('sPw2'); }
    if (email && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) { fieldErr('sEmail', '이메일 형식을 확인해 주세요.'); bad.push('sEmail'); }
    if (bad.length) { focusFirst(bad); return; }
    setBusy(true, '관리자로 시작하기', '시작하는 중…');
    rpc('authSetup', id, name, pw, deviceName(),
        { email: email, nickname: name, ver: CONSENT_VER }).then(function (r) {
      if (!r || r.ok !== true) {
        if (vseq !== A.viewSeq) return;
        setBusy(false, '관리자로 시작하기');
        msg((r && r.error) || '설정하지 못했습니다.');
        return;
      }
      saveTok(r.token, true);
      unlock(r.key).then(function () { done(r.user); }).catch(function (e) {
        if (vseq !== A.viewSeq) return;
        setBusy(false, '관리자로 시작하기');
        msg(e.message || '데이터 열쇠를 받지 못했습니다.');
      });
    }).catch(function (e) {
      if (vseq !== A.viewSeq) return;
      setBusy(false, '관리자로 시작하기');
      msg(netMsg(e), false, doSetup);
    });
  }

  function doSignup() {
    if (A.busy) return;
    var vseq = A.viewSeq;
    snapSignup();
    var nick = String(sg.nick || '').trim();
    var email = String(sg.email || '').trim();
    var phone = String(sg.phone || '').trim();
    var id = String(sg.id || '').trim();
    var pw = ($('uPw') || {}).value || '';
    var pw2 = ($('uPw2') || {}).value || '';
    var ids = ['uNick', 'uEmail', 'uPhone', 'uId', 'uPw', 'uPw2'];
    clearErrs(ids); msg('');
    var agree = $('gateAgree'); if (agree) agree.classList.remove('err');
    var bad = [];
    if (nick.length < 2 || nick.length > 12) { fieldErr('uNick', '닉네임을 2~12자로 정해 주세요.'); bad.push('uNick'); }
    else if (/[<>\[\]{}\\\/|]/.test(nick) || /관리자|admin|운영자|커피값/i.test(nick)) {
      fieldErr('uNick', '닉네임에 쓸 수 없는 말이 들어 있습니다.'); bad.push('uNick');
    }
    if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) {
      fieldErr('uEmail', '이메일 주소를 정확히 적어 주세요.'); bad.push('uEmail');
    }
    var digits = phone.replace(/[^0-9]/g, '');
    if (!digits) { fieldErr('uPhone', '휴대폰 번호를 적어 주세요.'); bad.push('uPhone'); }
    else if (!/^01[016789][0-9]{7,8}$/.test(digits)) {
      fieldErr('uPhone', '휴대폰 번호를 정확히 적어 주세요.'); bad.push('uPhone');
    }
    if (!/^[A-Za-z0-9_.@-]{3,20}$/.test(id)) {
      fieldErr('uId', '아이디는 영문·숫자 3~20자로 정해 주세요.'); bad.push('uId');
    }
    if (pw.length < 8) { fieldErr('uPw', '비밀번호는 8자 이상으로 정해 주세요.'); bad.push('uPw'); }
    if (!pw2) { fieldErr('uPw2', '비밀번호를 한 번 더 적어 주세요.'); bad.push('uPw2'); }
    else if (pw !== pw2) { fieldErr('uPw2', '비밀번호 두 개가 서로 다릅니다.'); bad.push('uPw2'); }
    var needAgree = !$('uAgree1') || !$('uAgree1').checked;
    if (bad.length) { focusFirst(bad); return; }
    if (needAgree) {
      if (agree) agree.classList.add('err');
      msg('필수 동의(개인정보 수집·이용)에 체크해 주세요.');
      try { $('uAgree1').focus(); (agree || $('uAgree1')).scrollIntoView({ block: 'center' }); } catch (e) {}
      return;
    }
    setBusy(true, '가입 신청', '신청 중…');
    rpc('authSignup', {
      id: id, nickname: nick, email: email, phone: phone, password: pw,
      ageBand: sg.age || '', gender: sg.gen || '', interests: sg.it.slice(0), area: sg.area || '',
      consent: { required: true, marketing: !!(sg.c2), ver: CONSENT_VER }
    }).then(function (r) {
      if (!r || r.ok !== true) {
        if (vseq !== A.viewSeq) return;
        setBusy(false, '가입 신청');
        msg((r && r.error) || '가입하지 못했습니다.');
        if (r && r.consent && agree) agree.classList.add('err');
        return;
      }
      sg = { nick: '', email: '', phone: '', id: '', age: '', gen: '', it: [], area: '', c1: false, c2: false };
      if (vseq !== A.viewSeq) return;
      viewPending(id);
    }).catch(function (e) {
      if (vseq !== A.viewSeq) return;
      setBusy(false, '가입 신청');
      msg(netMsg(e), false, doSignup);
    });
  }

  function doChange() {
    if (A.busy) return;
    var vseq = A.viewSeq;
    var pw = ($('cPw') || {}).value || '';
    var pw2 = ($('cPw2') || {}).value || '';
    clearErrs(['cPw', 'cPw2']); msg('');
    var bad = [];
    if (pw.length < 8) { fieldErr('cPw', '새 비밀번호는 8자 이상으로 정해 주세요.'); bad.push('cPw'); }
    if (!pw2) { fieldErr('cPw2', '새 비밀번호를 한 번 더 적어 주세요.'); bad.push('cPw2'); }
    else if (pw !== pw2) { fieldErr('cPw2', '두 개가 서로 다릅니다.'); bad.push('cPw2'); }
    if (bad.length) { focusFirst(bad); return; }
    setBusy(true, '바꾸고 시작하기', '바꾸는 중…');
    rpc('authChangePass', '', pw).then(function (r) {
      if (!r || r.ok !== true) {
        if (vseq !== A.viewSeq) return;
        setBusy(false, '바꾸고 시작하기');
        msg((r && r.error) || '바꾸지 못했습니다.');
        return;
      }
      saveTok(r.token, A.remember);
      unlock(r.key).then(function () { done(r.user); }).catch(function (e) {
        if (vseq !== A.viewSeq) return;
        setBusy(false, '바꾸고 시작하기');
        msg(e.message || '데이터 열쇠를 받지 못했습니다.');
      });
    }).catch(function (e) {
      if (vseq !== A.viewSeq) return;
      setBusy(false, '바꾸고 시작하기');
      msg(netMsg(e), false, doChange);
    });
  }

  /* ── 클릭·키 처리 ── */
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var pwBtn = t.closest('.pw-tog');
    if (pwBtn) { ev.preventDefault(); togglePw(pwBtn); return; }
    if (t.closest('#gLogin')) {
      var mode = document.body.getAttribute('data-gate-mode') || 'login';
      if (mode === 'setup') doSetup();
      else if (mode === 'signup') doSignup();
      else if (mode === 'change') doChange();
      else doLogin();
      return;
    }
    var g = t.closest('[data-g]');
    if (!g) return;
    var v = g.getAttribute('data-g');
    if (v === 'doc') { openDoc(g.getAttribute('data-doc')); return; }
    if (v === 'sheet-close') { closeSheet(); return; }
    if (v === 'start') {
      markWelcome();
      if (A.hasAdmin === null) { viewLoading(); bootCheck(); return; }   // 서버 확인 전에 눌렀으면 확인 후 이어 간다
      if (A.hasAdmin === false) viewSetup(); else viewLogin();
      return;
    }
    if (v === 'login') viewLogin();
    else if (v === 'signup') viewSignup();
    else if (v === 'findpw') viewFindPw();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && sheetEl && !sheetEl.hidden) closeSheet();
  });
  /* 키보드가 올라오면 포커스한 칸이 가운데로 오게 (아이폰 사파리) */
  document.addEventListener('focusin', function (ev) {
    var t = ev.target;
    if (!t || !/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName || '')) return;
    if (!t.closest || !t.closest('#gate')) return;
    setTimeout(function () {
      var box = t.closest('.gate-f') || t;
      try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    }, 320);
  });
  /* 아이폰 사파리: 키보드가 올라와도 아래 버튼이 가려지지 않게 높이를 보정한다 */
  (function () {
    var vv = window.visualViewport;
    if (!vv) return;
    function apply() {
      var g = gateEl(); if (!g) return;
      var kb = Math.max(0, (window.innerHeight || 0) - vv.height - (vv.offsetTop || 0));
      g.style.setProperty('--g-gkb', (kb > 80 ? Math.round(kb) : 0) + 'px');
    }
    try { vv.addEventListener('resize', apply); vv.addEventListener('scroll', apply); } catch (e) {}
  })();

  A.logout = function () {
    var tok = A.tok;
    clearTok();
    try { if (window.CafeSecure && window.CafeSecure.lock) window.CafeSecure.lock(); } catch (e) {}
    (tok ? raw('authLogout', [tok]) : Promise.resolve()).catch(function () {}).then(function () {
      location.reload();
    });
  };
  A.refresh = function () {
    return rpc('authMe').then(function (r) {
      if (r && r.ok) { A.user = r.user; return r.user; }
      return null;
    });
  };
  /** 내 정보 보완 — 이메일·닉네임·선택항목·동의 갱신(옛 계정도 여기서 채운다). */
  A.profileUpdate = function (p) {
    return rpc('authProfileUpdate', p).then(function (r) {
      if (r && r.ok) { A.user = r.user; applyChrome(); }
      return r;
    });
  };

  /* ── 시작 ── */
  A.readyPromise = new Promise(function (res) { A.readyResolve = res; });

  /* 화면 전체를 덮지 않는 작은 상태 표시(연결 다시 시도 중) */
  function note(t) {
    var n = $('authNote');
    if (!n) {
      n = document.createElement('div');
      n.id = 'authNote';
      n.style.cssText = 'position:fixed;left:50%;top:calc(8px + env(safe-area-inset-top));transform:translateX(-50%);'
        + 'z-index:9500;background:rgba(11,59,46,.9);color:#fff;font-size:11.5px;font-weight:700;'
        + 'letter-spacing:-.2px;padding:5px 11px;border-radius:999px;pointer-events:none;white-space:nowrap;'
        + 'box-shadow:0 3px 10px rgba(0,0,0,.18);transition:opacity .25s';
      document.body.appendChild(n);
    }
    n.textContent = t || '';
    n.style.opacity = t ? '1' : '0';
  }
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function withTimeout(p, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('연결 지연')); }, ms);
      p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  /* 일시 오류(네트워크·타임아웃·JSONP 실패)는 조용히 다시 시도 — 토큰은 건드리지 않는다. */
  function bootCall(fn, args) {
    var waits = [600, 1500, 3000];
    var i = 0;
    function attempt() {
      return withTimeout(raw(fn, args || []), 8000).catch(function (e) {
        if (i >= waits.length) throw e;
        note('연결 다시 시도 중…');
        return delay(waits[i++]).then(attempt);
      });
    }
    return attempt();
  }
  function showGate() {
    try { document.documentElement.removeAttribute('data-hastok'); } catch (e) {}
    document.body.classList.add('gated');
    var g = $('gate'); if (g) g.style.display = 'block';
    gateTheme(true);
  }
  /* 서버가 명시적으로 '세션 무효'라고 답했을 때만 — 그때만 로그인 화면으로 */
  function expireSession() {
    clearTok();
    showGate();
    viewLogin();
    msg('세션이 만료되었습니다 — 다시 로그인해 주세요.');
  }
  /* 토큰이 있을 때: 게이트를 띄우지 않고 앱 화면을 바로 보여 준 뒤, 세션 확인은 뒤에서(동시에) */
  function restoreSession(tok) {
    var slow = setTimeout(function () { note('연결 다시 시도 중…'); }, 2500);
    Promise.all([bootCall('authMe', [tok]), bootCall('authKey', [tok])]).then(function (rs) {
      clearTimeout(slow); note('');
      var me = rs[0], kr = rs[1];
      if (me && me.ok === true && kr && kr.ok === true) {
        A.user = me.user;
        if (me.mustChange) { A.user = me.user || A.user; showGate(); viewChange(); return; }
        unlock(kr.key).then(function () { done(me.user); }).catch(function (e) {
          showGate(); viewLogin();
          msg(e.message || '데이터 열쇠를 받지 못했습니다.');
        });
        return;
      }
      expireSession();          // 서버가 명시적으로 거부(ok:false, auth:'login')
    }).catch(function () {
      clearTimeout(slow);
      note('연결이 안 되어 잠시 뒤 다시 확인합니다');
      setTimeout(function () { note(''); }, 4000);
      setTimeout(function () { restoreSession(tok); }, 15000);   // 토큰은 그대로 두고 조용히 재시도
    });
  }

  /* 관리자가 있는지 확인하고 첫 화면을 고른다. (실패하면 로그인 + 다시 시도) */
  function bootCheck() {
    var slow = setTimeout(function () {
      var mode = document.body.getAttribute('data-gate-mode');
      if (!A.touched && (mode === 'login' || !mode)) viewLoading();
    }, 2600);
    rpc('authState').then(function (st) {
      clearTimeout(slow);
      A.hasAdmin = !(st && st.hasAdmin === false);
      var mode = document.body.getAttribute('data-gate-mode') || '';
      /* 사용자가 이미 다른 화면(가입·설정 등)으로 가 있으면 화면을 바꾸지 않는다 */
      if (mode && mode !== 'login' && mode !== 'welcome' && mode !== 'loading') return;
      if (!welcomeSeen()) { viewWelcome(); return; }   // 첫 방문 — 앱 소개(관리자가 없으면 첫 계정 만들기로 이어진다)
      if (A.hasAdmin === false) { viewSetup(); return; }
      if (A.touched && ($('gId') || $('gPw'))) {          // 이미 로그인 칸에 입력 중이면 화면을 바꾸지 않는다
        setMode('login');
        return;
      }
      viewLogin();
    }).catch(function (e) {
      clearTimeout(slow);
      viewLogin();
      msg(netMsg(e), false, bootCheck);
    });
  }

  function boot() {
    createBridge();
    var saved = readTok();
    if (saved) {                     // 이미 로그인한 사람 — 로딩·로그인 화면을 한 번도 보지 않는다
      A.tok = saved;
      hideGate();
      restoreSession(saved);
      return;
    }
    gateTheme(true);
    wire();          // 첫 페인트의 로그인 칸도 바로 쓸 수 있게(서버 확인 전)
    bootCheck();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
