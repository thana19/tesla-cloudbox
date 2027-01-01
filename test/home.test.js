import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = readFileSync(new URL('../web/home/home.js', import.meta.url), 'utf8');
const netWeak = new Function(`${src.slice(src.indexOf('// NET-MATH-BEGIN'), src.indexOf('// NET-MATH-END'))}; return netWeak;`)();
const beat = (from, to) => Array.from({ length: Math.floor((to - from) / 1000) + 1 }, (_, i) => from + i * 1000);

test('weak net: the median of the last 5 round trips over 600 ms', () => {
  assert.equal(netWeak([], [], 0), false);
  assert.equal(netWeak([100, 900, 900, 100, 100], [], 0), false);
  assert.equal(netWeak([100, 900, 900, 900, 100], [], 0), true);
  assert.equal(netWeak([900, 900, 900, 100, 100, 100], [], 0), false, 'only the last five count');
  assert.equal(netWeak([600], [], 0), false);
});

test('weak net: a gap between pings over 2.5 s within the last 15 s', () => {
  assert.equal(netWeak([50], beat(0, 20000), 20500), false);
  const gap = [...beat(0, 10000), ...beat(13000, 30000)];
  assert.equal(netWeak([50], gap.filter((t) => t <= 14000), 14000), true);
  assert.equal(netWeak([50], gap.filter((t) => t <= 28000), 28000), true);
  assert.equal(netWeak([50], gap, 30000), false, 'the gap ended over 15 s ago');
  assert.equal(netWeak([50], beat(0, 5000), 8000), true, 'silent right now');
});
