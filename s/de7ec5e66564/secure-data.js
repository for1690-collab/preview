/* 커피값 — 암호문 데이터 열기 (배포본 전용)
 *
 * 배포본에는 data/*.json 평문이 없다. enc/<sha256(경로)>.bin 암호문만 있고,
 * 열쇠는 계정 서버가 로그인한 승인 계정에게만 내려준다(auth.js → CafeSecure.unlock).
 *  · window.fetch 를 가로채 'data/*.json' 요청을 암호문에서 풀어 돌려준다.
 *  · 열쇠가 오기 전에는 아무 데이터도 돌려주지 않는다(요청이 대기한다).
 *  · 복호화한 내용은 메모리에만 둔다 — localStorage·sessionStorage·서비스워커·파일에 남기지 않는다.
 *  · 이 파일에는 열쇠도 비밀번호도 없다.
 */
(function () {
  'use strict';

  var marker = document.querySelector('meta[name="cafe-secure"]');
  var secure = !!(marker && marker.getAttribute('content') === '1');
  var BASE = location.pathname.replace(/[^/]*$/, '');
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  var state = { key: null };
  var memo = new Map();
  var MEMO_LIMIT = 400 * 1024;
  var readyResolve;
  var ready = new Promise(function (res) { readyResolve = res; });
  var promiseResolve;
  var probe = new Promise(function (res) { promiseResolve = res; });
  var te = new TextEncoder();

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

  window.fetch = function (input, init) {
    var url = (typeof input === 'string') ? input : ((input && input.url) || String(input));
    var rel = canon(url);
    if (!rel || rel.slice(0, 5) !== 'data/') return realFetch(input, init);
    return probe.then(function () {
      if (!secure) return realFetch(input, init);
      return dataResponse(rel);
    });
  };

  window.CafeSecure = {
    isSecure: function () { return secure; },
    unlock: function (keyB64) {
      if (!secure) { promiseResolve(); return Promise.resolve(); }
      return crypto.subtle.importKey('raw', b64ToBytes(keyB64), { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
        .then(function (k) { state.key = k; memo.clear(); promiseResolve(); readyResolve(); });
    },
    lock: function () {
      state.key = null;
      memo.clear();
      ready = new Promise(function (res) { readyResolve = res; });
    },
    /* 시험용 — 지금 데이터를 풀 수 있는 상태인지(열쇠 없이 데이터가 열리지 않음을 확인) */
    state: function () { return { secure: secure, unlocked: !!state.key }; }
  };
  promiseResolve();
})();
