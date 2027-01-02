import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { fieldKindIn, playStateIn, stillIn } from '../browser/cdp.js';
import { BitrateController } from '../server/bitrate.js';
import { Links } from '../server/links.js';
import { FLAG_KEYFRAME, TYPE_AUDIO, TYPE_VIDEO } from '../server/packet.js';
import { Pairing } from '../server/pairing.js';
import { Resume } from '../server/resume.js';
import { Box } from '../server/screen.js';
import { Viewer } from '../server/viewer.js';

const WATCH = { url: 'https://www.youtube.com/watch?v=abc', title: 'คลิป - YouTube', positionS: 90, durationS: 600, ad: false };

function setup() {
  const calls = [];
  const browser = {
    connected: true, state: null, kind: 'text',
    playState: async () => browser.state,
    still: async () => { calls.push('still'); return Buffer.from('jpg'); },
    pauseAll: async () => { calls.push('pause'); },
    playMain: async () => { calls.push('play'); },
    openOnly: async (url) => { calls.push(`open ${url}`); },
    back: async () => { calls.push('back'); },
    fieldKind: async () => browser.kind,
    field: async () => (browser.kind === 'none' ? { kind: 'none', spots: [] } : { kind: browser.kind, search: true, x: 0.3, y: 0.02, w: 0.2, h: 0.04, spots: [] }),
    focusField: async () => { calls.push('focus'); },
    type: async (text) => { calls.push(`type ${text}`); },
    key: async (name) => { calls.push(`key ${name}`); },
    touch: (e) => calls.push(`touch ${e}`),
    releaseAll: () => calls.push('release'),
  };
  const viewers = new Set();
  const logs = [];
  const box = new Box({
    cfg: { width: 960, height: 664, fps: 30, maxKbps: 1200, maxInFlight: 24, dropAfterMs: 400 }, page: 'abc123', viewers, browser,
    pairing: new Pairing(), links: new Links(), resume: new Resume(), rate: new BitrateController(400, 1200), log: (...a) => logs.push(a.join(' ') + JSON.stringify(a[1] ?? '')),
  });
  const token = box.pairing.attempt(box.pairing.pin).token;
  function connect(hello = {}) {
    const ws = new EventEmitter();
    Object.assign(ws, { readyState: 1, bufferedAmount: 0, sent: [], media: [], closed: null });
    ws.send = (d, done) => { if (typeof d === 'string') ws.sent.push(JSON.parse(d)); else { ws.media.push(d[0]); done?.(); } };
    ws.close = (code) => { ws.closed = code; };
    const v = new Viewer(ws, box);
    viewers.add(v);
    v.say = (m) => ws.emit('message', JSON.stringify(m), false);
    v.say({ t: 'hello', token, ...hello });
    return v;
  }
  return { box, browser, calls, logs, connect };
}

const settle = async (box) => { await box.chain; await new Promise((r) => setImmediate(r)); };
const video = (key) => ({ type: TYPE_VIDEO, flags: key ? FLAG_KEYFRAME : 0, ptsUs: 1, payload: Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f]) });
const audio = { type: TYPE_AUDIO, flags: 0, ptsUs: 1, payload: Buffer.from([1]) };
const screens = (v) => v.ws.sent.filter((m) => m.t === 'cloudbox').map((m) => m.screen);

test('screen: a fresh page is on home, gets hello first and no media', async () => {
  const { box, calls, connect } = setup();
  const v = connect();
  await settle(box);
  assert.deepEqual(v.ws.sent.map((m) => m.t), ['hello', 'cloudbox', 'cloudbox']);
  assert.equal(v.ws.sent[0].page, 'abc123');
  assert.equal(v.ws.sent[1].resume, null);
  assert.equal(v.ws.sent[1].still, null);
  assert.equal(v.ws.sent[1].links.length, 2);
  v.say({ t: 'audio', on: true });
  box.onPacket(video(true)); box.onPacket(video(false)); box.onPacket(audio);
  assert.deepEqual(v.ws.media, []);
  assert.equal(box.codec, 'avc1.42C01F');
  assert.equal(box.gop.length, 2);
  v.say({ t: 'input', e: 'down', id: 1, x: 0.5, y: 0.5 });
  assert.ok(!calls.includes('touch down'));
});

