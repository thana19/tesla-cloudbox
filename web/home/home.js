// Home screen, and its panels. Plain script like player.js (no modules, no ?. or ??).
// player.js hands it {send, startSound, netState, stopTouches} through window.CloudboxHome.init and feeds it
// onMessage (cloudbox / link / field / typed) and onState (closed | pair | replaced).
(function () {
  'use strict';

  // NET-MATH-BEGIN (pure, tested by test/home.test.js)
  // Weak = the median of the last 5 round trips is over 600 ms, or the server's 1 s pings stopped for over 2.5 s within the last 15 s.
  function netWeak(rtts, pings, now) {
    const last = rtts.slice(-5).sort(function (a, b) { return a - b; });
    if (last.length) {
      const mid = last.length >> 1;
      if ((last.length % 2 ? last[mid] : (last[mid - 1] + last[mid]) / 2) > 600) return true;
    }
    for (let i = 0; i < pings.length; i++) {
      const next = i + 1 < pings.length ? pings[i + 1] : now;
      if (next - pings[i] > 2500 && now - next <= 15000) return true;
    }
    return false;
  }
  // NET-MATH-END

  function clockText(s) {
    const t = Math.floor(s);
    const h = Math.floor(t / 3600);
    const m = Math.floor(t / 60) % 60;
    const two = function (n) { return (n < 10 ? '0' : '') + n; };
    return (h ? h + ':' + two(m) : m) + ':' + two(t % 60);
  }

  const OPEN_TIMEOUT_MS = 8000;
  const ERRORS = { format: 'ที่อยู่เว็บไม่ถูกต้อง', internal: 'เปิดที่อยู่ภายในเครือข่ายไม่ได้', full: 'เพิ่มได้ไม่เกิน 12 เว็บ' };
  function icon(paths) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }
  const ICONS = {
    globe: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-6 5-6 13 0 18M12 3c6 5 6 13 0 18"/>'),
    up: icon('<path d="M12 19V6M6 11l6-6 6 6"/>'),
    down: icon('<path d="M12 5v13M6 13l6 6 6-6"/>'),
    remove: icon('<path d="M6 6l12 12M18 6L6 18"/>')
  };
  // Icons of the default buttons, by name; the copy-protected video services (server/links.js) get a film frame.
  const NAMED_ICONS = {
    'Open Bot': icon('<path d="M4 5h16v11H11l-5 4v-4H4z"/><path d="M9 10.5h.01M12 10.5h.01M15 10.5h.01"/>'),
    'Rakazo': icon('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>')
  };
  const FILM = icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>');
  const FILM_URL = /^https?:\/\/([^\/]*\.)?(hbomax\.com|max\.com|primevideo\.com|disneyplus\.com|netflix\.com)\.?(:\d+)?\//;

  function $(id) { return document.getElementById(id); }
  const homeEl = $('home');
  const stillImg = $('stillImg');
  const linksEl = $('links');
  const sheetEl = $('sheet');
  const searchEl = $('search');
  const keys = window.CloudboxKeys;

  let api = null;
  let screenName = 'home';     // what the server last put us on
  let connected = false;
  let data = null;             // the latest home message
  let editing = false;
  let listKey = '';
  let openTimer = null;
  let adding = null;           // ids of the links when "add" was sent

  // ---- night: the system's choice, or the clock ----
  const dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyNight() {
    const h = new Date().getHours();
    document.body.classList.toggle('night', !!(dark && dark.matches) || h < 6 || h >= 18);
  }

  // ---- home ----
  function setOpening(on) {
    if (openTimer !== null) { clearTimeout(openTimer); openTimer = null; }
    $('opening').hidden = !on;
    if (on) openTimer = setTimeout(function () { setOpening(false); }, OPEN_TIMEOUT_MS);
  }

  // A tap on start, a link or the search button: the sound needs this gesture.
  function openWith(msg) {
    if (!connected) return;
    api.startSound();
    setOpening(true);
    api.send(msg);
  }

  function renderStatus() {
    const weak = connected && netWeakNow();
    $('homeStatus').textContent = !connected ? 'กำลังต่อ…' : weak ? 'เน็ตอ่อน' : 'พร้อมใช้';
    $('ready').className = !connected ? 'ready off' : weak ? 'ready weak' : 'ready';
  }

  function netWeakNow() {
    const n = api.netState();
    return netWeak(n.rtts, n.pings, n.now);
  }

  function setDisabled() {
    const all = document.querySelectorAll('#home button, #sheet button, #search button');
    for (let i = 0; i < all.length; i++) {
      if (!all[i].hasAttribute('data-close')) all[i].disabled = !connected || all[i].hasAttribute('data-end');
    }
  }

  function button(cls, label, html) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    if (label) b.setAttribute('aria-label', label);
    if (html) b.innerHTML = html;
    return b;
  }

  function linkRow(link, i, count) {
    const row = document.createElement('div');
    row.className = 'link';
    const go = button('go', '', NAMED_ICONS[link.name] || (FILM_URL.test(link.url) ? FILM : ICONS.globe));
    const name = document.createElement('span');
    name.textContent = link.name;
    go.appendChild(name);
    go.addEventListener('click', function () {
      if (!connected) return;
      if (link.direct) { window.location.href = link.url; return; } // the car's own browser; its Back button returns here
      openWith({ t: 'open', id: link.id });
    });
    row.appendChild(go);
    if (!editing) return row;
    const tools = document.createElement('div');
    tools.className = 'edit';
    [['up', 'เลื่อนขึ้น', -1, i === 0], ['down', 'เลื่อนลง', 1, i === count - 1], ['remove', 'ลบ', 0, false]].forEach(function (a) {
      const b = button(a[0], a[1] + ' ' + link.name, ICONS[a[0]]);
      if (a[3]) b.setAttribute('data-end', '');
      b.addEventListener('click', function () {
        api.send(a[2] ? { t: 'link', op: 'move', id: link.id, by: a[2] } : { t: 'link', op: 'remove', id: link.id });
      });
      tools.appendChild(b);
    });
    row.appendChild(tools);
    return row;
  }

  function renderLinks() {
    const links = data ? data.links : [];
    const key = JSON.stringify([editing, links]);
    if (key === listKey) return;
    listKey = key;
    const top = linksEl.scrollTop;
    linksEl.textContent = '';
    links.forEach(function (l, i) { linksEl.appendChild(linkRow(l, i, links.length)); });
    linksEl.scrollTop = top;
    setDisabled();
  }

  function renderResume() {
    const r = data && data.resume;
    const still = r && data.still;
    if (still && stillImg.getAttribute('src') !== still) stillImg.src = still;
    if (!still) stillImg.removeAttribute('src');
    stillImg.hidden = !still;
    $('scene').style.display = still ? 'none' : '';
    $('startSub').textContent = r ? 'ดู YouTube ต่อจากเดิม' : 'เปิด YouTube';
    $('startTitle').textContent = r ? r.title : '';
    $('startTitle').hidden = !r || !r.title;
    const timed = !!(r && r.positionS !== null && r.durationS > 0);
    $('startProg').hidden = !timed;
    $('startAt').hidden = !timed;
    if (timed) {
      $('startBar').style.width = Math.max(0, Math.min(100, r.positionS / r.durationS * 100)) + '%';
      $('startAt').textContent = 'ค้างไว้ที่ ' + clockText(r.positionS);
    }
    $('startBtn').setAttribute('aria-label', 'เริ่ม ' + $('startSub').textContent + (r && r.title ? ' ' + r.title : '') + (timed ? ' ' + $('startAt').textContent : ''));
  }

  function setEditing(on) {
    editing = on;
    $('editBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('editLabel').textContent = on ? 'เสร็จ' : 'จัดปุ่ม';
    $('forgetBox').hidden = !on;
    askForget(false);
    renderLinks();
  }

  function askForget(on) {
    $('forgetBtn').hidden = on;
    $('forgetAsk').hidden = !on;
    if (on) $('forgetAsk').scrollIntoView({ block: 'nearest' });
  }

  // ---- add sheet and search panel (near the top: the car's keyboard covers the bottom) ----
  function openPanel(el, field) {
    closePanels();
    el.hidden = false;
    homeEl.inert = true;
    field.focus();
  }

  function closePanels() {
    if (sheetEl.hidden && searchEl.hidden) return;
    sheetEl.hidden = true;
    searchEl.hidden = true;
    homeEl.inert = false;
    adding = null;
    $('addForm').reset();
    $('searchForm').reset();
    $('addError').textContent = '';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  // ---- screens ----
  function toHome(m) {
    data = m;
    const changed = screenName !== 'home';
    screenName = 'home';
    keys.close();
    if (adding && m.links.some(function (l) { return adding.indexOf(l.id) < 0; })) closePanels();
    renderResume();
    renderLinks();
    renderStatus();
    homeEl.hidden = false;
    setDisabled();
    return changed;
  }

  function hideAll() {
    setOpening(false);
    closePanels();
    keys.close();
    if (editing) setEditing(false);
    homeEl.hidden = true;
  }

  // Returns 'home' | 'watch' when player.js has to switch its own side, else null.
  function onMessage(m) {
    if (m.t === 'cloudbox') {
      connected = true; // admitted: only now do the buttons work
      if (m.screen === 'watch') { hideAll(); screenName = 'watch'; setDisabled(); return 'watch'; }
      // A home message sent before our "start" arrived: take its news, stay on "opening"; "watch" follows.
      const first = homeEl.hidden || screenName !== 'home';
      toHome(m);
      return first ? 'home' : null;
    }
    if (m.t === 'link' && m.ok === false) {
      adding = null;
      $('addError').textContent = ERRORS[m.reason] || ERRORS.format;
    } else if (m.t === 'field' || m.t === 'typed') keys.onMessage(m);
    return null;
  }

  // 'closed' keeps what is on screen; 'pair' and 'replaced' take all of it away.
  function onState(state) {
    connected = false;
    setOpening(false);
    if (state === 'closed') keys.close();
    else {
      hideAll();
      screenName = 'home';
      data = null;
      listKey = '';
      linksEl.textContent = '';
      stillImg.removeAttribute('src');
    }
    renderStatus();
    setDisabled();
  }

  function init(a) {
    api = a;
    keys.init(a, function () { return connected && screenName === 'watch'; });
    applyNight();
    setInterval(applyNight, 60000);
    if (dark && dark.addEventListener) dark.addEventListener('change', applyNight);
    setInterval(function () { if (!homeEl.hidden) renderStatus(); }, 1000);

    $('startBtn').addEventListener('click', function () { openWith({ t: 'start' }); });
    $('editBtn').addEventListener('click', function () { setEditing(!editing); });
    $('forgetBtn').addEventListener('click', function () { askForget(true); });
    $('forgetNo').addEventListener('click', function () { askForget(false); });
    $('forgetYes').addEventListener('click', function () { api.send({ t: 'forget' }); });
    $('addBtn').addEventListener('click', function () { openPanel(sheetEl, $('addName')); });
    $('findBtn').addEventListener('click', function () { openPanel(searchEl, $('searchText')); });
    const closers = document.querySelectorAll('[data-close]');
    for (let i = 0; i < closers.length; i++) {
      closers[i].addEventListener('click', function () { closePanels(); });
    }
    $('addForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!connected) return;
      $('addError').textContent = '';
      adding = data ? data.links.map(function (l) { return l.id; }) : [];
      api.send({ t: 'link', op: 'add', name: $('addName').value, url: $('addUrl').value, direct: $('addDirect').checked });
    });
    $('searchForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      const q = $('searchText').value.trim();
      if (!q || !connected) return;
      closePanels();
      openWith({ t: 'search', q: q });
    });

    // Typing in a panel is nobody else's business (player.js listens on the document).
    [sheetEl, searchEl].forEach(function (el) {
      el.addEventListener('keydown', function (ev) {
        ev.stopPropagation();
        if (ev.key === 'Escape') closePanels();
      });
    });
    window.addEventListener('pageshow', function (ev) { if (ev.persisted) { setOpening(false); closePanels(); } });
    setDisabled();
  }

  window.CloudboxHome = {
    init: init,
    onMessage: onMessage,
    onState: onState,
    watching: function () { return screenName === 'watch'; }
  };
})();
