// Where YouTube was left: /data/resume.json and the picture of that moment in /data/still.jpg.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const HOSTS = new Set(['www.youtube.com', 'm.youtube.com']);

/** The video id of a YouTube watch page, else null. */
export function videoId(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && HOSTS.has(u.hostname) && u.pathname === '/watch' ? u.searchParams.get('v') || null : null;
  } catch { return null; }
}

/** state: { url, title, positionS, durationS, ad } from the page. Returns a record or null (nothing worth keeping). */
export function resumeFrom(state) {
  if (!state || state.ad || !videoId(state.url)) return null;
  const live = !Number.isFinite(state.durationS) || state.durationS <= 0;
  const title = String(state.title ?? '').replace(/^\(\d+\+?\)\s*/, '').replace(/\s*-\s*YouTube$/, '').trim();
  return {
    url: state.url, title,
    positionS: live || !Number.isFinite(state.positionS) ? null : state.positionS,
    durationS: live ? null : state.durationS,
  };
}

export function resumeUrl({ url, positionS, durationS }) {
  const from = new URL(url);
  const to = new URL(from.pathname, from.origin);
  for (const k of ['v', 'list']) if (from.searchParams.get(k)) to.searchParams.set(k, from.searchParams.get(k));
  if (positionS >= 5 && durationS !== null && durationS - positionS > 10) to.searchParams.set('t', `${Math.floor(positionS)}s`);
  return to.href;
}

export class Resume {
  constructor(file = null, log = () => {}) {
    this.file = file;
    this.stillFile = file && join(dirname(file), 'still.jpg');
    this.log = log;
    this.record = null;
    this.still = null; // JPEG bytes of record's video
    if (!file) return;
    try {
      const r = JSON.parse(readFileSync(file, 'utf8'));
      if (!videoId(r?.url)) throw new Error('not a record');
      this.record = r;
    } catch (e) { if (e.code !== 'ENOENT') log('resume: ignored', e.code ?? 'bad file'); }
    try { if (this.record) this.still = readFileSync(this.stillFile); } catch { /* no picture yet */ }
  }

  #write(file, data) {
    if (!file) return;
    try {
      writeFileSync(file + '.tmp', data, { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } catch (e) { this.log('resume: not saved', e.code ?? e.message); }
  }

  save(record) {
    if (this.record && videoId(this.record.url) !== videoId(record.url)) { // the old picture belongs to another video
      this.still = null;
      if (this.stillFile) try { rmSync(this.stillFile, { force: true }); } catch { /* stays on disk */ }
    }
    this.record = { ...record, at: Date.now() };
    this.#write(this.file, JSON.stringify(this.record));
  }

  setStill(jpeg) {
    this.still = jpeg;
    this.#write(this.stillFile, jpeg);
  }
}