test('screen: start switches to watch, sends the picture and opens YouTube', async () => {
  const { box, calls, logs, connect } = setup();
  const v = connect();
  box.onPacket(video(true));
  v.say({ t: 'audio', on: true });
  v.say({ t: 'start' });
  assert.equal(box.screen, 'watch');
  assert.equal(v.ws.media.length, 1, 'the replayed group of pictures');
  box.onPacket(audio);
  assert.equal(v.ws.media.length, 2);
  await settle(box);
  assert.ok(calls.includes('open https://www.youtube.com/'));
  assert.ok(logs.some((l) => l.startsWith('screen watch') && l.includes('start')));
  v.say({ t: 'input', e: 'down', id: 1, x: 0.5, y: 0.5 });
  assert.ok(calls.includes('touch down'));
});

test('screen: going home saves, pauses, stops the media and sends the home message twice', async () => {
  const { box, browser, calls, connect } = setup();
  const v = connect();
  v.say({ t: 'audio', on: true });
  v.say({ t: 'start' });
  await settle(box);
  browser.state = WATCH;
  calls.length = 0;
  v.ws.sent.length = 0;
  v.ws.bufferedAmount = 1e9; // nothing gets out: it all waits in the server
  box.onPacket(video(true)); box.onPacket(audio);
  v.say({ t: 'home' });
  assert.deepEqual(screens(v), ['home'], 'at once');
  assert.equal(v.audioQ.length + v.outbox.pending.length, 0);
  await settle(box);
  assert.deepEqual(calls, ['still', 'pause']);
  const last = v.ws.sent.at(-1);
  assert.deepEqual(last.resume, { title: 'คลิป', positionS: 90, durationS: 600 });
  assert.equal(last.still, `data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}`);
});

test('screen: start plays the tab that already has the video, else opens it at the second', async () => {
  const { box, browser, calls, connect } = setup();
  browser.state = WATCH;
  const v = connect();
  await settle(box);
  v.say({ t: 'start' });
  await settle(box);
  assert.ok(calls.includes('play'));
  v.say({ t: 'home' });
  await settle(box);
  browser.state = null;
  calls.length = 0;
  v.say({ t: 'start' });
  await settle(box);
  assert.deepEqual(calls, ['open https://www.youtube.com/watch?v=abc&t=90s']);
});

test('screen: home then start at once does not pause the video', async () => {
  const { box, calls, connect } = setup();
  const v = connect();
  v.say({ t: 'start' });
  v.say({ t: 'home' });
  v.say({ t: 'start' });
  await settle(box);
  assert.equal(calls.filter((c) => c === 'pause').length, 0);
});

test('screen: watching:true goes on after a reconnect; without it, or from home, the page starts on home', async () => {
  const { box, connect } = setup();
  const a = connect();
  a.say({ t: 'start' });
  box.left(a, 1006);
  const b = connect({ watching: true });
  assert.deepEqual(screens(b), ['watch']);
  assert.equal(box.screen, 'watch');
  box.left(b, 1006);
  const c = connect();
  assert.deepEqual(screens(c), ['home']);
  await settle(box);
  box.left(c, 1006);
  assert.deepEqual(screens(connect({ watching: true })), ['home']);
});

test('screen: a replaced viewer changes nothing', async () => {
  const { box, calls, connect } = setup();
  const old = connect();
  const now = connect();
  assert.equal(old.ws.closed, 4000);
  await settle(box);
  calls.length = 0;
  for (const m of [{ t: 'start' }, { t: 'open', id: 'x' }, { t: 'search', q: 'x' }, { t: 'link', op: 'remove', id: 'wikipedia' }, { t: 'forget' }, { t: 'back' },
    { t: 'type', text: 'x' }, { t: 'key', key: 'Enter' }, { t: 'hello', watching: true }]) old.say(m);
  await settle(box);
  assert.equal(box.screen, 'home');
  assert.equal(box.links.items.length, 2);
  assert.equal(now.ws.closed, null);
  assert.equal(box.viewer, now);
  assert.deepEqual(calls, []);
});

