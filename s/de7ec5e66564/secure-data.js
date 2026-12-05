/* 커피값 — 암호문 데이터 열기 (배포본 전용)
 *
 * 배포본에는 data/*.json 평문이 없다. enc/<sha256(경로)>.bin 암호문만 있고,
 * 열쇠는 계정 서버가 로그인한 승인 계정에게만 내려준다(auth.js → CafeSecure.unlock).
 *  · window.fetch 를 가로채 'data/*.json' 요청을 암호문에서 풀어 돌려준다.
 *  · 열쇠가 오기 전에는 아무 데이터도 돌려주지 않는다(요청이 대기한다).
 *  · 복호화한 내용은 메모리에만 둔다 — localStorage·sessionStorage·서비스워커·파일에 남기지 않는다.
 *  · 이 파일에는 열쇠도 비밀번호도 없다.
 *  · gzip 풀기는 브라우저 내장(DecompressionStream)을 먼저 쓰고, 없거나 실패하면
 *    이 파일에 들어 있는 순수 JS 풀기(inflate)로 넘어간다(iOS 사파리 구버전 대비).
 */
(function () {
  'use strict';

  /* 빌드 식별자 — enc 주소에 붙여 캐시 키를 빌드마다 바꾼다(빌드 스크립트가 ?v=NNN 값을 넣는다).
     같은 enc 경로에 빌드마다 다른 바이트가 올라가므로, 이 값이 없으면 사파리가 옛 암호문을 캐시에서 물고 와 복호화에 실패한다. */
  var BUILD = '097';
  if (!BUILD || BUILD.charAt(0) === '_') BUILD = '0';
  var marker = document.querySelector('meta[name="cafe-secure"]');
  var secure = !!(marker && marker.getAttribute('content') === '1');
  var BASE = location.pathname.replace(/[^/]*$/, '');
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  var state = { key: null, lastError: '' };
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

  /* ────────── gzip 풀기: 내장 → 순수 JS ────────── */
  function isGzip(b) { return b.length > 2 && b[0] === 0x1f && b[1] === 0x8b; }

  function inflateNative(bytes) {
    var out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(out).text();
  }

  /* puff 방식의 최소 inflate (stored · fixed · dynamic 허프만) */
  function inflateJs(bytes) {
    var src = bytes, pos = 0, tag = 0, bitcnt = 0;
    var out = new Uint8Array(Math.max(1024, src.length * 4)), olen = 0;
    function put(b) {
      if (olen === out.length) {
        var n = new Uint8Array(out.length * 2);
        n.set(out); out = n;
      }
      out[olen++] = b;
    }
    function getbit() {
      if (!bitcnt) { if (pos >= src.length) throw new Error('inflate-eof'); tag = src[pos++]; bitcnt = 8; }
      var b = tag & 1; tag >>>= 1; bitcnt--; return b;
    }
    function getbits(n) { var v = 0; for (var i = 0; i < n; i++) v |= getbit() << i; return v; }
    function Huff() { this.count = new Array(16); this.symbol = new Array(320); }
    function construct(h, lengths, n) {
      var i;
      for (i = 0; i < 16; i++) h.count[i] = 0;
      for (i = 0; i < n; i++) h.count[lengths[i]]++;
      if (h.count[0] === n) return 0;
      var left = 1;
      for (i = 1; i < 16; i++) { left <<= 1; left -= h.count[i]; if (left < 0) return left; }
      var offs = new Array(16);
      offs[1] = 0;
      for (i = 1; i < 15; i++) offs[i + 1] = offs[i] + h.count[i];
      for (i = 0; i < n; i++) if (lengths[i]) h.symbol[offs[lengths[i]]++] = i;
      return left;
    }
    function decode(h) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len < 16; len++) {
        code |= getbit();
        var count = h.count[len];
        if (code - first < count) return h.symbol[index + (code - first)];
        index += count; first += count; first <<= 1; code <<= 1;
      }
      throw new Error('inflate-code');
    }
    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    var fixedL = null, fixedD = null;
    function fixedTrees() {
      if (fixedL) return;
      var l = new Array(288), i;
      for (i = 0; i < 144; i++) l[i] = 8;
      for (; i < 256; i++) l[i] = 9;
      for (; i < 280; i++) l[i] = 7;
      for (; i < 288; i++) l[i] = 8;
      fixedL = new Huff(); construct(fixedL, l, 288);
      var d = new Array(30);
      for (i = 0; i < 30; i++) d[i] = 5;
      fixedD = new Huff(); construct(fixedD, d, 30);
    }
    function codes(lit, dist) {
      for (;;) {
        var sym = decode(lit);
        if (sym < 0) throw new Error('inflate-sym');
        if (sym < 256) { put(sym); }
        else if (sym === 256) { return; }
        else {
          sym -= 257;
          if (sym >= 29) throw new Error('inflate-len');
          var len = LBASE[sym] + getbits(LEXT[sym]);
          var ds = decode(dist);
          if (ds >= 30) throw new Error('inflate-dist');
          var d = DBASE[ds] + getbits(DEXT[ds]);
          if (d > olen) throw new Error('inflate-back');
          while (len--) put(out[olen - d]);
        }
      }
    }
    function dynamic() {
      var hlit = getbits(5) + 257, hdist = getbits(5) + 1, hclen = getbits(4) + 4;
      var order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      var clen = new Array(19), i;
      for (i = 0; i < 19; i++) clen[i] = 0;
      for (i = 0; i < hclen; i++) clen[order[i]] = getbits(3);
      var ch = new Huff();
      if (construct(ch, clen, 19) < 0) throw new Error('inflate-clen');
      var lengths = new Array(hlit + hdist), n = 0;
      while (n < hlit + hdist) {
        var sym = decode(ch);
        if (sym < 16) { lengths[n++] = sym; continue; }
        var rep = 0;
        if (sym === 16) {
          if (!n) throw new Error('inflate-rep');
          rep = 3 + getbits(2);
          var prev = lengths[n - 1];
          while (rep--) lengths[n++] = prev;
        } else if (sym === 17) { rep = 3 + getbits(3); while (rep--) lengths[n++] = 0; }
        else { rep = 11 + getbits(7); while (rep--) lengths[n++] = 0; }
      }
      var lit = new Huff(), dist = new Huff();
      construct(lit, lengths.slice(0, hlit), hlit);
      construct(dist, lengths.slice(hlit), hdist);
      codes(lit, dist);
    }
    /* gzip 헤더 건너뛰기 */
    if (src[0] === 0x1f && src[1] === 0x8b) {
      if (src[2] !== 8) throw new Error('inflate-cm');
      var flg = src[3], p = 10;
      if (flg & 4) { p += 2 + (src[p] | (src[p + 1] << 8)); }
      if (flg & 8) { while (src[p++]) {} }
      if (flg & 16) { while (src[p++]) {} }
      if (flg & 2) p += 2;
      pos = p;
    }
    var last;
    do {
      last = getbit();
      var type = getbits(2);
      if (type === 0) {
        bitcnt = 0; tag = 0;
        var blen = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        for (var k = 0; k < blen; k++) put(src[pos++]);
      } else if (type === 1) {
        fixedTrees();
        codes(fixedL, fixedD);
      } else if (type === 2) {
        dynamic();
      } else {
        throw new Error('inflate-type');
      }
    } while (!last);
    return new TextDecoder('utf-8').decode(out.subarray(0, olen));
  }

  /* ────────── 단계 기록 — 실패했을 때 어느 단계에서 깨졌는지 남긴다(비밀번호·열쇠는 기록하지 않는다) ────────── */
  var diag = { t0: (window.performance && performance.now) ? performance.now() : Date.now(), steps: [] };
  function nowMs() { try { return Math.round(((window.performance && performance.now) ? performance.now() : Date.now()) - diag.t0); } catch (e) { return 0; } }
  function diagNote(step, detail) {
    try {
      diag.steps.push(String(step) + '@' + nowMs() + 'ms' + (detail ? ' ' + String(detail).slice(0, 90) : ''));
      if (diag.steps.length > 24) diag.steps.shift();
    } catch (e) {}
  }
  function diagy() { try { return diag.steps.join(' | '); } catch (e) { return ''; } }
  /* 실패 지점·사유를 담은 오류 — state.lastError 에 `단계:사유` 로 들어간다. */
  function stageErr(stage, err) {
    var name = String((err && (err.name || err.code || err.message)) || err || 'unknown');
    var e = new Error(name);
    e.stage = stage;
    e.detail = stage + ':' + name;
    e.code = (err && err.code) || '';
    return e;
  }

  function logFallback(reason) {
    diagNote('fallback', reason);
    try { if (window.console && console.info) console.info('cafegap: inflate fallback (' + reason + ')'); } catch (e) {}
  }
  function inflate(bytes) {
    if (!isGzip(bytes)) return Promise.resolve(new TextDecoder('utf-8').decode(bytes));
    var canNative = (typeof DecompressionStream !== 'undefined') && (typeof Blob !== 'undefined') && Blob.prototype && Blob.prototype.stream;
    if (canNative) {
      return inflateNative(bytes).catch(function (e) {
        logFallback('native-failed: ' + String((e && (e.name || e.message)) || e));
        return inflateJs(bytes);
      });
    }
    logFallback('no-DecompressionStream');
    return new Promise(function (res, rej) {
      try { res(inflateJs(bytes)); } catch (e) { rej(e); }
    });
  }

  /* enc 주소 — 경로 해시 + 빌드 식별자. ?v= 가 캐시 키를 빌드마다 갈라 놓는다. */
  function encUrl(rel) {
    return crypto.subtle.digest('SHA-256', te.encode(rel))
      .then(function (d) { return BASE + 'enc/' + hex(d).slice(0, 32) + '.bin?v=' + BUILD; });
  }
  function decryptEnc(rel, url, cacheMode) {
    var init = cacheMode ? { cache: cacheMode } : undefined;
    return realFetch(url, init)
      .then(function (res) {
        diagNote('enc', rel + ' ' + res.status + (cacheMode ? ' ' + cacheMode : ''));
        if (!res.ok) { var e = new Error('missing'); e.code = 'missing'; e.stage = 'enc'; throw e; }
        return res.arrayBuffer();
      }, function (err) {
        throw stageErr('fetch', err);
      })
      .then(function (ab) {
        var raw = new Uint8Array(ab);
        diagNote('enc-bytes', rel + ' ' + raw.length);
        if (raw.length < 30) throw stageErr('corrupt', 'short:' + raw.length);
        return crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: te.encode(rel) },
          state.key, raw.subarray(12)).catch(function (err) {
            throw stageErr('decrypt', err);
          });
      })
      .then(function (plain) {
        diagNote('decrypt', rel + ' ' + plain.byteLength);
        return inflate(new Uint8Array(plain)).catch(function (err) { throw stageErr('inflate', err); });
      });
  }
  function readEnc(rel) {
    return encUrl(rel).then(function (url) {
      var shown = url.replace(/^.*\/enc\//, 'enc/');
      diagNote('enc-url', shown);
      return decryptEnc(rel, url).catch(function (err) {
        /* 옛 빌드의 enc 가 같은 주소에 캐시로 남아 있으면 복호화가 실패한다(InvalidTag).
           파일이 없는 경우와 그 밖의 원인은 재시도해도 같으므로, 복호화·풀기 실패만 한 번 다시 받는다. */
        var st = String((err && err.stage) || '');
        if (!(st === 'decrypt' || st === 'inflate')) throw err;
        var why = String((err && err.detail) || (err && err.message) || err);
        try { if (window.console && console.warn) console.warn('cafegap: decrypt retry(reload) after ' + why); } catch (e) {}
        diagNote('retry-reload', rel + ' ' + why);
        return decryptEnc(rel, url, 'reload').catch(function (err2) {
          if (err2 && (err2.stage === 'decrypt' || err2.stage === 'inflate')) throw err2;
          throw err2 || err;
        });
      });
    });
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
      var code = String((err && (err.code || '')) || '');
      var detail = String((err && (err.detail || err.message)) || err);
      state.lastError = detail;
      diagNote('fail', rel + ' ' + detail);
      if (window.console && console.warn) console.warn('[커피값] 데이터 열기 실패', rel, detail, '|', diagy());
      return new Response('', { status: code === 'missing' ? 404 : 500 });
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
      if (!window.crypto || !crypto.subtle) return Promise.reject(new Error('이 브라우저에서는 암호를 풀 수 없습니다(보안 연결 필요).'));
      return crypto.subtle.importKey('raw', b64ToBytes(keyB64), { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
        .then(function (k) { state.key = k; memo.clear(); state.lastError = ''; promiseResolve(); readyResolve(); });
    },
    lock: function () {
      state.key = null;
      memo.clear();
      ready = new Promise(function (res) { readyResolve = res; });
    },
    /* 시험용 — 지금 데이터를 풀 수 있는 상태인지(열쇠 없이 데이터가 열리지 않음을 확인) */
    state: function () { return { secure: secure, unlocked: !!state.key, lastError: state.lastError }; },
    lastError: function () { return state.lastError; },
    /* 순수 JS gzip 풀기 검증용(테스트에서만 쓴다) */
    _inflateJs: function (u8) { return inflateJs(u8); },
    /* 진단용 — enc 주소·단계 기록(비밀 없음) */
    build: function () { return BUILD; },
    _encUrl: function (rel) { return encUrl(rel); },
    diag: function (step, detail) { diagNote(step, detail); },
    diagSteps: function () { return diagy(); },
    /* 시험 전용 — enc 전송만 바꿔 끼워 재시도·복호화 경로를 가짜 응답으로 확인한다 */
    _setTransport: function (fn) { if (typeof fn === 'function') realFetch = fn; },
    _read: function (rel) { return readEnc(rel); }
  };
  promiseResolve();

  /* ?diag=1 — 열쇠가 풀린 뒤 단계 기록을 콘솔에 남긴다(정상 동작 확인용). */
  try {
    if (/[?&]diag=1(&|$)/.test(location.search) && secure) {
      ready.then(function () { diagNote('ready'); try { console.info('cafegap: diag ' + diagy()); } catch (e) {} });
    }
  } catch (e) {}
})();
