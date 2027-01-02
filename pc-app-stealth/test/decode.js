// Decodes the durniti-panel.js container back to the readable payload:
//   outer base64 -> keyed base64 (custom alphabet) -> xorshift32 -> reverse
//   -> PBKDF2(key "ritmad"+"a::ultra::7f"+"3a::durniti", 150000) -> AES-256-GCM
//   -> sha256 self check -> gunzip
// Used by the tests so no plaintext payload lives in this repo.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

const STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeFile(file) {
  const v2 = decodeContainerV2(file);
  if (v2) return v2;
  const s = Buffer.from(fs.readFileSync(file, 'utf8').replace(/\s+/g, ''), 'base64').toString('utf8');
  const origins = [...s.matchAll(/location\.origin==="([^"]+)"/g)].map((m) => ({ o: m[1], i: m.index }));
  for (let k = 0; k < origins.length; k++) {
    const origin = origins[k].o;
    const seg = s.slice(origins[k].i, k + 1 < origins.length ? origins[k + 1].i : s.length);
    const val = (label) => {
      const j = seg.indexOf(label);
      if (j < 0) return null;
      const q = seg.slice(j + label.length);
      return q.slice(0, q.indexOf('"'));
    };
    const A = val('const A="'), S = val(',S="');
    const pj = seg.indexOf('P=['), pe = seg.indexOf(']', pj);
    if (!A || !S || pj < 0 || pe < 0) continue;
    const P = seg.slice(pj + 3, pe).split(',').map((x) => x.trim().replace(/^"|"$/g, '')).join('');
    const bj = seg.indexOf('const B=atob("') + 'const B=atob("'.length;
    const be = seg.indexOf('".replace(', bj);
    if (bj < 'const B=atob("'.length || be < 0) continue;
    const Braw = seg.slice(bj, be);
    const mapped = Braw.replace(/\s+/g, '').split('').map((c) => {
      if (c === '=') return '=';
      const i = A.indexOf(c);
      return STD[i < 0 ? 0 : i];
    }).join('');
    const B = Buffer.from(mapped, 'base64');
    let x = Number(S) >>> 0;
    const V = Buffer.alloc(B.length);
    for (let i = 0; i < B.length; i++) {
      x ^= (x << 13) >>> 0; x ^= x >>> 17; x ^= (x << 5) >>> 0;
      V[i] = B[i] ^ (x & 255);
    }
    const W = Buffer.from(V).reverse();
    const N = W.slice(0, 12), L = W.slice(12, 28), C = W.slice(28);
    const key = crypto.pbkdf2Sync(P, L, 150000, 32, 'sha256');
    const aad = Buffer.from(origin + '|cod-bookmarklet-v4');
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, N);
      d.setAAD(aad);
      d.setAuthTag(C.slice(-16));
      const plain = Buffer.concat([d.update(C.slice(0, -16)), d.final()]);
      const ok = plain.slice(0, 32).equals(crypto.createHash('sha256').update(plain.slice(32)).digest());
      if (ok) return zlib.gunzipSync(plain.slice(32)).toString('utf8');
    } catch (e) { /* wrong block, try next origin */ }
  }
  return null;
}

// Newer container (two layers): outer base64 -> chunk reorder -> base64 ->
// xorshift32 -> RC4 -> percent-decode -> eval. The evaluated layer is a
// string-table packer; the boot gate lives inside it (see replay.test.js).
// We run the real outer decoder in a vm with eval redirected to a capture.
function decodeContainerV2(file) {
  const vm = require('vm');
  const src = Buffer.from(fs.readFileSync(file, 'utf8').replace(/\s+/g, ''), 'base64').toString('utf8');
  if (!src.includes('_dec') || !src.includes('(0,eval)(_code)')) return null;
  const code = src.replace('(0,eval)(_code)', 'globalThis.__out=_code');
  const ctx = { console: { log() {} } };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { timeout: 20000 });
  return typeof ctx.__out === 'string' ? ctx.__out : null;
}

module.exports = { decodeFile, decodeContainerV2 };

if (require.main === module) {
  const src = decodeFile(process.argv[2]);
  if (!src) { console.error('decode failed'); process.exit(1); }
  const out = process.argv[3] || 'decoded.payload.js';
  fs.writeFileSync(out, src);
  console.log('decoded', src.length, 'chars ->', out);
}