test('screen: links, a direct one is never opened here, search', async () => {
  const { box, calls, logs, connect } = setup();
  const v = connect();
  v.say({ t: 'link', op: 'add', name: 'ข่าว', url: 'nas' });
  assert.deepEqual(v.ws.sent.at(-1), { t: 'link', ok: false, reason: 'internal' });
  v.say({ t: 'link', op: 'add', name: 'ข่าว', url: 'news.example.com/?k=secret' });
  const added = v.ws.sent.at(-1).links.at(-1);
  assert.equal(added.name, 'ข่าว');
  v.say({ t: 'link', op: 'add', name: 'ไมค์', url: 'mic.example.com', direct: true });
  assert.equal(v.ws.sent.at(-1).links.at(-1).direct, true);
  v.say({ t: 'open', id: 'maps' });
  assert.equal(box.screen, 'home');
  v.say({ t: 'open', id: added.id });
  v.say({ t: 'search', q: '  ลุงตู่ & co  ' });
  v.say({ t: 'search', q: 'x'.repeat(201) });
  await settle(box);
  assert.deepEqual(calls.filter((c) => c.startsWith('open')), [
    'open https://news.example.com/?k=secret',
    `open https://www.youtube.com/results?${new URLSearchParams({ search_query: 'ลุงตู่ & co' })}`,
  ]);
  assert.ok(!logs.join().includes('secret') && !logs.join().includes('ลุงตู่'));
});

test('screen: typing needs a field', async () => {
  const { box, browser, calls, logs, connect } = setup();
  const v = connect();
  v.say({ t: 'start' });
  v.say({ t: 'focus' });
  v.say({ t: 'type', text: 'สวัสดี' });
  v.say({ t: 'key', key: 'Enter' });
  v.say({ t: 'key', key: 'F5' });
  await settle(box);
  assert.deepEqual(v.ws.sent.slice(-2), [{ t: 'field', kind: 'text', search: true, x: 0.3, y: 0.02, w: 0.2, h: 0.04, spots: [], asked: true }, { t: 'typed', ok: true }]);
  assert.deepEqual(calls.slice(-3), ['focus', 'type สวัสดี', 'key Enter']);
  browser.kind = 'none';
  calls.length = 0;
  v.say({ t: 'type', text: 'ลับ' });
  v.say({ t: 'type', text: 'x'.repeat(501) });
  await settle(box);
  assert.deepEqual(v.ws.sent.at(-1), { t: 'typed', ok: false, reason: 'nofield' });
  assert.deepEqual(calls, []);
  browser.connected = false;
  v.say({ t: 'type', text: 'a' });
  await settle(box);
  assert.equal(v.ws.sent.at(-1).reason, 'failed');
  assert.ok(!logs.join().includes('สวัสดี'));
});

test('screen: the page hears of the focused field once, and only while watching', async () => {
  const { box, browser, connect } = setup();
  const v = connect();
  const fields = () => v.ws.sent.filter((m) => m.t === 'field').map((m) => m.kind);
  await box.look();
  assert.deepEqual(fields(), []);
  v.say({ t: 'start' });
  await box.look(); await box.look();
  assert.deepEqual(fields(), ['text']);
  browser.kind = 'none';
  await box.look(); await box.look();
  assert.deepEqual(fields(), ['text', 'none']);
});

test('screen: forget closes every admitted connection', () => {
  const { box, connect } = setup();
  const a = connect();
  const b = connect();
  const stranger = connect({ token: 'no' });
  b.say({ t: 'forget' });
  assert.equal(a.ws.closed, 4001);
  assert.equal(b.ws.closed, 4001);
  assert.equal(stranger.ws.closed, null);
  b.say({ t: 'start' });
  assert.equal(box.screen, 'home');
  assert.deepEqual(connect().ws.sent.map((m) => m.t), ['pair']);
});

test('screen: a wrong PIN says how many tries are left', () => {
  const { box, connect } = setup();
  const v = connect({ token: 'no' });
  v.say({ t: 'pair', pin: box.pairing.pin === '000000' ? '000001' : '000000' });
  assert.deepEqual(v.ws.sent.at(-1), { t: 'pair', reason: 'wrong', pinLength: 6, left: 4 });
  v.say({ t: 'pair', pin: box.pairing.pin });
  assert.deepEqual(screens(v), ['home']);
});

test('screen: the position is saved every tick and when the viewer leaves', async () => {
  const { box, browser, calls, connect } = setup();
  const v = connect();
  v.say({ t: 'start' });
  await settle(box);
  browser.state = WATCH;
  calls.length = 0;
  box.tick();
  box.tick(); // still busy: not queued twice
  await settle(box);
  assert.deepEqual(calls, ['still']);
  box.tick();
  await settle(box);
  assert.deepEqual(calls, ['still'], 'the picture is taken once a minute');
  browser.state = { ...WATCH, positionS: 120 };
  box.left(v, 1006);
  await settle(box);
  assert.equal(box.resume.record.positionS, 120);
  assert.deepEqual(calls, ['still', 'release', 'still']);
});

