import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { Browser } from '../browser/cdp.js';

// Chromium 156 holds a tab opened by window.open() (and the page that opened it) until the debugger lets it run,
// even though auto-attach asks for waitForDebuggerOnStart: false.
test('a new tab is told to run', async () => {
  const http = createServer((req, res) => res.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${http.address().port}/` })));
  const wss = new WebSocketServer({ server: http });
  const told = new Promise((ok) => wss.on('connection', (ws) => ws.on('message', (d) => {
    const m = JSON.parse(d);
    ws.send(JSON.stringify({ id: m.id, result: {} }));
    if (m.method === 'Target.setAutoAttach') ws.send(JSON.stringify({ method: 'Target.attachedToTarget', params: { sessionId: 'S2', targetInfo: { type: 'page', targetId: 'T2' }, waitingForDebugger: false } }));
    if (m.method === 'Runtime.runIfWaitingForDebugger') ok(m.sessionId);
  })));
  await new Promise((ok) => http.listen(0, '127.0.0.1', ok));
  const b = new Browser({ port: http.address().port, width: 960, height: 664 });
  await b.connect();
  const got = await Promise.race([told, new Promise((ok) => setTimeout(() => ok('not told'), 500))]);
  b.ws.terminate(); wss.close(); http.close();
  assert.equal(got, 'S2');
});
