/* ================================================================================
   커피값 — 계정 로그인 · 회원 가입(신청) · 관리자 승인
   옥길점 매장 앱(v4.13.x)의 잠금 화면을 그대로 옮겼다.
   · 화면: 로그인 → (관리자 없으면) 관리자 계정 만들기 / (직원이면) 회원 가입
   · 승인은 관리자(동환 님) 한 사람만 한다. 관리자는 첫 화면에서 본인이 직접 만든다.
   · 로그인에 성공하면 서버가 데이터 복호화 열쇠를 내려준다(앱 코드에는 열쇠가 없다).
   · 비밀번호는 서버에 해시로만 저장된다 — 이 파일은 비밀번호를 어디에도 남기지 않는다.
   ================================================================================ */
(function () {
  'use strict';

  var API = 'https://script.google.com/macros/s/AKfycbzoHIbKX67-3QinEKASUbc45OpPdJbTs0qyh_8IEUEbLUliRlM2VZRQ-XdIEZEe1DOKig/exec';
  var STORE_KEY = 'cafegap.auth.tok.v1';
  var NOARG = { authState: 1, authSetup: 1, authSignup: 1, authLogin: 1 };
  var A = window.CafeAuth = { tok: '', user: null, remember: true, key: null, ready: false, api: API };

  /* ── 가입 폼 상태 (동의서를 보러 갔다 와도 입력이 남는다) ── */
  var SIGNUP_BRANDS = ['메가커피', '컴포즈커피', '스타벅스', '이디야', '빽다방', '투썸플레이스', '매머드', '바나프레소', '우지커피'];
  var CONSENT_VER = 'cp-consent-2026-12';
  var sg = { nick: '', email: '', phone: '', id: '', age: '', gen: '', it: [], area: '', c1: false, c2: false };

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
  function msg(t, ok) { var m = $('gMsg'); if (m) { m.textContent = t || ''; m.className = 'gate-msg' + (ok ? ' ok' : ''); } }
  function setBusy(on, label) {
    var b = $('gLogin'); if (!b) return;
    b.disabled = !!on;
    b.textContent = on ? '확인 중…' : (label || '로그인');
  }
  function body(html) { var b = $('gateBody'); if (b) b.innerHTML = html; }
  /** 지금 화면에 적힌 가입 값을 기억한다(비밀번호는 기억하지 않는다). */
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

  /* ── 화면들 ── */
  function viewLoading() {
    body('<div class="gate-load"><div class="gate-spin"></div>'
      + '<b style="font-size:14px;color:#2B211D">앱을 여는 중…</b>'
      + '<span style="font-size:12px;color:#9A8A82">확인되면 바로 열립니다</span></div>');
  }
  function viewLogin() {
    body('<div class="gate-h"><b>로그인</b><span>아이디와 비밀번호를 넣어 주세요</span></div>'
      + '<label class="gate-f"><span>아이디</span><input id="gId" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="아이디"></label>'
      + '<label class="gate-f"><span>비밀번호</span><input id="gPw" type="password" autocomplete="current-password" placeholder="비밀번호"></label>'
      + '<label class="gate-rem"><input id="gRem" type="checkbox"' + (A.remember === false ? '' : ' checked') + '><span>이 기기에서 기억하기 (14일)</span></label>'
      + '<div class="gate-msg" id="gMsg"></div>'
      + '<button class="gate-btn" id="gLogin" type="button">로그인</button>'
      + '<div class="gate-links"><button type="button" data-g="signup">회원 가입</button><button type="button" data-g="findpw">비밀번호를 잊었어요</button></div>');
    var pw = $('gPw');
    if (pw) pw.addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
    var id = $('gId');
    if (id) id.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var p = $('gPw'); if (p) p.focus(); } });
    document.body.setAttribute('data-gate-mode', 'login');
  }
  function viewSetup() {
    body('<div class="gate-h"><b>관리자 계정 만들기</b><span>처음 한 번만 하는 설정입니다(동환 님)</span></div>'
      + '<label class="gate-f"><span>아이디</span><input id="sId" type="text" value="admin" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="아이디"></label>'
      + '<label class="gate-f"><span>이름</span><input id="sName" type="text" value="동환" placeholder="동환"></label>'
      + '<label class="gate-f"><span>이메일 (선택 — 비밀번호 재설정에 씁니다)</span><input id="sEmail" type="email" inputmode="email" autocapitalize="off" spellcheck="false" placeholder="name@example.com"></label>'
      + '<label class="gate-f"><span>비밀번호 (8자 이상)</span><input id="sPw" type="password" autocomplete="new-password"></label>'
      + '<label class="gate-f"><span>비밀번호 확인</span><input id="sPw2" type="password" autocomplete="new-password"></label>'
      + '<div class="gate-msg" id="gMsg"></div>'
      + '<button class="gate-btn" id="gLogin" type="button">관리자로 시작하기</button>'
      + '<div class="gate-note">이 암호는 서버에 <b>암호화(해시)로만</b> 저장됩니다. 자비스도 볼 수 없습니다. '
      + '관리자는 이 계정 하나뿐이고, 회원 가입 승인은 이 계정으로만 할 수 있습니다.</div>');
    document.body.setAttribute('data-gate-mode', 'setup');
    setTimeout(function () { var i = $('sId'); if (i) { try { i.focus(); i.select(); } catch (e) {} } }, 80);
  }
  function viewSignup() {
    body('<div class="gate-h"><b>회원 가입</b><span>가입 신청 뒤 관리자 승인이 있어야 열립니다</span></div>'
      + '<label class="gate-f"><span>닉네임 (앱에 보이는 이름)</span><input id="uNick" type="text" maxlength="12" autocomplete="nickname" placeholder="2~12자" value="' + esc(sg.nick) + '"></label>'
      + '<label class="gate-f"><span>이메일 (비밀번호 재설정에 씁니다)</span><input id="uEmail" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="name@example.com" value="' + esc(sg.email) + '"></label>'
      + '<label class="gate-f"><span>휴대폰 번호 (본인 확인·중복 가입 방지)</span><input id="uPhone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="010-0000-0000" value="' + esc(sg.phone) + '"></label>'
      + '<label class="gate-f"><span>아이디</span><input id="uId" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="영문·숫자 3~20자" value="' + esc(sg.id) + '"></label>'
      + '<label class="gate-f"><span>비밀번호 (8자 이상)</span><input id="uPw" type="password" autocomplete="new-password"></label>'
      + '<label class="gate-f"><span>비밀번호 확인</span><input id="uPw2" type="password" autocomplete="new-password"></label>'
      + '<div class="gate-opt"><b>선택 항목</b><span>넣지 않아도 가입할 수 있습니다</span></div>'
      + '<label class="gate-f"><span>연령대</span><select id="uAge">'
      + '<option value=""' + (sg.age ? '' : ' selected') + '>선택 안 함</option>'
      + ['10대', '20대', '30대', '40대', '50대', '60대 이상'].map(function (a) {
          return '<option value="' + a + '"' + (sg.age === a ? ' selected' : '') + '>' + a + '</option>';
        }).join('')
      + '</select></label>'
      + '<label class="gate-f"><span>성별</span><select id="uGen">'
      + '<option value=""' + (sg.gen ? '' : ' selected') + '>선택 안 함</option>'
      + ['여성', '남성'].map(function (a) {
          return '<option value="' + a + '"' + (sg.gen === a ? ' selected' : '') + '>' + a + '</option>';
        }).join('')
      + '</select></label>'
      + '<div class="gate-f"><span>관심 브랜드 (여러 개 골라도 됩니다)</span><div class="gate-chips">'
      + SIGNUP_BRANDS.map(function (b) {
          return '<button type="button" class="chip' + (sg.it.indexOf(b) >= 0 ? ' on' : '') + '" data-chip="' + esc(b) + '">' + esc(b) + '</button>';
        }).join('')
      + '</div></div>'
      + '<label class="gate-f"><span>자주 가는 지역 (선택)</span><input id="uArea" type="text" maxlength="20" placeholder="예: 부천 옥길동" value="' + esc(sg.area) + '"></label>'
      + '<div class="gate-agree">'
      + '<label class="gate-chk"><input id="uAgree1" type="checkbox"' + (sg.c1 ? ' checked' : '') + '><span><b>[필수]</b> 개인정보 수집·이용 동의</span>'
      + '<button type="button" class="gate-link" data-g="doc" data-doc="privacy">보기</button></label>'
      + '<label class="gate-chk"><input id="uAgree2" type="checkbox"' + (sg.c2 ? ' checked' : '') + '><span><b>[선택]</b> 마케팅 정보 수신 동의</span>'
      + '<button type="button" class="gate-link" data-g="doc" data-doc="marketing">보기</button></label>'
      + '</div>'
      + '<div class="gate-msg" id="gMsg"></div>'
      + '<button class="gate-btn" id="gLogin" type="button">가입 신청</button>'
      + '<button class="gate-back" type="button" data-g="login">← 로그인으로</button>'
      + '<div class="gate-note">필수 항목은 아이디·비밀번호·이메일·닉네임·휴대폰 번호입니다. '
      + '주민등록번호는 받지 않으며, 휴대폰 번호는 <b>중복 가입을 막는 데만</b> 쓰고 다른 사람 화면에 보이지 않습니다. '
      + '탈퇴하면 바로 파기합니다(결제·문의 기록만 법정 기간 보관).</div>');
    document.body.setAttribute('data-gate-mode', 'signup');
    var chips = document.querySelectorAll('#gateCard .chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function (ev) {
        ev.preventDefault();
        var b = this.getAttribute('data-chip');
        var at = sg.it.indexOf(b);
        if (at >= 0) sg.it.splice(at, 1);
        else if (sg.it.length >= 5) { msg('관심 브랜드는 최대 5개까지 고를 수 있습니다.'); return; }
        else sg.it.push(b);
        this.classList.toggle('on');
      });
    }
  }

  /* 동의서·처리방침 시트 — 실제 사업자 정보는 ○○ (동환 님이 채울 자리) */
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
        + '<p>· 주민등록번호·여권번호·운전면허번호는 수집하지 않습니다.</p>'
        + '<p>· 필수 항목 동의를 거부할 수 있으나, 그 경우 가입할 수 없습니다. 선택 항목·마케팅 동의는 거부해도 가입에 영향이 없습니다.</p>'
        + '<p>· 결제·환불 기록과 소비자 불만·분쟁 처리 기록은 관계 법령(전자상거래법)에 따라 일정 기간 보관합니다(결제 기능은 현재 없습니다).</p>'
        + '<p>· 위탁·보관: 계정·데이터 저장은 Google Apps Script, 화면 제공은 GitHub Pages를 씁니다.</p>'
        + '<p class="gate-docfoot">사업자: ○○ · 대표: ○○ · 사업자등록번호: ○○ · 주소: ○○ · 개인정보 보호책임자: ○○ · 문의: ○○</p>'
    },
    marketing: {
      title: '마케팅 정보 수신 동의 (선택)',
      sub: '동의하지 않아도 가입·이용에 아무 영향이 없습니다',
      html: '<table class="gate-tbl"><thead><tr><th>보내는 것</th><th>방법</th><th>보유</th></tr></thead><tbody>'
        + '<tr><td>새 기능·이벤트·가격 소식</td><td>앱 알림, 가입할 때 적은 이메일</td><td>동의를 철회할 때까지</td></tr>'
        + '</tbody></table>'
        + '<p>· 동의는 언제든지 철회할 수 있습니다. 앱의 <b>내 계정</b>에서 해제하거나 관리자에게 알려 주세요.</p>'
        + '<p>· 광고성 정보는 밤 9시부터 다음 날 오전 8시까지 보내지 않습니다(정보통신망법).</p>'
        + '<p class="gate-docfoot">문의: ○○</p>'
    }
  };
  function viewDoc(kind) {
    var d = DOCS[kind] || DOCS.privacy;
    body('<div class="gate-h"><b>' + esc(d.title) + '</b><span>' + esc(d.sub) + '</span></div>'
      + '<div class="gate-doc">' + d.html + '</div>'
      + '<button class="gate-btn" type="button" data-g="signup">확인 — 가입 화면으로</button>');
    document.body.setAttribute('data-gate-mode', 'doc');
  }
  function viewPending() {
    body('<div class="gate-h"><b>가입 신청 완료</b><span>관리자가 승인하면 로그인할 수 있습니다.</span></div>'
      + '<div class="gate-note">승인 전에는 매장 자료가 열리지 않습니다.<br>관리자에게 <b>이름</b>을 말씀해 주세요.</div>'
      + '<button class="gate-btn sub" type="button" data-g="login">로그인 화면으로</button>');
    document.body.setAttribute('data-gate-mode', 'pending');
  }
  function viewFindPw() {
    body('<div class="gate-h"><b>비밀번호를 잊었어요</b><span>관리자가 임시 비밀번호를 만들어 줄 수 있습니다</span></div>'
      + '<div class="gate-note">① 관리자(동환 님)에게 말씀해 주세요.<br>'
      + '② 관리자가 <b>관리자 모드 → 직원 관리</b>에서 [비밀번호 초기화]를 누르면 8자리 임시 비밀번호가 한 번 보입니다.<br>'
      + '③ 그 번호로 로그인하면 바로 <b>본인 비밀번호로 바꾸는 화면</b>이 뜹니다.<br><br>'
      + '비밀번호는 암호화(해시)되어 저장되므로 <b>관리자도 원래 비밀번호를 볼 수 없습니다.</b></div>'
      + '<button class="gate-btn sub" type="button" data-g="login">로그인 화면으로</button>');
    document.body.setAttribute('data-gate-mode', 'findpw');
  }
  function viewChange() {
    body('<div class="gate-h"><b>비밀번호 바꾸기</b><span>임시 비밀번호로 들어왔습니다. 본인 비밀번호로 바꿔 주세요.</span></div>'
      + '<label class="gate-f"><span>새 비밀번호 (8자 이상)</span><input id="cPw" type="password" autocomplete="new-password"></label>'
      + '<label class="gate-f"><span>새 비밀번호 확인</span><input id="cPw2" type="password" autocomplete="new-password"></label>'
      + '<div class="gate-msg" id="gMsg"></div>'
      + '<button class="gate-btn" id="gLogin" type="button">바꾸고 시작하기</button>');
    document.body.setAttribute('data-gate-mode', 'change');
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
    hideGate();
    note('');
    try {
      document.getElementById('locText'); // noop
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
    var id = ($('gId') || {}).value || '';
    var pw = ($('gPw') || {}).value || '';
    var rem = $('gRem') ? !!$('gRem').checked : true;
    if (!id.trim() || !pw) { msg('아이디와 비밀번호를 모두 넣어 주세요.'); return; }
    msg(''); setBusy(true, '로그인');
    rpc('authLogin', id.trim(), pw, rem, deviceName()).then(function (r) {
      if (!r || r.ok !== true) {
        setBusy(false, '로그인');
        if (r && r.pending) { viewPending(); return; }
        msg((r && r.error) || '로그인하지 못했습니다.');
        return;
      }
      saveTok(r.token, rem);
      if (r.mustChange) { setBusy(false, '로그인'); viewChange(); return; }
      unlock(r.key).then(function () { done(r.user); }).catch(function (e) {
        setBusy(false, '로그인');
        msg(e.message || '데이터 열쇠를 받지 못했습니다.');
      });
    }).catch(function (e) {
      setBusy(false, '로그인');
      msg((e && e.message) || '서버에 연결하지 못했습니다.');
    });
  }
  function doSetup() {
    var id = ($('sId') || {}).value || '';
    var name = ($('sName') || {}).value || '';
    var email = ($('sEmail') || {}).value || '';
    var pw = ($('sPw') || {}).value || '';
    var pw2 = ($('sPw2') || {}).value || '';
    if (!id.trim()) { msg('아이디를 넣어 주세요.'); return; }
    if (pw.length < 8) { msg('비밀번호는 8자 이상으로 정해 주세요.'); return; }
    if (pw !== pw2) { msg('비밀번호 두 개가 서로 다릅니다.'); return; }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email.trim())) { msg('이메일 형식을 확인해 주세요.'); return; }
    msg(''); setBusy(true, '관리자로 시작하기');
    rpc('authSetup', id.trim(), name.trim(), pw, deviceName(),
        { email: email.trim(), nickname: name.trim(), ver: CONSENT_VER }).then(function (r) {
      if (!r || r.ok !== true) { setBusy(false, '관리자로 시작하기'); msg((r && r.error) || '설정하지 못했습니다.'); return; }
      saveTok(r.token, true);
      unlock(r.key).then(function () { done(r.user); }).catch(function (e) {
        setBusy(false, '관리자로 시작하기'); msg(e.message || '데이터 열쇠를 받지 못했습니다.');
      });
    }).catch(function (e) { setBusy(false, '관리자로 시작하기'); msg((e && e.message) || '서버에 연결하지 못했습니다.'); });
  }
  function doSignup() {
    snapSignup();
    var nick = String(sg.nick || '').trim();
    var email = String(sg.email || '').trim();
    var phone = String(sg.phone || '').trim();
    var id = String(sg.id || '').trim();
    var pw = ($('uPw') || {}).value || '';
    var pw2 = ($('uPw2') || {}).value || '';
    if (nick.length < 2 || nick.length > 12) { msg('닉네임을 2~12자로 정해 주세요.'); return; }
    if (/[<>\[\]{}\\/|]/.test(nick) || /관리자|admin|운영자|커피값/i.test(nick)) { msg('닉네임에 쓸 수 없는 말이 들어 있습니다.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) { msg('이메일을 정확히 적어 주세요(비밀번호 재설정에 씁니다).'); return; }
    if (!phone.replace(/[^0-9]/g, '')) { msg('휴대폰 번호를 적어 주세요.'); return; }
    if (!/^[A-Za-z0-9_.@-]{3,20}$/.test(id)) { msg('아이디는 영문·숫자 3~20자로 정해 주세요.'); return; }
    if (pw.length < 8) { msg('비밀번호는 8자 이상으로 정해 주세요.'); return; }
    if (pw !== pw2) { msg('비밀번호 두 개가 서로 다릅니다.'); return; }
    if (!$('uAgree1') || !$('uAgree1').checked) { msg('필수 동의(개인정보 수집·이용)에 체크해 주세요.'); return; }
    msg(''); setBusy(true, '가입 신청');
    rpc('authSignup', {
      id: id, nickname: nick, email: email, phone: phone, password: pw,
      ageBand: sg.age || '', gender: sg.gen || '', interests: sg.it.slice(0), area: sg.area || '',
      consent: { required: true, marketing: !!(sg.c2), ver: CONSENT_VER }
    }).then(function (r) {
      setBusy(false, '가입 신청');
      if (!r || r.ok !== true) { msg((r && r.error) || '가입하지 못했습니다.'); return; }
      sg = { nick: '', email: '', phone: '', id: '', age: '', gen: '', it: [], area: '', c1: false, c2: false };
      viewPending();
    }).catch(function (e) { setBusy(false, '가입 신청'); msg((e && e.message) || '서버에 연결하지 못했습니다.'); });
  }
  function doChange() {
    var pw = ($('cPw') || {}).value || '';
    var pw2 = ($('cPw2') || {}).value || '';
    if (pw.length < 8) { msg('새 비밀번호는 8자 이상으로 정해 주세요.'); return; }
    if (pw !== pw2) { msg('두 개가 서로 다릅니다.'); return; }
    msg(''); setBusy(true, '바꾸고 시작하기');
    rpc('authChangePass', '', pw).then(function (r) {
      if (!r || r.ok !== true) { setBusy(false, '바꾸고 시작하기'); msg((r && r.error) || '바꾸지 못했습니다.'); return; }
      saveTok(r.token, A.remember);
      unlock(r.key).then(function () { done(r.user); }).catch(function (e) {
        setBusy(false, '바꾸고 시작하기'); msg(e.message || '데이터 열쇠를 받지 못했습니다.');
      });
    }).catch(function (e) { setBusy(false, '바꾸고 시작하기'); msg((e && e.message) || '서버에 연결하지 못했습니다.'); });
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (t && t.id === 'gLogin') {
      var mode = document.body.getAttribute('data-gate-mode') || 'login';
      if (mode === 'setup') doSetup();
      else if (mode === 'signup') doSignup();
      else if (mode === 'change') doChange();
      else doLogin();
      return;
    }
    var g = t && t.getAttribute && t.getAttribute('data-g');
    if (!g) return;
    if (g === 'doc') { snapSignup(); viewDoc(t.getAttribute('data-doc')); return; }
    if (g === 'login') viewLogin();
    else if (g === 'signup') viewSignup();
    else if (g === 'findpw') viewFindPw();
  });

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
        + 'z-index:9500;background:rgba(43,33,29,.88);color:#fff;font-size:11.5px;font-weight:700;'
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
        if (me.mustChange) { showGate(); viewChange(); return; }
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

  function boot() {
    createBridge();
    var saved = readTok();
    if (saved) {                     // 이미 로그인한 사람 — 로딩·로그인 화면을 한 번도 보지 않는다
      A.tok = saved;
      hideGate();
      restoreSession(saved);
      return;
    }
    // 처음 오거나 로그아웃한 상태 — 기본 로그인 폼이 이미 떠 있다(서버 확인은 뒤에서)
    var slow = setTimeout(viewLoading, 2500);
    rpc('authState').then(function (st) {
      clearTimeout(slow);
      if (st && st.hasAdmin === false) { viewSetup(); return; }
      if (document.body.getAttribute('data-gate-mode') !== 'login') viewLogin();
    }).catch(function (e) {
      clearTimeout(slow);
      viewLogin();
      msg((e && e.message) || '서버에 연결하지 못했습니다.');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
