// Per-viewer video send state, ported from WebMirror A10 (MIT, Copyright (c) 2026 Daniel Košč): VideoOutbox.kt.
// At most `maxInFlight` frames are unacknowledged. H.264 cannot skip deltas, so when the oldest waiting frame waited
// too long everything waiting is dropped and the viewer resumes at a keyframe.
export const MAX_WINDOW = 270;
const MAX_HOLD_MS = 8000;
const MAX_PENDING = 400;
// What is dropped here leaves a hole: the page follows its sound, so its picture stands still for as long as the hole. Pictures that come
// up to 6 s late it plays fast instead (CATCH_UP_MS in player.js), so they may wait here that much longer than the page holds them.
const CATCH_UP_MS = 1500;
const MAX_PATIENCE_MS = 7500;
const ACK_STALL_MS = 3000;
const HOLD_FALL_MS = 50; // per report (2 s)

/** The page acknowledges only after drawing, so the window grows with the time it holds frames on purpose. */
export function windowFor(base, fps, holdMs) {
  const hold = Math.min(MAX_HOLD_MS, Math.max(0, holdMs));
  return Math.min(base + Math.ceil((fps * hold) / 1000), Math.max(base, MAX_WINDOW));
}

export class VideoOutbox {
  constructor({ maxInFlight = 24, dropAfterMs = 400, fps = 30, startHoldMs = 0 } = {}) {
    this.base = maxInFlight;
    this.dropAfterMs = dropAfterMs;
    this.fps = fps;
    this.pending = [];
    this.inFlight = [];
    this.progressMs = 0;
    this.needsKeyframe = true;
    this.waitIsReset = true;
    this.dropped = 0;
    this.resetDropped = 0;
    this.holdMs = 0;
    this.setHold(startHoldMs);
  }

  /** Grows at once, shrinks slowly: right after a stall the page holds little, and that is when the window is needed. */
  setHold(ms) {
    this.holdMs = Math.min(MAX_HOLD_MS, Math.max(0, ms || 0, this.holdMs - HOLD_FALL_MS));
    this.maxInFlight = windowFor(this.base, this.fps, this.holdMs);
    this.stallMs = ACK_STALL_MS + this.holdMs;
    this.patienceMs = this.holdMs > this.dropAfterMs ? Math.min(this.holdMs + CATCH_UP_MS, MAX_PATIENCE_MS) : this.dropAfterMs;
  }

  oldestWaitMs(now) { return this.pending.length ? now - this.pending[0].atMs : 0; }

  #dropPending(byReset) {
    if (byReset) this.resetDropped += this.pending.length; else this.dropped += this.pending.length;
    this.pending = [];
  }

  /** Adds a packet; true = ask the encoder for a keyframe. */
  offer(p, now) {
    let want = false;
    if (this.oldestWaitMs(now) > this.patienceMs || this.pending.length >= MAX_PENDING) {
      this.#dropPending(false);
      this.needsKeyframe = true;
      this.waitIsReset = false;
      want = true;
    }
    if (p.key) {
      if (this.patienceMs <= this.dropAfterMs) this.#dropPending(false);
      this.needsKeyframe = false;
      this.waitIsReset = false;
      want = false;
    } else if (this.needsKeyframe) {
      if (this.waitIsReset) this.resetDropped++; else this.dropped++;
      return true;
    }
    this.pending.push({ p, atMs: now });
    return want;
  }

  next(now) {
    if (!this.pending.length || this.inFlight.length >= this.maxInFlight) return null;
    const { p } = this.pending.shift();
    if (!this.inFlight.length) this.progressMs = now;
    this.inFlight.push(p.ptsUs);
    return p;
  }

  ack(ptsUs, now) {
    while (this.inFlight.length && this.inFlight[0] <= ptsUs) this.inFlight.shift();
    this.progressMs = now;
  }

  /** Lost acks must not stop the stream for ever; true = ask for a keyframe. */
  checkStall(now) {
    if (!this.inFlight.length || now - this.progressMs <= this.stallMs) return false;
    this.inFlight = [];
    this.progressMs = now;
    if (!this.pending.length) return false;
    this.#dropPending(false);
    this.needsKeyframe = true;
    this.waitIsReset = false;
    return true;
  }

  /** A page that came back and still has everything up to `holdMs` ago: the next picture is the one after its last. */
  resume(holdMs) {
    this.reset();
    this.needsKeyframe = false;
    this.waitIsReset = false;
    this.setHold(holdMs);
  }

  reset() {
    this.#dropPending(true);
    this.inFlight = [];
    this.needsKeyframe = true;
    this.waitIsReset = true;
  }
}
