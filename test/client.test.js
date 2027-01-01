import assert from 'node:assert/strict';
import test from 'node:test';
import { clientAddress } from '../server/client.js';

const req = (remoteAddress, xff) => ({ socket: { remoteAddress }, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });

test('client address: direct, behind the tunnel, forged', () => {
  assert.equal(clientAddress(req('::ffff:172.30.0.1')), '172.30.0.1');
  assert.equal(clientAddress(req('::ffff:172.30.0.3', '203.0.113.7')), '203.0.113.7 via 172.30.0.3');
  assert.equal(clientAddress(req('172.30.0.3', '2001:db8::1')), '2001:db8::1 via 172.30.0.3');
  // Only the last entry was written by our own proxy; the ones before it come from the client.
  assert.equal(clientAddress(req('172.30.0.3', '1.1.1.1, 203.0.113.7')), '203.0.113.7 via 172.30.0.3');
  assert.equal(clientAddress(req('172.30.0.3', 'x\n12-30 fake log line')), '? via 172.30.0.3');
  assert.equal(clientAddress(req(undefined)), '?');
});
