// What the one viewer sees: the home screen (no media) or the browser's picture, and what its buttons do.
import { codecFromKeyframe, FLAG_KEYFRAME, TYPE_AUDIO, TYPE_VIDEO } from './packet.js';
import { resumeFrom, resumeUrl, videoId } from './resume.js';
import { nowMs } from './viewer.js';

const YOUTUBE = 'https://www.youtube.com/';
const STILL_EVERY_MS = 60_000;
const AWAY_MS = 30_000; // nobody watching for this long: the video waits
const MAX_QUERY = 200;
const MAX_TEXT = 500;

export class Box {
  constructor({ cfg, pairing, browser, links, resume, rate, viewers = new Set(), page = '', command = () => {}, log = () => {}, stats = () => {} }) {
    Object.assign(this, { cfg, pairing, browser, links, resume, rate, viewers, page, command, log, logStats: stats });
    this.viewer = null;
    this.screen = 'home';
    this.codec = null;
    this.gop = [];
    this.lastKeyframe = -Infinity;
    this.lastStill = -Infinity;
    this.leftAt = -Infinity;
    this.waiting = false; // paused because nobody was watching
    this.lastField = '';
    this.looking = false;
    this.chain = Promise.resolve(); // everything done to the browser, one after the other
    this.busy = 0;
  }

  get targetText() { return `${this.rate.value}/${this.cfg.maxKbps} kbps`; }

  requestKeyframe() {
    const now = nowMs();
    if (now - this.lastKeyframe < 500) return;
    this.lastKeyframe = now;
    this.command('keyframe');
  }

  hello() {
    const { cfg, codec } = this;
    return {
      t: 'hello', v: 1, mode: codec ? 'h264' : 'paused', codec: codec ?? '', why: 'cloudbox', encoder: 'x264 (sw)', page: this.page,
      width: cfg.width, height: cfg.height, fps: cfg.fps,
      audio: { mode: 'browser', codec: 'opus', sampleRate: 48000, channels: 2, frameMs: 20, profile: 'quality' },
      cfg: { id: 'cloudbox', summary: `x264 inflight${cfg.maxInFlight} drop${cfg.dropAfterMs}ms`, jitterBufferMs: 20, skipLateFrames: 2, pacing: 'immediate' },
      control: { allowed: true, ready: true, ownerPresent: false },
    };
  }

  /** One screen at a time: the newest one gets the picture. */
  admit(v, hello) {
    const old = this.viewer;
    this.viewer = v;
    if (old && old !== v) { old.text({ t: 'denied', reason: 'replaced' }); old.ws.close(4000, 'replaced'); }
    this.rate.reset(nowMs());
    this.log('viewer in', { id: v.id, from: v.from });
    this.arrive(v, hello);
  }

  /** A page that was watching before its connection dropped goes on; every other one starts on the home screen. */
  arrive(v, hello) {
    const { waiting } = this;
    this.waiting = false;
    if (hello?.watching !== true || this.screen !== 'watch') return this.goHome(v);
    this.#showPicture(v);
    if (waiting) this.#run(() => this.browser.playMain());
  }

  greet(v) {
    v.outbox.reset();
    v.text(this.hello());
    for (const p of this.gop) v.video(p);
    this.requestKeyframe();
  }

