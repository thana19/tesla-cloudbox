// Adaptive bitrate, ported from WebMirror A10 (MIT, Copyright (c) 2026 Daniel Košč): BitrateController.kt.
// Two bad ticks in a row cut the target by a quarter; two calm seconds raise it by a quarter.
const TICK_MS = 500;
const CALM_MS = 2000;
const SETTLE_MS = 1000;
const GRACE_MS = 2000;
const DECODE_QUEUE_LIMIT = 2;

export class BitrateController {
  constructor(floor, ceiling) {
    this.ceiling = ceiling;
    this.floor = Math.min(floor, ceiling);
    this.value = ceiling;
    this.reset(0);
  }

  /** New viewer: its first seconds are not congestion. */
  reset(now) {
    this.holdUntil = now + GRACE_MS;
    this.calmSince = now;
    this.lastChange = -Infinity;
    this.lastCut = -Infinity;
    this.bad = 0;
    this.base = null;
  }

  /** signal: { oldestWaitMs, dropped, skipped, decodeQueue }. Returns the new target when it changed, else null. */
  tick(now, signal, dropAfterMs) {
    let bad = signal.oldestWaitMs > dropAfterMs || signal.decodeQueue > DECODE_QUEUE_LIMIT;
    if (this.base && (signal.dropped > this.base.dropped || signal.skipped > this.base.skipped)) bad = true;
    this.base = { dropped: signal.dropped, skipped: signal.skipped };
    if (now < this.holdUntil) bad = false;
    if (bad) { this.bad++; this.calmSince = now; } else this.bad = 0;
    if (now - this.lastChange < TICK_MS) return null;
    if (bad) {
      if (this.bad < 2 || this.value <= this.floor || now - this.lastCut < SETTLE_MS) return null;
      this.value = Math.max(this.floor, Math.round(this.value * 0.75));
      this.lastChange = this.lastCut = now;
      this.bad = 0;
      return this.value;
    }
    if (this.value < this.ceiling && now - this.calmSince >= CALM_MS) {
      this.value = Math.min(this.ceiling, Math.round(this.value * 1.25));
      this.lastChange = this.calmSince = now;
      return this.value;
    }
    return null;
  }
}
