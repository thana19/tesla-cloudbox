// Offset between the server clock and the page clock from ping/pong round trips; the shortest one of 30 s wins.
const WINDOW_MS = 30_000;

export class ClockSync {
  constructor() { this.samples = []; this.lastRttUs = -1; }

  add(now, sentUs, recvUs, pageMs) {
    const rtt = recvUs - sentUs;
    if (!(rtt >= 0 && rtt <= 10_000_000) || !Number.isFinite(pageMs)) return;
    this.samples.push({ now, rtt, offsetUs: Math.round(pageMs * 1000 - (sentUs + rtt / 2)) });
    this.lastRttUs = rtt;
  }

  best(now) {
    this.samples = this.samples.filter((s) => now - s.now <= WINDOW_MS);
    return this.samples.reduce((b, s) => (!b || s.rtt <= b.rtt ? s : b), null);
  }
}
