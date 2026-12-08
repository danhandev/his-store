(function () {
  /* ===== 설정: 시세는 여기서만 수정 ===== */
  var PIN = '1111';
  var INTERVAL = 120;   // 가격 1회차 길이(초)
  var HALT = 20;        // 가격 변경 전 '잠깐 멈춤'(초)
  var PLAN = 15;        // 계획 회차(약 30분)
  var MAX = 45;         // 길어질 때 쓰는 예비 회차 포함 최대
  var SEED = 20261225;
  var AUTO_LOCK = 180;  // 교사 조작 자동 잠금(초)

  var FRUITS = [
    { id: 'apple', name: '사과', img: 'img/apple.svg', color: '#E0443E',
      plan: [3, 4, 5, 4, 3, 5, 4, 6, 5, 7, 6, 8, 7, 8, 9] },
    { id: 'grape', name: '포도', img: 'img/grape.svg', color: '#7A4FB5',
      plan: [3, 2, 4, 5, 3, 4, 6, 5, 7, 6, 4, 5, 7, 5, 6] },
    { id: 'tangerine', name: '귤', img: 'img/tangerine.svg', color: '#E98A15',
      plan: [3, 2, 4, 5, 6, 8, 7, 9, 10, 8, 6, 5, 3, 2, 2] },
    { id: 'pear', name: '배', img: 'img/pear.svg', color: '#3E6B57',
      plan: [3, 4, 5, 6, 5, 7, 6, 5, 4, 5, 3, 4, 2, 3, 3] }
  ];
  var NOTE_READY = '쌀 때 사고, 비쌀 때 파세요!';
  var NOTE_OPEN = '과일 교환권은 한 사람 5장까지';
  var NOTE_SELL = '구매 마감! 지금은 팔기만 가능';
  /* ===================================== */

  function rng(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  var PATHS = (function () {
    var r = rng(SEED), paths = {};
    FRUITS.forEach(function (f) {
      var p = f.plan.slice(), last = p[PLAN - 1];
      for (var i = PLAN; i < MAX; i++) {
        var d = Math.floor(r() * 3) - 1;
        p.push(clamp(p[i - 1] + d, Math.max(1, last - 1), Math.min(10, last + 1)));
      }
      paths[f.id] = p;
    });
    return paths;
  })();

  /* 상태 저장: 새로고침·앱 재실행해도 회차 유지 */
  var KEY = 'his-fruit-store-live-v1';
  var state = { status: 'ready', base: 0, startedAt: 0, closedRound: 0, sellOnly: false, sound: true };
  try { var saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved && saved.status) state = Object.assign(state, saved); } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

  function elapsed() {
    var e = state.status === 'running' ? state.base + (Date.now() - state.startedAt) / 1000 : state.base;
    return clamp(e, 0, MAX * INTERVAL - 1);
  }

  var $ = function (id) { return document.getElementById(id); };
  var cards = {};

  function renderCards() {
    var grid = $('grid');
    grid.innerHTML = '';
    FRUITS.forEach(function (f) {
      var el = document.createElement('article');
      el.className = 'tag';
      el.innerHTML =
        '<div class="body"><h2><img class="fi" src="' + f.img + '" alt="' + f.name + '"></h2>' +
        '<div class="price"><span class="num">-</span><span class="unit">달란트</span></div>' +
        '<div class="chg"></div></div>';
      grid.appendChild(el);
      cards[f.id] = { num: el.querySelector('.num'), chg: el.querySelector('.chg') };
    });
  }

  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }

  /* 종소리 (iOS는 첫 터치 때 오디오 잠금 해제) */
  var ctx = null;
  function audio() {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) {}
    return ctx;
  }
  document.addEventListener('touchend', audio, { passive: true });
  document.addEventListener('click', audio);
  function bell(times) {
    if (!state.sound) return;
    var c = audio(); if (!c) return;
    try {
      for (var k = 0; k < times; k++) {
        var t0 = c.currentTime + 0.05 + k * 0.35;
        [880, 1320].forEach(function (fq, j) {
          var o = c.createOscillator(), g = c.createGain();
          o.type = 'sine'; o.frequency.value = fq;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(j ? 0.12 : 0.25, t0 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.2);
          o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + 1.3);
        });
      }
    } catch (e) {}
  }

  /* 화면 꺼짐 방지 */
  var wake = null;
  function keepAwake() {
    try {
      if (navigator.wakeLock && !wake) navigator.wakeLock.request('screen').then(function (w) {
        wake = w; w.addEventListener('release', function () { wake = null; });
      }).catch(function () {});
    } catch (e) {}
  }

  var lastRound = -1, lastHalt = false;
  function live() { return state.status === 'running' || state.status === 'paused'; }

  function tick() {
    var closed = state.status === 'closed';
    var e = elapsed();
    var r = closed ? state.closedRound : Math.floor(e / INTERVAL);
    var inRound = e - r * INTERVAL;
    var leftSec = INTERVAL - inRound;
    var halt = live() && leftSec <= HALT;

    if (state.status === 'running') {
      if (halt && !lastHalt && lastRound === r) bell(1);
      if (lastRound !== -1 && r !== lastRound) bell(2);
    }

    FRUITS.forEach(function (f) {
      var c = cards[f.id], p = PATHS[f.id], v = p[r];
      c.num.textContent = v;
      if (r === 0) { c.chg.className = 'chg'; c.chg.textContent = state.status === 'ready' ? '' : '첫 가격'; }
      else {
        var d = v - p[r - 1];
        c.chg.className = 'chg ' + (d > 0 ? 'up' : d < 0 ? 'down' : '');
        c.chg.textContent = d > 0 ? '▲ ' + d : d < 0 ? '▼ ' + (-d) : '그대로';
      }
      c.chg.hidden = closed;
    });

    var st = $('state');
    if (state.status === 'ready') { st.textContent = '준비'; st.className = 'state'; }
    else if (closed) { st.textContent = '마감'; st.className = 'state closed'; }
    else if (state.status === 'paused') { st.textContent = '쉬는 중'; st.className = 'state'; }
    else if (halt) { st.textContent = '잠깐 멈춤'; st.className = 'state halt'; }
    else if (state.sellOnly) { st.textContent = '판매만'; st.className = 'state sell'; }
    else { st.textContent = '거래 중'; st.className = 'state open'; }
    $('round').textContent = state.status === 'ready' ? '' : (r + 1) + '회차';

    $('timer').classList.toggle('halt', halt); $('bar').classList.toggle('halt', halt);
    if (state.status === 'ready') {
      $('timerLabel').textContent = '시작 전'; $('left').textContent = fmt(INTERVAL); $('barFill').style.width = '0%';
    } else if (closed) {
      $('timerLabel').textContent = '장사 끝'; $('left').textContent = '0:00'; $('barFill').style.width = '100%';
    } else {
      $('timerLabel').textContent = halt ? '곧 바뀜' : '다음 가격';
      $('left').textContent = fmt(Math.ceil(leftSec));
      $('barFill').style.width = (inRound / INTERVAL * 100) + '%';
    }

    var news = $('news');
    news.classList.toggle('hot', live() && state.sellOnly);
    $('newsText').textContent = state.status === 'ready' ? NOTE_READY : (live() && state.sellOnly) ? NOTE_SELL : NOTE_OPEN;

    $('overlay').hidden = !closed;

    $('btnStart').disabled = state.status !== 'ready';
    $('btnPause').disabled = !live();
    $('btnPause').textContent = state.status === 'paused' ? '다시 시작' : '멈춤';
    $('btnNext').disabled = !live();
    $('jump').disabled = !live();
    if (document.activeElement !== $('jump')) $('jump').value = String(r);
    $('btnBuyStop').disabled = !live();
    $('btnBuyStop').textContent = state.sellOnly ? '구매 다시 열기' : '구매 마감';
    $('btnBuyStop').classList.toggle('on', state.sellOnly);
    $('btnClose').disabled = !live();

    lastRound = r; lastHalt = halt;
  }

  function start() {
    if (state.status !== 'ready') return;
    state.status = 'running'; state.base = 0; state.startedAt = Date.now(); state.sellOnly = false;
    keepAwake(); bell(2); save(); tick();
  }
  function pauseResume() {
    if (state.status === 'running') { state.base = elapsed(); state.status = 'paused'; }
    else if (state.status === 'paused') { state.status = 'running'; state.startedAt = Date.now(); keepAwake(); }
    save(); tick();
  }
  function setElapsed(sec) {
    state.base = clamp(sec, 0, MAX * INTERVAL - 1);
    if (state.status === 'running') state.startedAt = Date.now();
    lastRound = Math.floor(state.base / INTERVAL); lastHalt = false;
    save(); tick();
  }
  function nextPrice() {
    if (!live()) return;
    var nb = (Math.floor(elapsed() / INTERVAL) + 1) * INTERVAL;
    if (nb >= MAX * INTERVAL) return;
    setElapsed(nb); bell(2);
  }
  function jumpTo(r) { if (live()) setElapsed(r * INTERVAL); }
  function toggleBuy() { if (!live()) return; state.sellOnly = !state.sellOnly; if (state.sellOnly) bell(1); save(); tick(); }
  function closeMarket() {
    if (!live()) return;
    state.base = elapsed(); state.closedRound = Math.floor(state.base / INTERVAL); state.status = 'closed';
    bell(3); save(); tick();
  }
  function reset() {
    state.status = 'ready'; state.base = 0; state.startedAt = 0; state.closedRound = 0; state.sellOnly = false;
    lastRound = -1; lastHalt = false; save(); tick();
  }
  function toggleFull() {
    try {
      var d = document, el = d.documentElement;
      if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
    } catch (e) {}
  }

  /* 확인창 */
  var pending = null;
  function ask(text, fn) { $('askText').textContent = text; $('ask').hidden = false; pending = fn; }
  $('btnAskYes').addEventListener('click', function () { $('ask').hidden = true; var f = pending; pending = null; if (f) f(); });
  $('btnAskNo').addEventListener('click', function () { $('ask').hidden = true; pending = null; });

  /* 교사 조작 잠금: 오른쪽 아래 모서리 2초 누르기 → PIN */
  var unlocked = false, idleTimer = null;
  function lock() { unlocked = false; $('ops').hidden = true; $('ask').hidden = true; clearTimeout(idleTimer); }
  function poke() {
    if (!unlocked) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(lock, AUTO_LOCK * 1000);
  }
  function unlock() { unlocked = true; $('ops').hidden = false; poke(); }
  var holdT = null, key = $('key');
  function holdStart(ev) {
    ev.preventDefault();
    if (unlocked) { lock(); return; }
    key.classList.add('hold');
    holdT = setTimeout(function () { key.classList.remove('hold'); openPin(); }, 2000);
  }
  function holdEnd() { clearTimeout(holdT); key.classList.remove('hold'); }
  key.addEventListener('touchstart', holdStart, { passive: false });
  key.addEventListener('mousedown', holdStart);
  ['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach(function (n) { key.addEventListener(n, holdEnd); });

  var typed = '';
  function drawDots(bad) {
    var ds = $('dots').children;
    for (var i = 0; i < ds.length; i++) ds[i].className = i < typed.length ? 'f' : '';
    $('dots').classList.toggle('bad', !!bad);
  }
  function openPin() { typed = ''; drawDots(); $('pin').hidden = false; }
  function closePin() { $('pin').hidden = true; typed = ''; }
  $('pad').addEventListener('click', function (ev) {
    var b = ev.target.closest('button'); if (!b) return;
    var k = b.getAttribute('data-k');
    if (k === 'x') { closePin(); return; }
    if (k === 'b') { typed = typed.slice(0, -1); drawDots(); return; }
    if (typed.length >= 4) return;
    typed += b.textContent; drawDots();
    if (typed.length === 4) {
      if (typed === PIN) { closePin(); unlock(); }
      else { drawDots(true); setTimeout(function () { typed = ''; drawDots(); }, 600); }
    }
  });
  $('ops').addEventListener('click', poke);
  $('ops').addEventListener('change', poke);

  /* 시세표 */
  function renderChart() {
    var W = 860, H = 340, L = 44, R = 70, T = 20, B = 40;
    var x = function (i) { return L + i / (PLAN - 1) * (W - L - R); };
    var y = function (v) { return T + (10 - v) / 9 * (H - T - B); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="15회차 시세">';
    for (var v = 1; v <= 10; v += 1) {
      s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#EADFB8"/>';
      s += '<text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" fill="#8A8F7E" font-size="12" text-anchor="end">' + v + '</text>';
    }
    for (var i = 0; i < PLAN; i++) s += '<text x="' + x(i) + '" y="' + (H - B + 20) + '" fill="#8A8F7E" font-size="12" text-anchor="middle">' + (i + 1) + '</text>';
    var ends = [];
    FRUITS.forEach(function (f) {
      var pts = [];
      for (var i = 0; i < PLAN; i++) pts.push(x(i).toFixed(1) + ',' + y(PATHS[f.id][i]).toFixed(1));
      s += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + f.color + '" stroke-width="3" stroke-linejoin="round"/>';
      ends.push({ f: f, v: PATHS[f.id][PLAN - 1] });
    });
    ends.sort(function (a, b) { return b.v - a.v; });
    var lastY = -99;
    ends.forEach(function (e2) {
      var yy = Math.max(y(e2.v) + 4, lastY + 15); lastY = yy;
      s += '<text x="' + (W - R + 10) + '" y="' + yy + '" fill="' + e2.f.color + '" font-size="13" font-weight="700">' + e2.f.name + ' ' + e2.v + '</text>';
    });
    $('chart').innerHTML = s + '</svg>';
    $('legend').innerHTML = FRUITS.map(function (f) { return '<span><i style="background:' + f.color + '"></i>' + f.name + '</span>'; }).join('');
  }
  function renderSheet() {
    var h = '<thead><tr><th>회차</th><th>경과</th>';
    FRUITS.forEach(function (f) { h += '<th>' + f.name + '</th>'; });
    h += '</tr></thead><tbody>';
    for (var i = 0; i < MAX; i++) {
      h += '<tr data-r="' + i + '"' + (i >= PLAN ? ' class="extra"' : '') + '><td>' + (i + 1) + (i === PLAN ? ' (예비)' : '') + '</td><td>' + fmt(i * INTERVAL) + '</td>';
      FRUITS.forEach(function (f) {
        var p = PATHS[f.id], d = i ? p[i] - p[i - 1] : 0;
        h += '<td class="n ' + (d > 0 ? 'up' : d < 0 ? 'down' : '') + '">' + p[i] + '</td>';
      });
      h += '</tr>';
    }
    $('sheetTable').innerHTML = h + '</tbody>';
  }
  function openSheet() {
    Array.prototype.forEach.call(document.querySelectorAll('#sheetTable tr[data-r]'), function (tr) {
      tr.classList.toggle('now', Number(tr.getAttribute('data-r')) === lastRound && state.status !== 'ready');
    });
    $('sheet').hidden = false;
  }
  function fillJump() {
    var o = '';
    for (var i = 0; i < MAX; i++) o += '<option value="' + i + '">' + (i + 1) + (i >= PLAN ? ' 예비' : '') + '</option>';
    $('jump').innerHTML = o;
  }

  $('btnStart').addEventListener('click', start);
  $('btnPause').addEventListener('click', pauseResume);
  $('btnNext').addEventListener('click', nextPrice);
  $('jump').addEventListener('change', function (ev) { jumpTo(Number(ev.target.value)); ev.target.blur(); });
  $('btnBuyStop').addEventListener('click', function () {
    if (state.sellOnly) toggleBuy(); else ask('구매를 마감할까요? (판매만 가능)', toggleBuy);
  });
  $('btnClose').addEventListener('click', function () { ask('장을 마감할까요?', closeMarket); });
  $('btnReset').addEventListener('click', function () { ask('처음으로 돌릴까요? 진행 중인 회차가 사라짐', reset); });
  $('btnSheet').addEventListener('click', openSheet);
  $('btnSheetClose').addEventListener('click', function () { $('sheet').hidden = true; });
  $('btnPrint').addEventListener('click', function () { window.print(); });
  $('btnFull').addEventListener('click', toggleFull);
  $('btnLock').addEventListener('click', lock);
  $('sound').checked = !!state.sound;
  $('sound').addEventListener('change', function (ev) { state.sound = ev.target.checked; save(); });
  document.addEventListener('keydown', function (ev) {
    if (!unlocked) return;
    if (ev.target && /INPUT|SELECT|TEXTAREA|BUTTON/.test(ev.target.tagName)) return;
    if (ev.code === 'Space') { ev.preventDefault(); if (state.status === 'ready') start(); else pauseResume(); }
    else if (ev.key === 'n' || ev.key === 'N') nextPrice();
    else if (ev.key === 'f' || ev.key === 'F') toggleFull();
    else if (ev.key === 'Escape') $('sheet').hidden = true;
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && live()) { keepAwake(); tick(); } });
  window.addEventListener('storage', function (ev) {
    if (ev.key !== KEY) return;
    try { state = Object.assign(state, JSON.parse(ev.newValue)); } catch (e) {}
    tick();
  });

  renderCards();
  renderChart();
  renderSheet();
  fillJump();
  if (state.status === 'running') keepAwake();
  tick();
  setInterval(tick, 250);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();