test('screen: on home every tick pauses again, a page can start playing late', async () => {
  const { box, calls, connect } = setup();
  connect();
  await settle(box);
  calls.length = 0;
  box.tick();
  await settle(box);
  assert.deepEqual(calls, ['pause']);
});

test('screen: with nobody watching the video waits, and goes on when the same page is back', async () => {
  const { box, browser, calls, connect } = setup();
  browser.state = WATCH;
  const v = connect();
  v.say({ t: 'start' });
  await settle(box);
  box.left(v, 1006);
  await settle(box);
  calls.length = 0;
  box.tick(); // a short drop: goes on playing
  await settle(box);
  assert.deepEqual(calls, []);
  box.leftAt -= 31_000;
  box.tick();
  await settle(box);
  box.tick();
  await settle(box);
  assert.deepEqual(calls, ['pause']);
  connect({ watching: true });
  await settle(box);
  assert.deepEqual(calls, ['pause', 'play']);
});

test('page helpers: the kind of the focused field, live streams, the still', () => {
  const doc = (activeElement) => ({ activeElement });
  const input = (type, more) => ({ tagName: 'INPUT', type, ...more });
  assert.equal(fieldKindIn(doc(input('password'))), 'password');
  assert.equal(fieldKindIn(doc(input('search'))), 'text');
  assert.equal(fieldKindIn(doc(input('checkbox'))), 'none');
  assert.equal(fieldKindIn(doc(input('text', { readOnly: true }))), 'none');
  assert.equal(fieldKindIn(doc({ tagName: 'TEXTAREA' })), 'text');
  assert.equal(fieldKindIn(doc({ tagName: 'DIV', isContentEditable: true })), 'text');
  assert.equal(fieldKindIn(doc({ tagName: 'IFRAME' })), 'frame');
  assert.equal(fieldKindIn(doc({ tagName: 'BODY' })), 'none');
  assert.equal(fieldKindIn(doc(null)), 'none');
  assert.equal(fieldKindIn(doc({ tagName: 'X-A', shadowRoot: { activeElement: { tagName: 'X-B', shadowRoot: { activeElement: input('password') } } } })), 'password');
  const v = { currentTime: 3, duration: Infinity };
  assert.equal(playStateIn({ title: 't', querySelector: () => null }, { href: 'u' }, v).durationS, null);
  assert.equal(playStateIn({ title: 't', querySelector: () => null }, { href: 'u' }, null), null);
  const canvas = { getContext: () => ({ drawImage: () => {} }), toDataURL: () => 'data:image/jpeg;base64,AAAA' };
  const page = { createElement: () => canvas };
  assert.equal(stillIn(page, { readyState: 4, videoWidth: 1920, videoHeight: 1080 }), 'AAAA');
  assert.deepEqual([canvas.width, canvas.height], [960, 540]);
  assert.equal(stillIn(page, { readyState: 1, videoWidth: 0 }), null);
  assert.equal(stillIn(page, null), null);
});

test('screen: after a lost connection the page gets exactly what it missed, no keyframe and no second start', () => {
  const { box, connect } = setup();
  box.newRun();
  const put = (from, to) => { for (let i = from; i < to; i++) { box.onPacket({ ...video(i === 0), ptsUs: 100 + i * 10 }); box.onPacket({ ...audio, ptsUs: 101 + i * 10 }); } };
  const a = connect();
  a.say({ t: 'start' });
  a.say({ t: 'audio', on: true });
  put(0, 5);
  box.left(a, 1006);
  put(5, 9);
  const b = connect({ watching: true, resume: { run: box.run, v: 130, a: 121 } });
  const hello = b.ws.sent.findLast((m) => m.t === 'hello');
  assert.equal(hello.resumed, true);
  assert.equal(b.ws.media.filter((t) => t === TYPE_VIDEO).length, 5);
  assert.equal(b.ws.media.filter((t) => t === TYPE_AUDIO).length, 6);
  box.left(b, 1006);
  for (const resume of [{ run: 'other', v: 130, a: 121 }, { run: box.run, v: 131, a: 121 }, { run: box.run, v: 'x' }, 5]) {
    const c = connect({ watching: true, resume });
    assert.equal(c.ws.sent.findLast((m) => m.t === 'hello').resumed, undefined);
    box.left(c, 1006);
  }
});
