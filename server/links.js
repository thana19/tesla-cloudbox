// The shortcut buttons of the home screen (/data/links.json) and the check of a new address.
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';

export const MAX_LINKS = 12;
const MAX_NAME = 24;
const MAX_URL = 500;
// direct: the car's own browser goes there (it has the car's microphone), not Cloudbox's.
export const DEFAULT_LINKS = [
  { id: 'wikipedia', name: 'Wikipedia', url: 'https://www.wikipedia.org/' },
  { id: 'maps', name: 'Google Maps', url: 'https://www.google.com/maps', direct: true },
];
// Copy-protected video does not play through Cloudbox: added sites with such a host (or a subdomain of it) are always direct.
const DRM_HOST = /(^|\.)(hbomax\.com|max\.com|primevideo\.com|disneyplus\.com|netflix\.com)\.?$/;

// Not for a browser that sits inside a home network. BlockList checks IPv4-mapped IPv6 against the IPv4 rules.
const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  blocked.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) blocked.addSubnet(net, bits, 'ipv6');
const global6 = new BlockList(); // the only IPv6 space with public addresses, and the mapped IPv4 ones judged above
global6.addSubnet('2000::', 3, 'ipv6');
global6.addSubnet('::ffff:0:0', 96, 'ipv6');

const INTERNAL_NAME = /(^|\.)(localhost|local|internal|lan|home\.arpa|ts\.net)$/;

function internalHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const ip = isIP(host);
  if (ip === 4) return blocked.check(host, 'ipv4');
  if (ip === 6) return !global6.check(host, 'ipv6') || blocked.check(host, 'ipv6');
  return !host.includes('.') || INTERNAL_NAME.test(host);
}

/** { ok: true, url } or { ok: false, reason: 'format' | 'internal' }. Names that resolve to private addresses are left to the firewall. */
export function checkUrl(text) {
  const no = (reason) => ({ ok: false, reason });
  let s = typeof text === 'string' ? text.trim() : '';
  if (!s || s.length > MAX_URL) return no('format');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return no('format'); // javascript:, data:, mailto: (a digit means host:port)
    s = `https://${s}`;
  }
  let u;
  try { u = new URL(s); } catch { return no('format'); }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || u.href.length > MAX_URL) return no('format');
  return internalHost(u.hostname) ? no('internal') : { ok: true, url: u.href };
}

/** Your own first buttons: a list like DEFAULT_LINKS in links.local.json next to this file (not in git). */
export function localLinks(file = new URL('./links.local.json', import.meta.url)) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
}

const cut = (s) => Array.from(s).slice(0, MAX_NAME).join('').trim();

export class Links {
  constructor(file = null, log = () => {}, defaults = DEFAULT_LINKS) {
    this.file = file;
    this.log = log;
    this.items = defaults.map((l) => ({ ...l }));
    if (!file) return;
    try {
      const list = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(list)) throw new Error('not a list');
      this.items = list.filter((l) => typeof l?.id === 'string' && typeof l.name === 'string' && checkUrl(l.url).ok)
        .slice(0, MAX_LINKS).map(({ id, name, url, direct }) => ({ id, name, url, ...(direct === true && { direct }) }));
    } catch (e) { log('links: using the defaults', e.code ?? 'bad file'); }
  }

  #save() {
    if (!this.file) return;
    try {
      writeFileSync(this.file + '.tmp', JSON.stringify(this.items), { mode: 0o600 });
      renameSync(this.file + '.tmp', this.file);
    } catch (e) { this.log('links: not saved', e.code ?? e.message); }
  }

  get(id) { return this.items.find((l) => l.id === id); }

  /** { ok: true } or { ok: false, reason: 'format' | 'internal' | 'full' }. */
  add(name, url, direct) {
    const checked = checkUrl(url);
    if (!checked.ok) return checked;
    if (this.items.length >= MAX_LINKS) return { ok: false, reason: 'full' };
    const { hostname } = new URL(checked.url);
    const label = cut(typeof name === 'string' ? name.trim() : '') || cut(hostname);
    const own = direct === true || DRM_HOST.test(hostname);
    this.items.push({ id: randomBytes(6).toString('hex'), name: label, url: checked.url, ...(own && { direct: true }) });
    this.#save();
    return { ok: true };
  }

  remove(id) {
    this.items = this.items.filter((l) => l.id !== id);
    this.#save();
  }

  move(id, by) {
    const i = this.items.findIndex((l) => l.id === id);
    const j = i + by;
    if (i < 0 || (by !== 1 && by !== -1) || j < 0 || j >= this.items.length) return;
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
    this.#save();
  }
}
