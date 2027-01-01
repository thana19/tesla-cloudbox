import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = readFileSync(new URL('../web/player/player.js', import.meta.url), 'utf8');
const part = (name) => src.slice(src.indexOf(`// ${name}-BEGIN`), src.indexOf(`// ${name}-END`));
const audio = new Function(`${part('AUDIO-MATH')}; return { AUDIO_PROFILES, audioClockCreate, audioSchedule, audioSqueeze, audioClockRestart };`)();
const { touchStep } = new Function(`${part('TOUCH-MATH')}; return { touchStep };`)();

// 20 ms packets over one TCP connection: during a stall nothing arrives, then everything at once.
function play(clock, stalls, seconds) {
  let silence = 0, end = 0;
  for (let i = 0; i < seconds * 50; i++) {
    const pts = i * 0.02;
    let at = pts + 0.13;
    for (const [from, len] of stalls) if (at >= from && at < from + len) at = from + len;
    const r = audio.audioSchedule(clock, at, pts, 0.02);
    if (r.skip) continue;
    if (end && r.when > end + 0.001) silence += r.when - end;
    end = r.when + (0.02 - r.offset) / (r.rate || 1);
  }
  return { cuts: clock.underruns, silence };
}

test('sound: a stall shorter than the buffer is not heard', () => {
  assert.equal(play(audio.audioClockCreate('quality'), [[5, 0.2]], 20).cuts, 0);
});

test('sound: after a cut it goes on at once and the same stall is covered next time', () => {
  const c = audio.audioClockCreate('quality');
  const r = play(c, [[5, 0.9], [20, 0.9], [35, 0.9]], 60);
  assert.equal(r.cuts, 1);
  assert.ok(r.silence < 0.45, `silence ${r.silence}`);
});

test('sound: a very long stall does not leave the sound far behind', () => {
  const c = audio.audioClockCreate('quality');
  play(c, [[5, 8]], 30);
  assert.ok(c.target <= 1.5);
  assert.ok(c.base <= 0.13 + 1.5 + 0.081, `base ${c.base}`);
});

test('sound: a trickling connection gives a few longer pauses, not a stutter', () => {
  const c = audio.audioClockCreate('quality');
  const stalls = [];
  for (let t = 5; t < 9; t += 0.3) stalls.push([t, 0.29]);
  const r = play(c, [[4, 0.95], ...stalls], 30);
  assert.ok(r.cuts <= 3, `cuts ${r.cuts}`);
});

test('sound: one late packet when the buffer shrinks does not move the clock', () => {
  const c = audio.audioClockCreate('quality');
  c.target = 0.5;
  let base = null;
  for (let i = 0; i < 70 * 50; i++) {
    const pts = i * 0.02;
    audio.audioSchedule(c, pts + 0.13 + (i % 50 === 0 ? 0.3 : 0), pts, 0.02);
    if (i === 10) base = c.base;
  }
  assert.equal(c.target, 0.48);
  assert.equal(c.base, base);
  assert.ok(c.silentS < 0.001);
});

test('sound: a buffer that grew for a stall goes back within minutes, without a gap, a jump or a cut', () => {
  const c = audio.audioClockCreate('quality');
  let end = 0, fast = 0;
  const lead = {};
  for (let i = 0; i < 300 * 50; i++) {
    const pts = i * 0.02;
    let at = pts + 0.13 + (i % 7) * 0.004;
    if (at >= 5 && at < 6.6) at = 6.6;
    const r = audio.audioSchedule(c, at, pts, 0.02);
    if (at > 12) {
      assert.ok(!r.skip && r.offset === 0, `sound dropped at ${at}`);
      assert.ok(Math.abs(r.when - end) < 1e-6, `gap ${r.when - end} at ${at}`);
      assert.ok(r.rate >= 1 && r.rate < 1.011, `rate ${r.rate}`);
      if (r.rate > 1) fast++;
    }
    if (!r.skip) end = r.when + (0.02 - r.offset) / r.rate;
    lead[Math.floor(at)] = r.when - at;
  }
  assert.ok(lead[20] > 1.2, `the buffer grew: ${lead[20]}`);
  assert.ok(lead[60] > 1.2, `kept for a while: ${lead[60]}`);
  assert.ok(lead[299] < 0.62, `back to normal: ${lead[299]}`);
  assert.equal(c.underruns, 1);
  assert.ok(fast > 0);
});

