// Medição técnica do ficheiro inteiro (vinda do pre-master): picos, true peak, loudness,
// estéreo (global e abaixo de 150 Hz), espectro médio M/S e agudos no tempo (janelas de 10 ms).
import { tr } from './i18n.js';
import { db, biq, f2, fftPower, hann } from './dsp.js';
import { loudness, truePeak } from './loudness.js';

const noop = async () => {};

export async function measure(a, progress = noop) {
  const sr = a.sr, L = a.ch[0], R = a.ch[1] || a.ch[0], n = L.length, st = a.ch.length > 1;
  const r = { sr, n, dur: n / sr, st };

  await progress(tr`A medir picos…`);
  let dL = 0, dR = 0, clips = 0, rl = 0, rr = 0, eL = 0, eR = 0, eLR = 0;
  for (let i = 0; i < n; i++) {
    const x = L[i], y = R[i], ax = Math.abs(x), ay = Math.abs(y);
    dL += x; dR += y; eL += x * x; eR += y * y; eLR += x * y;
    rl = ax >= .999 ? rl + 1 : 0; rr = ay >= .999 ? rr + 1 : 0;
    if (rl == 3) clips++;
    if (rr == 3) clips++;
  }
  r.dc = Math.max(Math.abs(dL), Math.abs(dR)) / n;
  r.clips = clips;
  r.corr = st ? eLR / Math.sqrt(eL * eR + 1e-20) : 1;
  r.monoLoss = 10 * Math.log10(((eL + eR + 2 * eLR) / 4 + 1e-20) / ((eL + eR) / 2 + 1e-20));
  const t = truePeak(a.ch.slice(0, 2));
  r.peak = db(t.pk); r.tp = db(t.tp);

  await progress(tr`A medir loudness…`);
  Object.assign(r, loudness(a.ch.slice(0, 2), sr));
  r.plr = r.tp - r.I;

  await progress(tr`A medir estéreo nos graves…`);
  const kl = biq('lp', 150, .707, 0, sr), lL = f2(L, kl), lR = st ? f2(R, kl) : lL;
  let a1 = 0, a2 = 0, a3 = 0, sm = 0, ss = 0;
  for (let i = 0; i < n; i++) { const x = lL[i], y = lR[i]; a1 += x * x; a2 += y * y; a3 += x * y; sm += (x + y) ** 2; ss += (x - y) ** 2; }
  r.corrLow = st ? a3 / Math.sqrt(a1 * a2 + 1e-20) : 1;
  r.sideLow = 10 * Math.log10((ss + 1e-20) / (sm + 1e-20));

  await progress(tr`A calcular espectro…`);
  const N = 8192, win = hann(N), F = Math.max(1, Math.min(300, Math.floor((n - N) / (N / 2))));
  const pm = new Float64Array(N / 2), ps = new Float64Array(N / 2);
  for (let f = 0; f < F; f++) {
    const s0 = F > 1 ? Math.floor((n - N) * f / (F - 1)) : 0, x = new Float64Array(N), y = new Float64Array(N);
    for (let i = 0; i < N; i++) { const l = L[s0 + i] || 0, q = R[s0 + i] || 0; x[i] = (l + q) / 2 * win[i]; y[i] = (l - q) / 2 * win[i]; }
    const qa = fftPower(x), qb = fftPower(y);
    for (let i = 0; i < N / 2; i++) { pm[i] += qa[i]; ps[i] += qb[i]; }
  }
  r.pm = pm; r.ps = ps; r.N = N;
  // Curva em 1/6 de oitava (161 pontos de 20 Hz ao limite): [f, médio, lateral].
  const fmax = Math.min(20000, sr / 2), bw = sr / N;
  r.curve = [];
  for (let i = 0; i <= 160; i++) {
    const f = 20 * (fmax / 20) ** (i / 160), lo = Math.max(1, Math.floor(f * 2 ** (-1 / 12) / bw)), hi = Math.max(lo + 1, Math.ceil(f * 2 ** (1 / 12) / bw));
    let sa = 0, sb = 0;
    for (let k = lo; k < hi && k < pm.length; k++) { sa += pm[k]; sb += ps[k]; }
    r.curve.push([f, sa / (hi - lo), sb / (hi - lo)]);
  }

  await progress(tr`A medir agudos no tempo…`);
  const kh = biq('hp', 6000, .707, 0, sr), HL = f2(L, kh), HR = st ? f2(R, kh) : HL, w = Math.round(sr * .01), T = Math.floor(n / w);
  const hf = new Float32Array(T), fb = new Float32Array(T);
  for (let j = 0; j < T; j++) {
    let s1 = 0, s2 = 0, s3 = 0, s4 = 0;
    for (let i = j * w; i < (j + 1) * w; i++) { s1 += HL[i] * HL[i]; s2 += HR[i] * HR[i]; s3 += L[i] * L[i]; s4 += R[i] * R[i]; }
    hf[j] = 10 * Math.log10(Math.max(s1, s2) / w + 1e-12);
    fb[j] = 10 * Math.log10(Math.max(s3, s4) / w + 1e-12);
  }
  r.hf = hf; r.fb = fb;
  return r;
}

// Energia de um espectro (pm/ps) entre lo e hi Hz.
export function bandPower(p, r, lo, hi) {
  const bw = r.sr / r.N;
  let s = 0;
  for (let k = Math.max(1, Math.ceil(lo / bw)); k < p.length && k * bw < hi; k++) s += p[k];
  return s;
}

// Interpolação (em dB, eixo log f) de uma curva [f, potência] num ponto f.
export function curveAt(curve, f) {
  if (f <= curve[0][0]) return 10 * Math.log10(curve[0][1] + 1e-20);
  for (let i = 1; i < curve.length; i++) {
    if (curve[i][0] >= f) {
      const [fa, pa] = curve[i - 1], [fb2, pb] = curve[i], t = Math.log(f / fa) / Math.log(fb2 / fa);
      return (1 - t) * 10 * Math.log10(pa + 1e-20) + t * 10 * Math.log10(pb + 1e-20);
    }
  }
  return 10 * Math.log10(curve[curve.length - 1][1] + 1e-20);
}
