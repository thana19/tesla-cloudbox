import { isIP } from 'node:net';

/** Who connected, for the log only (never for a decision). Tailscale puts the visitor's address in X-Forwarded-For. */
export function clientAddress(req) {
  const peer = (req.socket.remoteAddress ?? '?').replace(/^::ffff:/, '');
  const xff = req.headers['x-forwarded-for'];
  if (xff === undefined) return peer;
  const last = String(xff).split(',').at(-1).trim();
  return `${isIP(last) ? last : '?'} via ${peer}`;
}
