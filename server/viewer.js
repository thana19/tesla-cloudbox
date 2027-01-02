// One connected car screen: pairing gate, flow control, sound, touches.
import { VideoOutbox } from './outbox.js';
import { ClockSync } from './clock.js';
import { encodePacket } from './packet.js';

export const nowUs = () => Number(process.hrtime.bigint() / 1000n);
export const nowMs = () => performance.now();
const MAX_SOCKET_BYTES = 96 * 1024; // like the 64 KB socket buffer of A10: what waits here can no longer be dropped
const MAX_AUDIO = 600;              // packets of 20 ms: a stall of up to 12 s loses no sound (150 KB)
const START_HOLD_MS = 2500;         // until the page reports: after a reconnect it still holds its pictures this long for the sound
let nextId = 0;

export class Viewer {
  constructor(ws, box, from = '?') {
    this.ws = ws;
    this.from = from;
    this.box = box;
    this.id = ++nextId;
    this.admitted = false;
    this.outbox = new VideoOutbox({ maxInFlight: box.cfg.maxInFlight, dropAfterMs: box.cfg.dropAfterMs, fps: box.cfg.fps, startHoldMs: START_HOLD_MS });
    this.clock = new ClockSync();
    this.audioQ = [];
    this.audioDropped = 0;
    this.wantsAudio = false;
    this.stats = { skipped: 0, decodeQueue: 0, atMs: -Infinity };
    this.lastSeen = nowMs();
    this.budget = 120;
    ws.on('message', (data, binary) => {
      this.lastSeen = nowMs();
      if (binary) return;
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (m && typeof m === 'object') this.#onMessage(m);
    });
  }

  text(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }

  #onMessage(m) {
    if (!this.admitted) {
      if (m.t === 'hello') this.#hello(m);
      else if (m.t === 'pair' && this.pendingHello) this.#pair(m);
      return;
    }
    if (this.box.viewer !== this || this.dead) return; // replaced or forgotten: it changes nothing any more
    const now = nowMs();
    switch (m.t) {
      case 'hello': this.box.arrive(this, m); break;
      case 'ack': if (Number.isFinite(m.pts)) { this.outbox.ack(m.pts, now); this.pump(); } break;
      case 'pong': this.clock.add(now, m.ts, nowUs(), m.pageTs); break;
      case 'kf': this.box.requestKeyframe(); break;
      case 'audio': this.wantsAudio = m.on === true; if (!this.wantsAudio) this.audioQ = []; break;
      case 'view': this.box.log('view', { w: m.w, h: m.h, dpr: m.dpr }); break;
      case 'control': this.text({ t: 'control', on: m.on === true, owner: m.on === true }); break;
      case 'stats': this.#stats(m, now); break;
      case 'input': if (this.box.screen === 'watch') this.#input(m); break;
      case 'home': case 'back': case 'start': case 'open': case 'search': case 'link': case 'forget': case 'focus': case 'type': case 'key':
        this.box.message(this, m);
        break;
    }
  }

  #hello(m) {
    const { pairing } = this.box;
    if (pairing.isValidToken(m.token)) return this.#admit(m);
    this.pendingHello = true;
    this.#askPin(pairing.lockedForMs() > 0 ? 'locked' : 'required', pairing.lockedForMs());
  }

  #askPin(reason, retryInMs = 0, left) { this.text({ t: 'pair', reason, pinLength: 6, ...(retryInMs > 0 && { retryInMs }), ...(reason === 'wrong' && { left }) }); }

  #pair(m) {
    const r = this.box.pairing.attempt(m.pin);
    if (r.ok) { this.box.log('paired', { from: this.from }); this.text({ t: 'paired', token: r.token }); return this.#admit(); }
    this.box.log('wrong pin', { left: r.left, ...(r.lockedMs && { lockedMs: r.lockedMs }), from: this.from });
    this.#askPin(r.lockedMs ? 'locked' : 'wrong', r.lockedMs, r.left);
  }

  #admit(hello) { this.admitted = true; this.box.admit(this, hello); }

  #input(m) {
    const end = m.e === 'up' || m.e === 'cancel';
    if (!end && (m.e !== 'down' && m.e !== 'move')) return;
    if (!end && --this.budget < 0) return;
    if (!Number.isInteger(m.id) || (m.e !== 'cancel' && !(m.x >= 0 && m.x <= 1 && m.y >= 0 && m.y <= 1))) return;
    this.box.browser.touch(m.e, m.id, m.x, m.y);
  }

  #stats(m, now) {
    this.stats = { skipped: (m.skipped | 0) - (m.replaced | 0), decodeQueue: m.decodeQueue | 0, atMs: now };
    this.outbox.setHold(Number(m.holdMs));
    this.box.logStats({
      ...m, e2eRaw: undefined, vid: this.id, target: this.box.targetText, inFlight: this.outbox.inFlight.length, inFlightMax: this.outbox.maxInFlight,
      srvPending: this.outbox.pending.length, srvDropped: this.outbox.dropped, srvResetDropped: this.outbox.resetDropped,
      srvAudioDropped: this.audioDropped, socketBytes: this.ws.bufferedAmount,
    });
    this.pump();
  }

  signal(now) {
    return {
      oldestWaitMs: this.outbox.oldestWaitMs(now), dropped: this.outbox.dropped, skipped: this.stats.skipped,
      decodeQueue: now - this.stats.atMs < 3000 ? this.stats.decodeQueue : 0,
    };
  }

  ping(now) {
    this.budget = 120;
    const best = this.clock.best(now);
    this.text({
      t: 'ping', ts: nowUs(), ...(best && { off: best.offsetUs }), ...(this.clock.lastRttUs >= 0 && { rtt: this.clock.lastRttUs / 1000 }),
      inFlight: this.outbox.inFlight.length, pending: this.outbox.pending.length, kfw: this.outbox.resetDropped, target: this.box.targetText,
    });
  }

  video(p) {
    if (this.outbox.offer(p, nowMs())) this.box.requestKeyframe();
    this.pump();
  }

  audio(p) {
    if (!this.wantsAudio) return;
    this.audioQ.push(p);
    while (this.audioQ.length > MAX_AUDIO) { this.audioQ.shift(); this.audioDropped++; }
    this.pump();
  }

  /** Sound first, then pictures, only while the socket has room. */
  pump() {
    const sent = () => this.pump();
    while (this.ws.readyState === 1 && this.ws.bufferedAmount < MAX_SOCKET_BYTES) {
      const p = this.audioQ.shift() ?? this.outbox.next(nowMs());
      if (!p) return;
      this.ws.send(encodePacket(p), sent);
    }
  }

  tick(now) { if (this.outbox.checkStall(now)) this.box.requestKeyframe(); this.pump(); }
}
