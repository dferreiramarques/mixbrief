// Loudness ITU-R BS.1770 (ponderação K, gates absoluto −70 LUFS e relativo −10 LU),
// curto prazo (3 s), LRA (EBU Tech 3342: P10–P95, gate relativo −20 LU) e true peak (4×, sinc).
import { biq, filt } from './dsp.js';

export function loudness(chs, sr) {
  const k1 = biq('hs', 1681.974450955533, 0.7071752369554196, 3.999843853973347, sr);
  const k2 = biq('hp', 38.13547087602444, 0.5003270373238773, 0, sr);
  const kw = chs.map(x => filt(filt(x, k1), k2));
  const hop = Math.round(sr * 0.1), n = Math.floor(kw[0].length / hop), p = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (const x of kw) for (let i = j * hop; i < (j + 1) * hop; i++) s += x[i] * x[i];
    p[j] = s / hop;
  }
  const L = z => -0.691 + 10 * Math.log10(z), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const bl = [];
  for (let j = 0; j + 4 <= n; j++) bl.push((p[j] + p[j + 1] + p[j + 2] + p[j + 3]) / 4);
  const g = bl.filter(z => L(z) > -70);
  if (!g.length) return { I: -Infinity, lra: 0, smax: -Infinity, stL: new Float32Array(0) };
  const g2 = g.filter(z => L(z) > L(mean(g)) - 10), I = L(mean(g2));
  const st = [];
  for (let j = 0; j + 30 <= n; j++) { let s = 0; for (let k = j; k < j + 30; k++) s += p[k]; st.push(s / 30); }
  let lra = 0, smax = -Infinity;
  const sa = st.filter(z => L(z) > -70);
  if (sa.length) {
    const thr = L(mean(sa)) - 20, sv = sa.filter(z => L(z) > thr).map(L).sort((a, b) => a - b);
    if (sv.length > 1) lra = sv[Math.floor(sv.length * .95)] - sv[Math.floor(sv.length * .1)];
    smax = Math.max(...sa.map(L));
  }
  return { I, lra: isFinite(lra) ? lra : 0, smax, stL: Float32Array.from(st.map(z => z > 0 ? L(z) : -99)) };
}

// Interpolação 4× com sinc janelado de 2·H taps por fase. Para não calcular tudo, salta blocos
// cujo máximo local, multiplicado pelo ganho máximo do filtro, não pode ultrapassar o pico já encontrado
// (o salto é exato: nunca perde um pico).
const H = 8, PHASES = [0.25, 0.5, 0.75].map(f => {
  const w = [];
  for (let k = -H + 1; k <= H; k++) { const d = k - f, s = Math.sin(Math.PI * d) / (Math.PI * d); w.push(s * (0.5 + 0.5 * Math.cos(Math.PI * d / (H + .5)))); }
  return w;
});
const GAIN = Math.max(...PHASES.map(w => w.reduce((s, v) => s + Math.abs(v), 0)));

export function truePeak(chs) {
  let pk = 0;
  for (const x of chs) for (let i = 0; i < x.length; i++) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > pk) pk = v; }
  let tp = pk;
  const B = 64;
  for (const x of chs) {
    const n = x.length;
    for (let b0 = H - 1; b0 < n - H; b0 += B) {
      const b1 = Math.min(n - H, b0 + B);
      let m = 0;
      for (let i = b0 - H + 1; i < b1 + H; i++) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > m) m = v; }
      if (m * GAIN <= tp) continue;
      for (let i = b0; i < b1; i++) {
        for (const w of PHASES) {
          let s = 0;
          for (let k = 0; k < 2 * H; k++) s += w[k] * x[i - H + 1 + k];
          const v = s < 0 ? -s : s;
          if (v > tp) tp = v;
        }
      }
    }
  }
  return { pk, tp };
}
