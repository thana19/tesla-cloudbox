// Controls Chromium through the DevTools protocol (port 9222, loopback inside the container only).
import WebSocket from 'ws';

const CALL_MS = 3000;
const NAVIGATE_MS = 10_000;
const KEYS = { Enter: { vk: 13, text: '\r' }, Backspace: { vk: 8 } };

export class Browser {
  constructor({ port = 9222, width, height, log = () => {} }) {
    Object.assign(this, { port, width, height, log });
    this.pages = [];          // attached pages, the newest last: that one is on screen and gets the touches
    this.points = new Map();
    this.waiting = new Map();
    this.nextId = 0;
  }

  async connect() {
    const r = await fetch(`http://127.0.0.1:${this.port}/json/version`);
    const { webSocketDebuggerUrl } = await r.json();
    const ws = new WebSocket(webSocketDebuggerUrl, { perMessageDeflate: false });
    await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail); });
    ws.on('error', () => {});
    ws.on('message', (m) => this.#onMessage(JSON.parse(m)));
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.pages = [];
      this.points.clear();
      for (const w of this.waiting.values()) w.fail(new Error('browser gone'));
      this.waiting.clear();
    });
    this.ws = ws;
    await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'page' }] });
  }

  get connected() { return !!this.ws; }
  get page() { return this.pages.at(-1); }

  send(method, params = {}, sessionId, timeoutMs = 0) {
    return new Promise((ok, fail) => {
      if (!this.ws) return fail(new Error('browser not connected'));
      const id = ++this.nextId;
      if (timeoutMs) {
        const timer = setTimeout(() => { this.waiting.delete(id); fail(new Error('browser did not answer')); }, timeoutMs);
        this.waiting.set(id, { ok: (r) => { clearTimeout(timer); ok(r); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      } else this.waiting.set(id, { ok, fail });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  #onMessage(m) {
    if (m.id) {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (w) m.error ? w.fail(new Error(m.error.message)) : w.ok(m.result);
    } else if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'page') {
      this.points.clear();
      this.pages.push({ sessionId: m.params.sessionId, targetId: m.params.targetInfo.targetId });
      // Without this Chromium 156 freezes a tab opened by window.open() and the page that opened it, whatever waitForDebuggerOnStart says.
      this.send('Runtime.runIfWaitingForDebugger', {}, m.params.sessionId).catch(() => {});
    } else if (m.method === 'Target.detachedFromTarget') {
      this.pages = this.pages.filter((p) => p.sessionId !== m.params.sessionId);
      this.points.clear();
      if (this.page) this.send('Target.activateTarget', { targetId: this.page.targetId }).catch(() => {});
    }
  }

  #page(method, params) {
    if (!this.page) return Promise.reject(new Error('no page'));
    return this.send(method, params, this.page.sessionId);
  }

  open(url) { return this.#page('Page.navigate', { url }); }

  async back() {
    const h = await this.#page('Page.getNavigationHistory');
    if (h.currentIndex > 0) await this.#page('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id });
    else if (this.pages.length > 1) await this.send('Target.closeTarget', { targetId: this.page.targetId });
  }

  /** e: down | move | up | cancel; x, y are 0..1 of the picture. */
  touch(e, id, x, y) {
    const known = this.points.has(id);
    if (e === 'down') { if (this.points.size >= 10) return; } else if (!known) return;
    if (e === 'down' || e === 'move') this.points.set(id, { id, x: x * this.width, y: y * this.height });
    else if (e === 'cancel') this.points.clear();
    else this.points.delete(id);
    const type = { down: 'touchStart', move: 'touchMove', up: 'touchEnd', cancel: 'touchCancel' }[e];
    this.#page('Input.dispatchTouchEvent', { type, touchPoints: [...this.points.values()] }).catch((err) => this.log('touch', err.message));
  }

  releaseAll() { for (const id of [...this.points.keys()]) { this.touch('cancel', id); break; } }

  type(text) { return this.#page('Input.insertText', { text }); }

  // ---- the home screen's needs: none of these throws when the browser or the page is gone ----

  /** The value of the expression in the page on screen (or in the given session), else null. */
  async evaluate(expression, sessionId = this.page?.sessionId) {
    if (!sessionId) return null;
    try {
      const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sessionId, CALL_MS);
      return r.exceptionDetails ? null : r.result.value ?? null;
    } catch { return null; }
  }

  playState() { return this.evaluate(`(${playStateIn})(document, location, (${mainVideoIn})(document))`); }

  async pauseAll() { await Promise.all(this.pages.map((p) => this.evaluate(`(${pauseIn})(document)`, p.sessionId))); }

  async playMain() { await this.evaluate(`(${mainVideoIn})(document)?.play().catch(() => {}); 1`); }

  /** JPEG of the main video's picture, else null. Not Page.captureScreenshot: that flashes in the stream for one frame. */
  async still() {
    const data = await this.evaluate(`(${stillIn})(document, (${mainVideoIn})(document))`);
    return data ? Buffer.from(data, 'base64') : null;
  }

  async fieldKind() { return await this.evaluate(`(${fieldKindIn})(document)`) ?? 'none'; }

  /** The field that has the focus: {kind, search, x, y, w, h}, and the places of all fields in sight: spots [[x, y, w, h]]. 0..1 of the picture. */
  async field() { return await this.evaluate(`(${fieldIn})(document, ${fieldKindIn})`) ?? { kind: 'none', spots: [] }; }

  /** Puts the focus into the field one most likely wants to type in (a search field first). */
  async focusField() { await this.evaluate(`(${focusFieldIn})(document, ${fieldKindIn})`); }

  /** name: Enter | Backspace. */
  async key(name) {
    const k = KEYS[name];
    const sessionId = this.page?.sessionId;
    if (!k || !sessionId) return false;
    const event = { key: name, code: name, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
    try {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(k.text && { text: k.text, unmodifiedText: k.text }) }, sessionId, CALL_MS);
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event }, sessionId, CALL_MS);
      return true;
    } catch { return false; }
  }

  /** Shows url in the tab on screen and closes the others. */
  async openOnly(url) {
    const page = this.page;
    if (!page) return false;
    for (const p of this.pages) if (p !== page) this.send('Target.closeTarget', { targetId: p.targetId }, undefined, CALL_MS).catch(() => {});
    try {
      await this.send('Page.navigate', { url }, page.sessionId, NAVIGATE_MS);
      return true;
    } catch { return false; }
  }
}

