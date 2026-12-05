/* 커피값 — 보안 게이트 (배포본 전용)
 *
 * ① 첫 화면에서 비밀번호를 받아 PBKDF2(SHA-256)로 AES-GCM 키를 만든다.
 * ② window.fetch 를 가로채 'data/*.json' 요청을 암호문(enc/<sha256(경로)>.bin)에서 풀어 돌려준다.
 * ③ 복호화한 내용은 메모리에만 둔다 — localStorage·sessionStorage·서비스워커·파일에 평문을 남기지 않는다.
 *
 * 이 파일에는 비밀번호도 키도 없다. salt·반복수는 meta.json(공개해도 되는 값)에서 읽는다.
 * 데이터 파일 이름은 경로의 SHA-256 앞 32자라서, 저장소를 봐도 어떤 지역·브랜드가 있는지 드러나지 않는다.
 */
(function () {
  'use strict';

  var BASE = location.pathname.replace(/[^/]*$/, '');           // 예: /preview/s/8f3a2c9d1e/
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  var state = { key: null, meta: null };
  var memo = new Map();
  var MEMO_LIMIT = 400 * 1024;                                  // 이보다 큰 파일(전국 검색 인덱스)은 외우지 않는다
  var readyResolve;
  var ready = new Promise(function (res) { readyResolve = res; });
  var te = new TextEncoder();

  /* ── 바이트 도우미 ── */
  var HEX = [];
  for (var i = 0; i < 256; i++) HEX.push(('0' + i.toString(16)).slice(-2));
  function hex(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += HEX[b[i]];
    return s;
  }
  function b64ToBytes(s) {
    var bin = atob(s), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function canon(urlStr) {
    var u;
    try { u = new URL(urlStr, location.href); } catch (e) { return null; }
    if (u.origin !== location.origin) return null;
    var p;
    try { p = decodeURIComponent(u.pathname); } catch (e) { return null; }
    if (p.indexOf(BASE) !== 0) return null;
    return p.slice(BASE.length);
  }

  /* ── meta.json(공개) ── */
  function loadMeta() {
    if (state.meta) return Promise.resolve(state.meta);
    return realFetch(BASE + 'meta.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('meta'); return r.json(); })
      .then(function (m) {
        state.meta = {
          salt: m.salt,
          iterations: m.iterations || (m.kdf && m.kdf.iterations) || 310000
        };
        return state.meta;
      });
  }

  /* ── 키 유도 ── */
  function deriveKey(pw, meta) {
    return crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: b64ToBytes(meta.salt), iterations: meta.iterations, hash: 'SHA-256' },
          base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      });
  }

  /* ── 복호화 ── */
  function inflate(bytes) {
    if (bytes.length > 1 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('no-inflate'));
      var out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Response(out).text();
    }
    return Promise.resolve(new TextDecoder('utf-8').decode(bytes));
  }

  function readEnc(rel) {
    return crypto.subtle.digest('SHA-256', te.encode(rel))
      .then(function (d) { return realFetch(BASE + 'enc/' + hex(d).slice(0, 32) + '.bin', { cache: 'force-cache' }); })
      .then(function (res) {
        if (!res.ok) { var e = new Error('missing'); e.code = 'missing'; throw e; }
        return res.arrayBuffer();
      })
      .then(function (ab) {
        var raw = new Uint8Array(ab);
        if (raw.length < 30) throw new Error('corrupt');
        return crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: te.encode(rel) },
          state.key, raw.subarray(12));
      })
      .then(function (plain) { return inflate(new Uint8Array(plain)); });
  }

  function dataResponse(rel) {
    return ready.then(function () {
      var hit = memo.get(rel);
      if (hit != null) return hit;
      return readEnc(rel).then(function (text) {
        if (text.length <= MEMO_LIMIT) memo.set(rel, text);
        return text;
      });
    }).then(function (text) {
      return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }, function (err) {
      return new Response('', { status: err && err.code === 'missing' ? 404 : 500 });
    });
  }

  /* ── fetch 가로채기: 앱은 예전처럼 data/… 를 부르고, 여기서 풀어 준다 ── */
  window.fetch = function (input, init) {
    var url = (typeof input === 'string') ? input : ((input && input.url) || String(input));
    var rel = canon(url);
    if (rel && rel.slice(0, 5) === 'data/') return dataResponse(rel);
    return realFetch(input, init);
  };

  /* ── 화면 ── */
  var gate, form, pw, msgEl, btn, busy = false;

  function setMsg(text, kind) {
    if (!msgEl) return;
    msgEl.textContent = text || '';
    msgEl.className = 'gmsg' + (kind ? ' ' + kind : '');
  }
  function setBusy(on) {
    busy = on;
    if (btn) { btn.disabled = on; btn.textContent = on ? '여는 중' : '열기'; }
    if (pw) pw.readOnly = on;
  }

  function waitReady(ms) {
    return new Promise(function (res) {
      var t0 = Date.now();
      (function poll() {
        if (window.__cafeReady || Date.now() - t0 > ms) return res(!!window.__cafeReady);
        setTimeout(poll, 80);
      })();
    });
  }

  function hideGate() {
    if (!gate) return;
    gate.classList.add('hide');
    setTimeout(function () {
      gate.style.display = 'none';
      window.dispatchEvent(new Event('resize'));
    }, 340);
  }

  function unlock(text) {
    if (busy) return;
    if (!text) { setMsg('비밀번호를 입력해 주세요.', 'err'); return; }
    setBusy(true);
    setMsg('확인 중…');
    var t0 = performance.now(), tKdf = 0;
    loadMeta()
      .then(function (meta) { return deriveKey(text, meta); })
      .then(function (key) {
        state.key = key;
        tKdf = performance.now() - t0;
        return readEnc('data/index.json');
      })
      .then(function (idxText) {
        var idx = JSON.parse(idxText);                       // 틀린 비밀번호면 여기까지 오지 않는다(GCM 인증 실패)
        if (!idx || !idx.brands || !idx.regions) throw new Error('invalid');
        window.__gateTimings = { kdfMs: Math.round(tKdf), unlockMs: Math.round(performance.now() - t0) };
        readyResolve();
        setMsg('앱을 여는 중…');
        return waitReady(15000);
      })
      .then(function (ok) {
        if (pw) pw.value = '';
        hideGate();
        if (!ok) console.warn('[gate] 앱 준비 신호를 기다리다 시간이 지났습니다.');
      })
      .catch(function (err) {
        state.key = null;
        memo.clear();
        setBusy(false);
        if (err && err.name === 'OperationError') setMsg('비밀번호가 맞지 않습니다.', 'err');
        else if (err && err.message === 'no-inflate') setMsg('이 브라우저에서는 열 수 없습니다. 최신 브라우저로 열어 주세요.', 'err');
        else setMsg('열지 못했습니다. 잠시 뒤 다시 시도해 주세요.', 'err');
        try { pw.focus(); pw.select(); } catch (e) {}
      });
  }

  function bind() {
    gate = document.getElementById('gate');
    form = document.getElementById('gateForm');
    pw = document.getElementById('gatePw');
    msgEl = document.getElementById('gateMsg');
    btn = document.getElementById('gateGo');
    if (!gate || !form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      unlock(pw.value.trim());
    });
    try { pw.focus(); } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
