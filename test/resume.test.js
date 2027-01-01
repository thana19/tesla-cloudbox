import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Resume, resumeFrom, resumeUrl } from '../server/resume.js';

const state = { url: 'https://www.youtube.com/watch?v=abc&list=PL1&t=5s&pp=x', title: '(4) เพลงเก่า - YouTube', positionS: 760.9, durationS: 1700, ad: false };

test('resume: only a YouTube watch page without an ad is kept', () => {
  assert.deepEqual(resumeFrom(state), { url: state.url, title: 'เพลงเก่า', positionS: 760.9, durationS: 1700 });
  assert.ok(resumeFrom({ ...state, url: 'https://m.youtube.com/watch?v=abc' }));
  for (const url of ['https://www.youtube.com/', 'https://www.youtube.com/watch', 'http://www.youtube.com/watch?v=a', 'https://music.youtube.com/watch?v=a',
    'https://youtube.com.example.com/watch?v=a', 'https://www.youtube.com/shorts/a', 'about:blank', '']) {
    assert.equal(resumeFrom({ ...state, url }), null, url);
  }
  assert.equal(resumeFrom({ ...state, ad: true }), null);
  assert.equal(resumeFrom(null), null);
});

test('resume: a live stream has no position', () => {
  for (const durationS of [null, undefined, Infinity, NaN]) {
    const r = resumeFrom({ ...state, durationS });
    assert.equal(r.positionS, null);
    assert.equal(r.durationS, null);
    assert.equal(resumeUrl(r), 'https://www.youtube.com/watch?v=abc&list=PL1');
  }
});

test('resume: the address carries v, list and the second; none near the start or the end', () => {
  const at = (positionS) => resumeUrl(resumeFrom({ ...state, positionS }));
  assert.equal(at(760.9), 'https://www.youtube.com/watch?v=abc&list=PL1&t=760s');
  assert.equal(at(4.9), 'https://www.youtube.com/watch?v=abc&list=PL1');
  assert.equal(at(5), 'https://www.youtube.com/watch?v=abc&list=PL1&t=5s');
  assert.equal(at(1690), 'https://www.youtube.com/watch?v=abc&list=PL1');
  assert.equal(at(1689), 'https://www.youtube.com/watch?v=abc&list=PL1&t=1689s');
});

test('resume: record and picture survive a restart; another video drops the picture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-'));
  const a = new Resume(join(dir, 'resume.json'));
  assert.equal(a.record, null);
  a.save(resumeFrom(state));
  a.setStill(Buffer.from('jpeg'));
  assert.equal(statSync(join(dir, 'still.jpg')).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, 'resume.json')).mode & 0o777, 0o600);
  const b = new Resume(join(dir, 'resume.json'));
  assert.equal(b.record.title, 'เพลงเก่า');
  assert.ok(b.record.at > 0);
  assert.equal(String(b.still), 'jpeg');
  b.save(resumeFrom({ ...state, positionS: 800 }));
  assert.ok(b.still);
  b.save(resumeFrom({ ...state, url: 'https://www.youtube.com/watch?v=other' }));
  assert.equal(b.still, null);
  assert.equal(existsSync(join(dir, 'still.jpg')), false);
});
