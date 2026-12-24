// Admission to the stick. Every browser database has its own key pair. The stick lets it in only after a press of button A, and from then on
// both sides prove on every connection that they hold the secret both keys have in common. Counterpart: firmware/probe/main/peers.c
const enc = s => new TextEncoder().encode(s);
export const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export const unhex = s => { if (!/^([0-9a-f]{2})*$/.test(s)) throw new Error('Unerwartete Antwort des Sticks'); return Uint8Array.from(s.match(/../g) ?? [], x => parseInt(x, 16)); };
export function hmac(key, text) {
  const k = new Uint8Array(128); k.set(key.length > 128 ? nacl.hash(key) : key);
  const run = (pad, m) => { const b = new Uint8Array(128 + m.length); for (let i = 0; i < 128; i++) b[i] = k[i] ^ pad; b.set(m, 128); return nacl.hash(b); };
  return run(0x5c, run(0x36, enc(text)));
}
export const shared = (sec, pubHex) => nacl.scalarMult(sec, unhex(pubHex));
export const proof = (secret, label, text) => hex(hmac(secret, `${label}|${text}`).subarray(0, 16));
/** The stick shows the same six digits. Different digits: somebody is in between. */
export function admitCode(stickPub, myPub) { const d = nacl.hash(enc(`nexus-pair|${stickPub}|${myPub}`)), n = i => String((d[i] * 256 + d[i + 1]) % 1000).padStart(3, '0'); return `${n(0)} ${n(2)}`; }
export function parseSession(text) {
  const [session, first, nonce, pub, state, mac, busy, rest] = text.trim().split(' ');
  if (!pub) throw new Error('Auf dem Stick läuft eine ältere NEXUS-Version. Aktualisiere ihn mit dem Windows-Paket');
  if (!/^[0-9a-f]{8}$/.test(session) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(pub)) throw new Error('Unerwartete Antwort des Sticks');
  return { session, first: +first, nonce, pub, state: +state, mac, busy: busy && busy !== '-' ? busy : null, rest: /^[0-9a-f]{64}$/.test(rest ?? '') ? rest : null };
}
