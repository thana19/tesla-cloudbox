import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { Browser } from '../browser/cdp.js';
import { BitrateController } from './bitrate.js';
import { clientAddress } from './client.js';
import { Links, localLinks } from './links.js';
import { PacketReader } from './packet.js';
import { Pairing } from './pairing.js';
import { Resume } from './resume.js';
import { Box } from './screen.js';
import { nowMs, Viewer } from './viewer.js';

const env = (k, d) => Number(process.env[k] ?? d);
const cfg = {
  port: env('PORT', 8080), width: env('WIDTH', 960), height: env('HEIGHT', 664), fps: env('FPS', 30),
  maxKbps: env('MAX_KBPS', 1200), minKbps: env('MIN_KBPS', 400), maxInFlight: env('MAX_IN_FLIGHT', 24), dropAfterMs: env('DROP_AFTER_MS', 400),
};
const DATA = process.env.DATA_DIR ?? './data';
const HOME_URL = process.env.HOME_URL ?? 'https://www.youtube.com/';
const root = new URL('..', import.meta.url).pathname;
mkdirSync(DATA, { recursive: true });

const viewers = new Set();
let capture = null;
const rate = new BitrateController(cfg.minKbps, cfg.maxKbps);

// The car page, read once: hello.page is its hash, so that an open page reloads itself after an update.
const files = Object.fromEntries(Object.entries({
  '/': ['player/index.html', 'text/html; charset=utf-8'], '/player.js': ['player/player.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['player/style.css', 'text/css; charset=utf-8'], '/icon.svg': ['player/icon.svg', 'image/svg+xml'],
  '/home.js': ['home/home.js', 'text/javascript; charset=utf-8'], '/home.css': ['home/home.css', 'text/css; charset=utf-8'],
  '/keys.js': ['home/keys.js', 'text/javascript; charset=utf-8'],
  '/fonts/anuphan-thai.woff2': ['home/fonts/anuphan-thai.woff2', 'font/woff2'], '/fonts/anuphan-latin.woff2': ['home/fonts/anuphan-latin.woff2', 'font/woff2'],
}).map(([url, [file, type]]) => [url, [readFileSync(join(root, 'web', file)), type]]));
const page = createHash('sha256');
for (const [body] of Object.values(files)) page.update(body);

const box = new Box({
  cfg, rate, viewers, log, command,
  page: page.digest('hex').slice(0, 16),
  pairing: new Pairing(join(DATA, 'pairing.json')),
  links: new Links(join(DATA, 'links.json'), log, localLinks()),
  resume: new Resume(join(DATA, 'resume.json'), log),
  browser: new Browser({ width: cfg.width, height: cfg.height, log }),
  stats: (o) => write(`viewer stats ${JSON.stringify(o)}`),
});

function write(line) {
  const t = new Date(Date.now() + 7 * 3600_000).toISOString().slice(5, 23).replace('T', ' ');
  console.log(`${t} ${line}`);
  appendFile(join(DATA, 'cloudbox.log'), `${t} ${line}\n`, () => {});
}
function log(what, o) { write(o === undefined ? what : `${what} ${typeof o === 'string' ? o : JSON.stringify(o)}`); }

function command(line) { if (capture?.stdin.writable) capture.stdin.write(line + '\n'); }

/** Keeps a child process running; start(child) is called for every new one. */
function keep(name, cmd, args, start) {
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => { if (name !== 'chromium' || process.env.DEBUG) log(name, d.toString().trim().slice(0, 500)); });
  child.on('error', (e) => log(name, e.message));
  child.on('exit', (code, sig) => { log(`${name} ended`, { code, sig }); if (!stopping) setTimeout(() => keep(name, cmd, args, start), 1500); });
  start(child);
  children.set(name, child);
}
const children = new Map();
let stopping = false;
/** Chromium closes by itself first, so that its cookies and history reach the disk; docker stop waits 10 s. */
async function stop() {
  if (stopping) return;
  stopping = true;
  const chromium = children.get('chromium');
  const gone = chromium.exitCode !== null || chromium.signalCode !== null ? null : new Promise((r) => chromium.once('exit', r));
  if (gone) {
    if (box.browser.connected) box.browser.send('Browser.close').catch(() => {}); else chromium.kill('SIGTERM');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 7000))]);
  }
  for (const c of children.values()) c.kill('SIGTERM');
  setTimeout(() => process.exit(0), 300);
}
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, stop);

keep('capture', 'python3', [join(root, 'media/capture.py')], (c) => {
  capture = c;
  box.newRun();
  const reader = new PacketReader((p) => box.onPacket(p));
  c.stdout.on('data', (d) => reader.push(d));
  command(`bitrate ${rate.value}`);
});

keep('chromium', process.env.CHROMIUM ?? 'chromium', [
  '--kiosk', `--window-size=${cfg.width},${cfg.height}`, '--window-position=0,0', '--no-first-run', '--no-default-browser-check',
  '--disable-session-crashed-bubble', '--hide-crash-restore-bubble', '--disable-infobars', '--disable-dev-shm-usage', '--touch-events=enabled',
  '--autoplay-policy=no-user-gesture-required', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9222', '--lang=th',
  `--user-data-dir=${join(DATA, 'profile')}`, ...(process.env.CHROMIUM_FLAGS ?? '').split(' ').filter(Boolean), HOME_URL,
], (c) => {
  c.stdout.resume();
  (async function attach() {
    for (let i = 0; i < 60 && c.exitCode === null; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try { await box.browser.connect(); log('browser connected'); return; } catch { /* still starting */ }
    }
    if (c.exitCode === null) { log('browser did not answer'); c.kill('SIGKILL'); }
  })();
});

// ---- web ----
const http = createServer((req, res) => {
  const f = Object.hasOwn(files, req.url.split('?')[0]) && files[req.url.split('?')[0]];
  if (req.url === '/healthz') { res.writeHead(box.codec && box.browser.connected ? 200 : 503).end(); return; }
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404).end(); return; }
  res.writeHead(200, {
    'content-type': f[1], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  });
  res.end(req.method === 'HEAD' ? undefined : f[0]);
});

const MAX_CONNECTIONS = 20;
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 16 * 1024, perMessageDeflate: false });
wss.on('connection', (ws, req) => {
  if (viewers.size >= MAX_CONNECTIONS) { ws.close(1013); return; }
  req.socket.setNoDelay(true);
  const v = new Viewer(ws, box, clientAddress(req));
  viewers.add(v);
  const late = setTimeout(() => { if (!v.admitted) ws.terminate(); }, 120_000);
  ws.on('error', () => {});
  ws.on('close', (code) => {
    clearTimeout(late);
    viewers.delete(v);
    box.left(v, code);
  });
});

setInterval(() => {
  const now = nowMs();
  for (const v of viewers) if (v.admitted && now - v.lastSeen > 10_000) { log('viewer silent', { id: v.id }); v.ws.terminate(); }
  box.viewer?.ping(now);
}, 1000);
setInterval(() => {
  const v = box.viewer;
  if (!v) return;
  const now = nowMs();
  v.tick(now);
  const kbps = rate.tick(now, v.signal(now), cfg.dropAfterMs);
  if (kbps !== null) { command(`bitrate ${kbps}`); log('bitrate', box.targetText); }
}, 500);
setInterval(() => box.tick(), 10_000);
setInterval(() => box.look(), 300);

http.listen(cfg.port, () => log('listening', { port: cfg.port }));
