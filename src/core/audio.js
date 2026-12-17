import { tr } from './i18n.js';
// Formato interno do áudio: { sr, ch: [Float32Array, Float32Array?], name }.
// Só os dois primeiros canais são usados.

export const frames = a => a.ch[0].length;
export const duration = a => a.ch[0].length / a.sr;

export function slice(a, t0, t1) {
  const from = Math.round(t0 * a.sr), to = Math.min(a.ch[0].length, Math.round(t1 * a.sr));
  return { sr: a.sr, name: a.name, ch: a.ch.map(x => x.subarray(from, to)) };
}

// Leitor de WAV PCM/float (16, 24, 32 bit, float 32/64, 8 bit). Devolve null se não for WAV.
export function parseWav(ab) {
  const v = new DataView(ab);
  if (v.byteLength < 44 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645) return null;
  let p = 12, fm = null;
  while (p + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3)), sz = v.getUint32(p + 4, true);
    if (id == 'fmt ') {
      fm = { tag: v.getUint16(p + 8, true), nc: v.getUint16(p + 10, true), sr: v.getUint32(p + 12, true), bits: v.getUint16(p + 22, true) };
      if (fm.tag == 0xFFFE) fm.tag = v.getUint16(p + 32, true);
    } else if (id == 'data' && fm) {
      const bps = fm.bits / 8, len = Math.min(sz, v.byteLength - p - 8), n = Math.floor(len / (bps * fm.nc));
      const nc = Math.min(2, fm.nc), ch = [...Array(nc)].map(() => new Float32Array(n));
      let o = p + 8;
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < fm.nc; c++) {
          let x;
          if (fm.tag == 3) x = fm.bits == 64 ? v.getFloat64(o, true) : v.getFloat32(o, true);
          else if (fm.bits == 16) x = v.getInt16(o, true) / 32768;
          else if (fm.bits == 24) x = (v.getUint8(o) | v.getUint8(o + 1) << 8 | v.getInt8(o + 2) << 16) / 8388608;
          else if (fm.bits == 32) x = v.getInt32(o, true) / 2147483648;
          else x = (v.getUint8(o) - 128) / 128;
          if (c < nc) ch[c][i] = x;
          o += bps;
        }
      }
      return { sr: fm.sr, ch };
    }
    p += 8 + sz + (sz & 1);
  }
  return null;
}

// WAV PCM 16 ou 24 bit, com dither TPDF opcional.
export function encodeWav(a, bits, dither) {
  const nc = a.ch.length, n = a.ch[0].length, sr = a.sr, B = bits / 8, da = n * nc * B;
  const ab = new ArrayBuffer(44 + da), v = new DataView(ab), ws = (o, s) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + da, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, nc, true); v.setUint32(24, sr, true); v.setUint32(28, sr * nc * B, true); v.setUint16(32, nc * B, true); v.setUint16(34, bits, true);
  ws(36, 'data'); v.setUint32(40, da, true);
  let o = 44;
  const fs = bits == 16 ? 32767 : 8388607;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    let s = a.ch[c][i] * fs;
    if (dither) s += Math.random() - Math.random();
    let x = Math.round(Math.max(-fs - 1, Math.min(fs, s)));
    if (bits == 16) { v.setInt16(o, x, true); o += 2; }
    else { if (x < 0) x += 16777216; v.setUint8(o, x & 255); v.setUint8(o + 1, x >> 8 & 255); v.setUint8(o + 2, x >> 16 & 255); o += 3; }
  }
  return new Uint8Array(ab);
}

// Sinal sintético para a página não abrir vazia (kick, baixo, hi-hat, sibilância, rumble, pad).
export function demo() {
  const sr = 44100, n = sr * 16, L = new Float32Array(n), R = new Float32Array(n);
  let s = 1234567;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647 * 2 - 1;
  let pn = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, bt = t % .5, br = t % 2, w = rnd();
    pn = .995 * pn + .05 * w;
    const kick = Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-bt * 30)) * bt) * Math.exp(-bt * 7) * .9;
    const ht = (t + .25) % .5, hat = (ht < .08 ? Math.exp(-ht * 50) : 0) * w * .55;
    const sib = br > 1.15 && br < 1.32 ? w * .4 : 0, rum = .09 * Math.sin(2 * Math.PI * 17 * t);
    const pad = .12 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)) / 3;
    const l = kick + .35 * Math.sin(2 * Math.PI * 55 * t) + hat + sib + rum + pad + .25 * pn;
    const r = kick + .35 * Math.sin(2 * Math.PI * 55 * t + 1.5) + hat * .6 + sib * .9 + rum + pad * .9 - .25 * pn;
    L[i] = Math.tanh(l * 1.9) * .97; R[i] = Math.tanh(r * 1.9) * .97;
  }
  return { sr, ch: [L, R], name: tr`Exemplo sintético (16 s)`, demo: true };
}
