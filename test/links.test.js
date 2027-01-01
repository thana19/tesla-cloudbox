import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkUrl, DEFAULT_LINKS, Links, localLinks, MAX_LINKS } from '../server/links.js';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'cb-')), 'links.json');

test('address: a scheme is added, only http and https without credentials', () => {
  assert.deepEqual(checkUrl(' www.example.com/a '), { ok: true, url: 'https://www.example.com/a' });
  assert.deepEqual(checkUrl('http://example.com:8080'), { ok: true, url: 'http://example.com:8080/' });
  assert.deepEqual(checkUrl('example.com:8080/x'), { ok: true, url: 'https://example.com:8080/x' });
  for (const ok of ['https://8.8.8.8/', 'https://[2606:4700:4700::1111]/', 'https://ข่าว.ไทย/', 'https://example.com./']) assert.equal(checkUrl(ok).ok, true, ok);
  for (const bad of ['', '  ', undefined, 5, 'ftp://example.com', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@example.com', 'file:///etc/passwd',
    'https://user@example.com', 'https://user:pw@example.com', 'https://exa mple.com', `https://example.com/${'a'.repeat(500)}`]) {
    assert.deepEqual(checkUrl(bad), { ok: false, reason: 'format' }, String(bad));
  }
});

test('address: nothing inside a home network', () => {
  for (const bad of ['127.0.0.1', '127.1', 'http://0x7f000001', '0x7f.1', '2130706433', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '100.100.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '127.0.0.1.',
    'http://[::1]', 'http://[::]', 'http://[::ffff:10.0.0.1]', 'http://[::ffff:127.0.0.1]:8080', 'http://[fc00::1]', 'http://[fd7a:115c:a1e0::1]',
    'http://[fe80::1]', 'http://[ff02::1]', 'http://[64:ff9b::a00:1]', 'http://[2002:a00:1::]', 'http://[2001:db8::1]',
    'localhost', 'localhost:8080', 'http://localhost.', 'a.localhost', 'nas.local', 'x.internal', 'metadata.google.internal', 'router.lan', 'a.home.arpa',
    'foo.ts.net', 'foo.tail1234.ts.net.', 'FOO.TS.NET', 'nas', 'http://nas./', 'http://dgx:9001']) {
    assert.deepEqual(checkUrl(bad), { ok: false, reason: 'internal' }, bad);
  }
  for (const ok of ['100.128.0.1', '172.32.0.1', 'https://notlocalhost.com', 'https://ts.network.com', 'https://lan.example']) assert.equal(checkUrl(ok).ok, true, ok);
});

test('links: the defaults; add, move, remove and keep across a restart', () => {
  const file = tmp();
  const a = new Links(file);
  assert.deepEqual(a.items.map((l) => [l.name, l.url, l.direct]), [['Wikipedia', 'https://www.wikipedia.org/', undefined], ['Google Maps', 'https://www.google.com/maps', true]]);
  for (const l of DEFAULT_LINKS) assert.equal(checkUrl(l.url).url, l.url);
  assert.deepEqual(a.add('  ข่าว  ', 'news.example.com'), { ok: true });
  assert.deepEqual(a.add('', 'https://www.example.org/x'), { ok: true });
  assert.deepEqual(a.add('x'.repeat(40), 'https://example.net', true), { ok: true });
  const [, , news, unnamed, long] = a.items;
  assert.equal(news.name, 'ข่าว');
  assert.equal(news.direct, undefined);
  assert.equal(unnamed.name, 'www.example.org');
  assert.equal(long.name.length, 24);
  assert.equal(long.direct, true);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  a.move(news.id, -1);
  assert.deepEqual(a.items.map((l) => l.name).slice(0, 3), ['Wikipedia', 'ข่าว', 'Google Maps']);
  a.move(news.id, 5);
  a.move(a.items[0].id, -1);
  a.move('nobody', 1);
  assert.equal(a.items[0].name, 'Wikipedia');
  a.remove(unnamed.id);
  a.remove('nobody');
  assert.deepEqual(new Links(file).items, a.items);
});

test('links: bad input and the limit of 12', () => {
  const l = new Links();
  assert.deepEqual(l.add('a', 'nas'), { ok: false, reason: 'internal' });
  assert.deepEqual(l.add('a', 'http://10.0.0.1', true), { ok: false, reason: 'internal' }, 'direct links are checked too');
  assert.deepEqual(l.add('a', 'ftp://example.com', true), { ok: false, reason: 'format' });
  assert.equal(l.add(5, 'example.com', 'yes').ok, true);
  assert.equal(l.items.at(-1).direct, undefined, 'only a real true');
  while (l.items.length < MAX_LINKS) assert.equal(l.add('n', 'example.com').ok, true);
  assert.deepEqual(l.add('n', 'example.com'), { ok: false, reason: 'full' });
});

test('links: copy-protected services are always direct', () => {
  for (const url of ['hbomax.com', 'https://play.max.com/', 'www.primevideo.com/x', 'disneyplus.com.', 'https://www.netflix.com/th']) {
    const l = new Links();
    l.add('a', url, false);
    assert.equal(l.items.at(-1).direct, true, url);
  }
  for (const url of ['notmax.com', 'max.com.example.org', 'https://example.com/?u=netflix.com']) {
    const l = new Links();
    l.add('a', url);
    assert.equal(l.items.at(-1).direct, undefined, url);
  }
});

test('links: a missing or broken file gives the defaults', () => {
  const said = [];
  assert.equal(new Links(tmp(), (m) => said.push(m)).items.length, 2);
  for (const bad of ['{', '{}', 'null']) {
    const file = tmp();
    writeFileSync(file, bad);
    assert.equal(new Links(file, (m) => said.push(m)).items.length, 2);
    assert.equal(readFileSync(file, 'utf8'), bad);
  }
  assert.equal(said.length, 4);
  const file = tmp();
  writeFileSync(file, JSON.stringify([null, { id: 'a', name: 'ok', url: 'https://example.com/' }, { id: 'b', name: 'in', url: 'http://10.0.0.1/' }]));
  assert.deepEqual(new Links(file).items.map((l) => l.id), ['a']);
});

test('links: own first buttons from a local file', () => {
  const file = tmp();
  assert.equal(localLinks(file), undefined);
  writeFileSync(file, JSON.stringify([{ id: 'mine', name: 'Mine', url: 'https://mine.example.com/' }]));
  assert.deepEqual(new Links(null, () => {}, localLinks(file)).items.map((l) => l.id), ['mine']);
  assert.equal(new Links(null, () => {}, undefined).items.length, 2);
});
