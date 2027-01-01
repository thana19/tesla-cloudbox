import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = readFileSync(new URL('../web/home/keys.js', import.meta.url), 'utf8');
const { shiftFor, opens, inSpot, change } = new Function(`${src.slice(src.indexOf('// KEYS-MATH-BEGIN'), src.indexOf('// KEYS-MATH-END'))}; return { shiftFor, opens, inSpot, change };`)();
const search = { kind: 'text', x: 0.25, y: 0.02, w: 0.2, h: 0.04 };

test('keys: the picture moves only for a field the keyboard would cover', () => {
  assert.equal(shiftFor(search, 0, 699, 450), 0);
  assert.equal(shiftFor(null, 0, 699, 450), 0);
  const low = { ...search, y: 0.9 };
  const up = shiftFor(low, 0, 699, 450);
  assert.ok(up > 0 && 0.94 * 699 - up <= 450, `${up}`);
});

test('keys: a tap opens it for a field that got the focus or was tapped again', () => {
  assert.equal(opens(search, null, { x: 0.9, y: 0.9 }), true);
  assert.equal(opens(search, search, { x: 0.9, y: 0.9 }), false);
  assert.equal(opens(search, search, { x: 0.3, y: 0.03 }), true);
  assert.equal(opens({ kind: 'frame', x: 0, y: 0, w: 1, h: 1 }, null, { x: 0.3, y: 0.03 }), false, 'an embedded player is no text field');
  assert.equal(inSpot([[0.25, 0.02, 0.2, 0.04]], 0.3, 0.03), true);
  assert.equal(inSpot([[0.25, 0.02, 0.2, 0.04]], 0.3, 0.3), false);
  assert.equal(inSpot(undefined, 0.3, 0.3), false);
});

test('keys: what the car keyboard changed', () => {
  assert.deepEqual(change('', 'ก'), { del: 0, add: 'ก' });
  assert.deepEqual(change('ที', 'ที่'), { del: 0, add: '่' });
  assert.deepEqual(change('bad day', 'bad'), { del: 4, add: '' });
  assert.deepEqual(change('teh', 'the '), { del: 2, add: 'he ' });
});