// ---- run inside the page (sent as text, so they use only their arguments) ----

/** The biggest <video> that has something loaded. */
export function mainVideoIn(doc) {
  let best = null;
  let size = -1;
  for (const v of doc.querySelectorAll('video')) {
    const s = v.clientWidth * v.clientHeight;
    if (v.readyState > 0 && s > size) { best = v; size = s; }
  }
  return best;
}

export function playStateIn(doc, loc, v) {
  if (!v) return null;
  // YouTube's live streams can report a finite duration, its player marks them.
  const live = !Number.isFinite(v.duration) || !!doc.querySelector('.ytp-time-display.ytp-live');
  return { url: loc.href, title: doc.title, positionS: v.currentTime, durationS: live ? null : v.duration, ad: !!doc.querySelector('.ad-showing') };
}

function pauseIn(doc) {
  for (const m of doc.querySelectorAll('video, audio')) m.pause();
  for (const f of doc.querySelectorAll('iframe')) if (f.contentDocument) pauseIn(f.contentDocument); // same origin only
  return true;
}

/** The video's current picture as base64 JPEG, at most 960 px wide, else null (also when the page may not read it: evaluate catches). */
export function stillIn(doc, v) {
  if (!v || v.readyState < 2 || !v.videoWidth) return null;
  const c = doc.createElement('canvas');
  c.width = Math.min(960, v.videoWidth);
  c.height = Math.round(c.width * v.videoHeight / v.videoWidth);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7).split(',')[1] || null;
}

/** 'password' | 'text' | 'frame' | 'none' for the element that would get the typing. */
export function fieldKindIn(doc) {
  let e = doc.activeElement;
  while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  if (!e) return 'none';
  if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') return 'frame';
  if (e.isContentEditable) return 'text';
  if (e.disabled || e.readOnly) return 'none';
  if (e.tagName === 'TEXTAREA') return 'text';
  if (e.tagName !== 'INPUT') return 'none';
  if (e.type === 'password') return 'password';
  return ['text', 'search', 'email', 'url', 'tel', 'number'].includes(e.type) ? 'text' : 'none';
}

const SEARCH = String.raw`/search|query|ค้นหา|^q$/i`;

const USABLE = `(e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 20 || r.height < 8 || r.bottom <= 0 || r.top >= doc.defaultView.innerHeight || r.right <= 0 || r.left >= doc.defaultView.innerWidth) return false;
    if (doc.defaultView.getComputedStyle(e).visibility !== 'visible') return false;
    return kindIn({ activeElement: e }) !== 'none';
  }`;

/** kindIn: fieldKindIn. */
export const fieldIn = `(doc, kindIn) => {
  const usable = ${USABLE};
  const kind = kindIn(doc);
  let e = doc.activeElement;
  while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  const W = doc.defaultView.innerWidth, H = doc.defaultView.innerHeight;
  const part = (v) => Math.round(v * 1000) / 1000;
  const place = (r) => [part(r.left / W), part(r.top / H), part(r.width / W), part(r.height / H)];
  const onTop = (f) => { // not under a dialog or a video
    const r = f.getBoundingClientRect();
    const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (f.contains(hit) || hit.contains(f));
  };
  const spots = [...doc.querySelectorAll('input, textarea, [contenteditable]')].filter((f) => usable(f) && onTop(f)).slice(0, 12).map((f) => place(f.getBoundingClientRect()));
  if (kind === 'none') return { kind, spots };
  const [x, y, w, h] = place(e.getBoundingClientRect());
  const search = e.type === 'search' || [e.name, e.id, e.placeholder, e.getAttribute('aria-label'), e.getAttribute('role')].some((t) => ${SEARCH}.test(t || ''));
  return { kind, search, x, y, w, h, spots };
}`;

/** The field in use, else a search field, else the first one in sight. A full-screen video hides them all: it is left first. */
export const focusFieldIn = `async (doc, kindIn) => {
  const usable = ${USABLE};
  const isSearch = (e) => e.type === 'search' || [e.name, e.id, e.placeholder, e.getAttribute('aria-label'), e.getAttribute('role')].some((t) => ${SEARCH}.test(t || ''));
  if (doc.fullscreenElement) {
    await doc.exitFullscreen().catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
  }
  let e = null;
  if (kindIn(doc) !== 'none') {
    e = doc.activeElement;
    while (e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  } else {
    const all = [...doc.querySelectorAll('input, textarea, [contenteditable]')].filter(usable);
    e = all.find(isSearch) || all[0];
  }
  if (!e || e.tagName === 'IFRAME') return false;
  e.focus();
  if (isSearch(e) && e.select) e.select(); // typing replaces the last search
  return true;
}`;
