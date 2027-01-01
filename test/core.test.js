import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BitrateController } from '../server/bitrate.js';
import { ClockSync } from '../server/clock.js';
import { VideoOutbox, windowFor } from '../server/outbox.js';
import { codecFromKeyframe, encodePacket, PacketReader } from '../server/packet.js';
import { LOCK_MS, Pairing } from '../server/pairing.js';

test('pairing: right PIN gives a token that keeps working', () => {
  const p = new Pairing();
  const r = p.attempt(p.pin);
  assert.ok(r.ok);
  assert.ok(p.isValidToken(r.token));
  for (const bad of [undefined, '', 'x', r.token + '0', 5]) assert.equal(p.isValidToken(bad), false);
});

test('pairing: five wrong PINs lock for 15 minutes, paired devices still get in', () => {
  let now = 1000;
  const p = new Pairing(null, () => now);
  const { token } = p.attempt(p.pin);
  const wrong = p.pin === '000000' ? '000001' : '000000';
  for (let i = 4; i > 0; i--) assert.equal(p.attempt(wrong).left, i);
  assert.equal(p.attempt(wrong).lockedMs, LOCK_MS);
  assert.equal(p.attempt(p.pin).ok, false);
  assert.ok(p.isValidToken(token));
  now += LOCK_MS - 1;
  assert.equal(p.attempt(p.pin).ok, false);
  now += 1;
  assert.ok(p.attempt(p.pin).ok);
});

test('pairing: PIN, devices and lock survive a restart; forgetAll removes every device', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'cb-')), 'p.json');
  const a = new Pairing(f);
  const { token } = a.attempt(a.pin);
  const wrong = a.pin === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) a.attempt(wrong);
  const b = new Pairing(f);
  assert.equal(b.pin, a.pin);
  assert.ok(b.isValidToken(token));
  assert.ok(b.lockedForMs() > 0);
  b.forgetAll();
  assert.equal(new Pairing(f).isValidToken(token), false);
});

const frame = (n, key = false) => ({ ptsUs: n, key });

test('outbox: starts at a keyframe and stops at the window until acknowledged', () => {
  const o = new VideoOutbox({ maxInFlight: 2, dropAfterMs: 400 });
  assert.equal(o.offer(frame(1), 0), true);
  o.offer(frame(2, true), 0); o.offer(frame(3), 0); o.offer(frame(4), 0);
  assert.equal(o.next(0).ptsUs, 2);
  assert.equal(o.next(0).ptsUs, 3);
  assert.equal(o.next(0), null);
  o.ack(3, 10);
  assert.equal(o.next(10).ptsUs, 4);
  assert.equal(o.dropped, 0);
});

test('outbox: frames that waited too long are dropped and a keyframe is wanted', () => {
  const o = new VideoOutbox({ maxInFlight: 1, dropAfterMs: 400 });
  o.offer(frame(1, true), 0); o.next(0);
  o.offer(frame(2), 0);
  assert.equal(o.offer(frame(3), 401), true);
  assert.equal(o.dropped, 2);
  assert.equal(o.offer(frame(4, true), 410), false);
  o.ack(1, 411);
  assert.equal(o.next(411).ptsUs, 4);
});

test('outbox: lost acks do not stop the stream; the window follows the hold', () => {
  const o = new VideoOutbox({ maxInFlight: 1 });
  o.offer(frame(1, true), 0); o.next(0); o.offer(frame(2), 1);
  assert.equal(o.checkStall(3000), false);
  assert.equal(o.checkStall(3001), true);
  assert.equal(windowFor(24, 30, 600), 42);
  assert.equal(windowFor(24, 30, 99999), 120);
});

test('outbox: a stall of two seconds makes no hole in the pictures while the page is behind the sound', () => {
  for (const hold of [800, 1500]) {
    const b = new VideoOutbox({ maxInFlight: 24, dropAfterMs: 400, fps: 30 });
    b.setHold(hold);
    for (let i = 0; i < 150; i++) {
      const now = i * 33.3;
      b.offer({ key: i === 0, ptsUs: i }, now);
      const stalled = now > 1500 && now < 3500;
      while (!stalled && b.next(now));
      if (!stalled) b.ack(i - Math.ceil(hold / 33.3), now);
      b.checkStall(now);
    }
    assert.equal(b.dropped, 0, `hold ${hold}`);
  }
});

test('outbox: a new connection has room for a page that holds its pictures, before its first report', () => {
  const b = new VideoOutbox({ maxInFlight: 24, dropAfterMs: 400, fps: 30, startHoldMs: 1500 });
  let sent = 0;
  for (let i = 0; i < 60; i++) { b.offer({ key: i === 0, ptsUs: i }, i * 33.3); while (b.next(i * 33.3)) sent++; }
  assert.equal(sent, 60);
  assert.equal(b.dropped, 0);
});

test('bitrate: goes down on congestion, not below the floor, and up again when calm', () => {
  const b = new BitrateController(400, 1200);
  let dropped = 0;
  let now = 0;
  const tick = (bad) => { now += 500; if (bad) dropped++; return b.tick(now, { oldestWaitMs: 0, dropped, skipped: 0, decodeQueue: 0 }, 400); };
  for (let i = 0; i < 3; i++) assert.equal(tick(true), null); // grace
  for (let i = 0; i < 40; i++) tick(true);
  assert.equal(b.value, 400);
  for (let i = 0; i < 60; i++) tick(false);
  assert.equal(b.value, 1200);
});

test('clock: the shortest round trip wins and old samples go', () => {
  const c = new ClockSync();
  c.add(0, 0, 100_000, 50); c.add(1, 0, 20_000, 1010);
  assert.equal(c.best(1).offsetUs, 1_000_000);
  assert.equal(c.best(40_000), null);
});

test('packets: any chunking gives the same packets, and the wire header is big-endian', () => {
  const one = Buffer.from([1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 7, 8, 9]);
  const got = [];
  const r = new PacketReader((p) => got.push(p));
  for (const b of Buffer.concat([one, one])) r.push(Buffer.from([b]));
  assert.equal(got.length, 2);
  assert.equal(got[1].ptsUs, 2 ** 32 + 2);
  assert.deepEqual([...encodePacket(got[0])], [...one.subarray(0, 12), 7, 8, 9]);
  assert.equal(codecFromKeyframe(Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 1, 2])), 'avc1.42C01F');
});
