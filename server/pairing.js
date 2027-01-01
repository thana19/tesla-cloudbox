// A 6-digit PIN once per device; the device then keeps a random token. Only token hashes are stored.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const MAX_WRONG = 5;
export const LOCK_MS = 15 * 60_000;
const MAX_DEVICES = 20;
const hash = (s) => createHash('sha256').update(String(s)).digest();

export class Pairing {
  /** file: where PIN, devices and the lock are kept (null = memory only). now: wall clock, so a restart keeps the lock. */
  constructor(file = null, now = Date.now) {
    this.file = file;
    this.now = now;
    this.state = { pin: null, devices: [], wrong: 0, lockedUntil: 0 };
    if (file) {
      try { Object.assign(this.state, JSON.parse(readFileSync(file, 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    if (!/^\d{6}$/.test(this.state.pin ?? '')) this.newPin();
  }

  #save() {
    if (!this.file) return;
    writeFileSync(this.file + '.tmp', JSON.stringify(this.state), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }

  get pin() { return this.state.pin; }

  newPin() { this.state.pin = String(randomInt(1_000_000)).padStart(6, '0'); this.#save(); return this.state.pin; }

  lockedForMs() { return Math.max(0, this.state.lockedUntil - this.now()); }

  /** Works during a lock too: a paired car must always get in. */
  isValidToken(token) {
    if (typeof token !== 'string' || !token) return false;
    const h = hash(token);
    let ok = false;
    for (const d of this.state.devices) if (timingSafeEqual(h, Buffer.from(d, 'hex'))) ok = true;
    return ok;
  }

  /** { ok, token } | { ok: false, lockedMs, left }. The count is shared by everybody, so more connections do not help. */
  attempt(pin) {
    const locked = this.lockedForMs();
    if (locked > 0) return { ok: false, lockedMs: locked, left: 0 };
    if (typeof pin === 'string' && timingSafeEqual(hash(pin), hash(this.state.pin))) {
      const token = randomBytes(24).toString('hex');
      this.state.devices = [...this.state.devices, hash(token).toString('hex')].slice(-MAX_DEVICES);
      this.state.wrong = 0;
      this.#save();
      return { ok: true, token };
    }
    this.state.wrong++;
    let lockedMs = 0;
    if (this.state.wrong >= MAX_WRONG) {
      this.state.wrong = 0;
      this.state.lockedUntil = this.now() + LOCK_MS;
      lockedMs = LOCK_MS;
    }
    this.#save();
    return { ok: false, lockedMs, left: lockedMs ? 0 : MAX_WRONG - this.state.wrong };
  }

  forgetAll() { this.state.devices = []; this.#save(); }
}
