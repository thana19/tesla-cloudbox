// Binary WebSocket message: 12-byte big-endian header (type, flags, 2 reserved, 64-bit pts in us) + payload.
export const TYPE_VIDEO = 1;
export const TYPE_AUDIO = 3;
export const FLAG_KEYFRAME = 1;
export const FLAG_OPUS = 2;

export function encodePacket({ type, flags, ptsUs, payload }) {
  const out = Buffer.allocUnsafe(12 + payload.length);
  out[0] = type;
  out[1] = flags;
  out.writeUInt16BE(0, 2);
  out.writeBigUInt64BE(BigInt(ptsUs), 4);
  payload.copy(out, 12);
  return out;
}

/** Splits the capture process's stdout: type, flags, u16 0, u64 pts us, u32 length, payload. */
export class PacketReader {
  constructor(onPacket) { this.onPacket = onPacket; this.buf = Buffer.alloc(0); }

  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    let at = 0;
    while (this.buf.length - at >= 16) {
      const len = this.buf.readUInt32BE(at + 12);
      if (this.buf.length - at < 16 + len) break;
      this.onPacket({
        type: this.buf[at],
        flags: this.buf[at + 1],
        ptsUs: Number(this.buf.readBigUInt64BE(at + 4)),
        payload: Buffer.from(this.buf.subarray(at + 16, at + 16 + len)),
      });
      at += 16 + len;
    }
    if (at) this.buf = this.buf.subarray(at);
  }
}

/** "avc1.PPCCLL" from the SPS of an Annex-B keyframe, or null. */
export function codecFromKeyframe(b) {
  for (let i = 0; i + 6 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && (b[i + 3] & 0x1f) === 7) {
      return 'avc1.' + b.subarray(i + 4, i + 7).toString('hex').toUpperCase();
    }
  }
  return null;
}