test('sound: on a road with many stalls the grown buffer is kept longer each time', () => {
  const c = audio.audioClockCreate('quality');
  const stalls = [];
  for (let t = 30; t < 3500; t += 150) stalls.push([t, 1.5]);
  play(c, stalls, 3600);
  // 24 stalls. Always waiting 60 s gives 24 cuts, never coming down (the old way) 12.
  assert.ok(c.underruns <= 14, `cuts ${c.underruns}`);
});

test('sound: played off faster, one chunk still runs on into the next', () => {
  const rate = 960 / 950;
  const tone = (from) => Float32Array.from({ length: 960 }, (_, k) => Math.sin(2 * Math.PI * 440 * (from + k) / 48000));
  const out = [...audio.audioSqueeze(tone(0), rate), ...audio.audioSqueeze(tone(960), rate)];
  assert.equal(out.length, 1900);
  out.forEach((v, i) => assert.ok(Math.abs(v - Math.sin(2 * Math.PI * 440 * i * rate / 48000)) < 0.001, `sample ${i}`));
});

test('sound: after a stall of seconds it goes on from the newest sound, not seconds behind', () => {
  const c = audio.audioClockCreate('quality');
  const stalls = [[30, 1.6], [31.9, 3.2]];  // a short gasp in between, as on the road on 2027-01-01
  let worst = 0, end = 0, back = 0;
  for (let i = 0; i < 60 * 50; i++) {
    const pts = i * 0.02;
    let at = pts + 0.13;
    for (const [from, len] of stalls) if (at >= from && at < from + len) at = from + len;
    const r = audio.audioSchedule(c, at, pts, 0.02);
    if (r.skip) continue;
    if (at >= 35.1) { worst = Math.max(worst, r.when - at); if (!back) back = r.when; }
    assert.ok(r.when >= end - 1e-6, 'never on top of sound that is already scheduled');
    end = r.when + (0.02 - r.offset) / r.rate;
  }
  assert.ok(worst < 1.8, `sound waiting ${worst}`);
  assert.ok(back - 35.1 < 0.1, `goes on after ${back - 35.1}`);
  assert.ok(c.underruns <= 3, `cuts ${c.underruns}`);
});

test('sound: after a reconnect it does not wait for the buffer that had grown', () => {
  const c = audio.audioClockCreate('quality');
  play(c, [[5, 1.6]], 20);
  assert.ok(c.target > 1.2);
  audio.audioClockRestart(c);
  assert.ok(audio.audioSchedule(c, 30, 25, 0.02).when - 30 <= 0.5);
});

test('sound: a connection that stays seconds slower is accepted, not silent for ever', () => {
  const c = audio.audioClockCreate('quality');
  let played = 0;
  for (let i = 0; i < 60 * 50; i++) {
    const pts = i * 0.02;
    const r = audio.audioSchedule(c, pts + (pts > 20 ? 4 : 0.13), pts, 0.02);
    if (pts > 24 && !r.skip) played++;
  }
  assert.ok(played > 35 * 50, `played ${played}`);
});

test('touch: the picture gets ahead quickly, stays, and falls back without stopping', () => {
  const st = { lead: 0, at: 0, last: -1e9 };
  const early = 600;
  assert.equal(touchStep(st, 100, early), 0);
  st.last = 100;
  let now = 100, shown = 0, prev = null, reached = 0;
  for (; now < 8000; now += 10) {
    const lead = touchStep(st, now, early);
    if (lead === 1 && !reached) reached = now;
    const media = now - early * (1 - lead); // media time on screen
    if (prev !== null) { assert.ok(media >= prev, 'the picture never stops or goes back'); shown++; }
    prev = media;
  }
  assert.ok(reached - 100 <= 220, `reached after ${reached - 100}`);
  assert.equal(st.lead, 0);
  assert.ok(shown > 0);
});