  #showPicture(v) {
    v.text({ t: 'cloudbox', screen: 'watch' });
    this.lastField = '';
    this.greet(v);
  }

  #toWatch(v, by) {
    if (this.screen !== 'watch') this.log('screen watch', { by });
    this.screen = 'watch';
    this.#showPicture(v);
  }

  goHome(v) {
    if (this.screen !== 'home') this.log('screen home');
    this.screen = 'home';
    v.outbox.reset();
    v.audioQ = [];
    v.text(this.hello()); // the page reloads itself first if it is out of date
    this.#sendHome(v);
    this.#run(async () => {
      await this.#save(true);
      if (this.screen !== 'home') return; // "start" came in between
      await this.browser.pauseAll();
      this.#sendHome(v);
    });
  }

  #sendHome(v) {
    if (v !== this.viewer || this.screen !== 'home') return;
    const { record, still } = this.resume;
    v.text({
      t: 'cloudbox', screen: 'home', links: this.links.items,
      resume: record && { title: record.title, positionS: record.positionS, durationS: record.durationS },
      still: record && still ? `data:image/jpeg;base64,${still.toString('base64')}` : null,
    });
  }

  #run(job) {
    this.busy++;
    this.chain = this.chain.then(job).catch(() => this.log('browser action failed')).finally(() => { this.busy--; });
    return this.chain;
  }

  async #save(withStill) {
    const record = resumeFrom(await this.browser.playState());
    if (!record) return;
    this.resume.save(record);
    if (!withStill && this.resume.still) return;
    const jpeg = await this.browser.still();
    if (!jpeg) return;
    this.lastStill = nowMs();
    this.resume.setStill(jpeg);
  }

  /** Every 10 s. */
  tick() {
    if (this.busy) return;
    if (this.screen === 'home') this.#run(() => this.browser.pauseAll()); // a page that was still loading when "home" came starts playing later
    else if (this.viewer) this.#run(() => this.#save(nowMs() - this.lastStill >= STILL_EVERY_MS));
    else if (!this.waiting && nowMs() - this.leftAt >= AWAY_MS) {
      this.waiting = true;
      this.log('nobody watching: paused');
      this.#run(() => this.browser.pauseAll());
    }
  }

  /** Tells the page which field has the focus: its keyboard comes and goes with it. asked: the viewer that waits for an answer. */
  async look(asked) {
    const v = this.viewer;
    if (!v || this.screen !== 'watch' || (this.looking && !asked)) return;
    this.looking = true;
    const field = await this.browser.field().catch(() => ({ kind: 'none', spots: [] }));
    this.looking = false;
    const text = JSON.stringify(field);
    if (v !== this.viewer || this.screen !== 'watch' || (text === this.lastField && !asked)) return;
    this.lastField = text;
    v.text({ t: 'field', ...field, ...(asked === v && { asked: true }) });
  }

  left(v, code) {
    if (this.viewer !== v) return;
    this.viewer = null;
    this.leftAt = nowMs();
    this.browser.releaseAll();
    this.log('viewer out', { id: v.id, code });
    if (this.screen === 'watch') this.#run(() => this.#save(true));
  }

  /** A button or a typed text of the current viewer. */
  message(v, m) {
    if (v !== this.viewer) return;
    switch (m.t) {
      case 'home': this.goHome(v); break;
      case 'back':
        if (this.screen !== 'watch') this.#toWatch(v, 'back');
        this.#run(() => this.browser.back().then(() => v.text({ t: 'back', ok: true }), () => v.text({ t: 'back', ok: false, reason: 'failed' })));
        break;
      case 'start': this.#start(v); break;
      case 'open': {
        const link = this.links.get(m.id);
        if (link && !link.direct) this.#openFor(v, 'link', link.url); else this.#sendHome(v); // a direct link is the page's own job
        break;
      }
      case 'search': {
        const q = typeof m.q === 'string' ? m.q.trim() : '';
        if (q && q.length <= MAX_QUERY) this.#openFor(v, 'search', `${YOUTUBE}results?${new URLSearchParams({ search_query: q })}`);
        else this.#sendHome(v);
        break;
      }
      case 'link': this.#link(v, m); break;
      case 'forget': this.#forget(); break;
      case 'focus':
        if (this.screen === 'watch') this.#run(async () => { await this.browser.focusField(); await this.look(v); });
        break;
      case 'type': this.#type(v, m.text); break;
      case 'key':
        if (this.screen === 'watch' && (m.key === 'Enter' || m.key === 'Backspace')) this.#run(() => this.browser.key(m.key));
        break;
    }
  }

  #openFor(v, by, url) {
    this.#toWatch(v, by);
    this.#run(() => this.browser.openOnly(url));
  }

  #start(v) {
    this.#toWatch(v, 'start');
    this.#run(async () => {
      const { record } = this.resume;
      const now = record && await this.browser.playState();
      if (now && videoId(now.url) === videoId(record.url)) await this.browser.playMain();
      else await this.browser.openOnly(record ? resumeUrl(record) : YOUTUBE);
    });
  }

  #link(v, m) {
    if (m.op === 'add') {
      const r = this.links.add(m.name, m.url, m.direct);
      if (!r.ok) return v.text({ t: 'link', ok: false, reason: r.reason });
    } else if (m.op === 'remove') this.links.remove(m.id);
    else if (m.op === 'move') this.links.move(m.id, m.by);
    else return;
    this.#sendHome(v);
  }

  #forget() {
    this.pairing.forgetAll();
    this.log('forgot every device');
    for (const v of this.viewers) if (v.admitted) { v.dead = true; v.ws.close(4001, 'forgotten'); }
  }

  #type(v, text) {
    if (typeof text !== 'string' || !text || text.length > MAX_TEXT) return;
    const reply = (reason) => v.text({ t: 'typed', ok: !reason, ...(reason && { reason }) });
    if (this.screen !== 'watch') return reply('nofield');
    this.#run(async () => {
      if (!this.browser.connected) return reply('failed');
      if (await this.browser.fieldKind() === 'none') return reply('nofield');
      await this.browser.type(text).then(() => reply(), () => reply('failed'));
    });
  }

  onPacket(p) {
    const watching = this.screen === 'watch';
    if (p.type === TYPE_AUDIO) { if (watching) this.viewer?.audio(p); return; }
    if (p.type !== TYPE_VIDEO) return;
    p.key = (p.flags & FLAG_KEYFRAME) !== 0;
    if (p.key) {
      const codec = codecFromKeyframe(p.payload);
      if (codec && codec !== this.codec) {
        this.codec = codec;
        this.log('codec', codec);
        if (this.viewer) { this.viewer.outbox.reset(); this.viewer.text(this.hello()); }
      }
      this.gop = [];
    }
    if ((p.key || this.gop.length) && this.gop.length < 300) this.gop.push(p);
    if (watching) this.viewer?.video(p);
  }
}
