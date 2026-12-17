// Balanço tonal por bandas (vindo do MAPP): densidade de potência por Hz em 9 bandas,
// normalizada pela energia total, comparada com uma referência comercial ou com um modelo inclinado.
import { db, fft, hann } from './dsp.js';
import { tr, T } from './i18n.js';

export const BANDS = [[20, 60, 'Sub'], [60, 120, 'Kick / baixo'], [120, 250, 'Corpo'], [250, 500, 'Boxiness'], [500, 1000, 'Médios'], [1000, 2000, 'Definição'], [2000, 4000, 'Presença'], [4000, 8000, 'Brilho'], [8000, 16000, 'Ar']];
// Nome da banda na língua ativa (BANDS[i][2] é a chave em português).
export const bandLabel = i => T(BANDS[i][2]);
export const PROFILES = {
  neutro: { get label() { return T('Neutro'); }, offsets: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
  kraut: { get label() { return T('Krautrock / indie orgânico'); }, offsets: [-4, 0, 1, 0, 0, 0, -1, -2, -5] },
  rock: { get label() { return T('Rock moderno'); }, offsets: [-3, 1, 0, -1, 0, 1, 0, -1, -4] },
  raw: { get label() { return T('Garage / lo-fi'); }, offsets: [-6, -1, 1, 2, 1, 0, -2, -4, -8] },
};
export const FACTORS = [1.5, 1.2, 1, 1, 1, 1, .85, 1, 1.5];

// O modelo por bandas do MAPP foi afinado a −3 dB/oitava com ajustes estéticos;
// a família «pop e rock» (−4,5 na curva contínua) corresponde a esse ponto.
export const bandSlope = familySlope => familySlope + 1.5;

const pdb = x => 10 * Math.log10(Math.max(1e-24, x));

export function bandAnalysis(a, { maxWindows = 180 } = {}) {
  const sr = a.sr, n = a.ch[0].length, c = a.ch.length;
  if (!n) throw Error(tr`Áudio vazio`);
  const l = a.ch[0], r = c > 1 ? a.ch[1] : l;
  let ss = 0, peak = 0, clip = 0, sl = 0, rr = 0, lr = 0;
  for (let i = 0; i < n; i++) {
    let clipped = false;
    for (let ch = 0; ch < c; ch++) { const v = a.ch[ch][i]; ss += v * v / c; const av = Math.abs(v); if (av > peak) peak = av; if (av >= .99999) clipped = true; }
    if (clipped) clip++;
    sl += l[i] * l[i]; rr += r[i] * r[i]; lr += l[i] * r[i];
  }
  const rms = Math.sqrt(ss / n);
  if (rms < 1e-10) throw Error(tr`Áudio silencioso: equilíbrio tonal indisponível`);
  const size = 16384, df = sr / size, energy = new Float64Array(9), width = BANDS.map(([lo, hi]) => Math.max(0, Math.min(hi, sr / 2) - lo));
  const count = Math.min(maxWindows, Math.max(1, Math.ceil(n / size))), win = hann(size);
  for (let w = 0; w < count; w++) {
    const start = Math.floor(Math.max(0, n - size) * (count === 1 ? 0 : w / (count - 1)));
    let windowPower = 0;
    for (let k = 0; k < Math.min(size, n - start); k++) windowPower += win[k] * win[k];
    for (let ch = 0; ch < c; ch++) {
      const re = new Float64Array(size), im = new Float64Array(size), data = a.ch[ch];
      for (let k = 0; k < size; k++) re[k] = (data[start + k] || 0) * win[k];
      fft(re, im);
      for (let k = 1; k <= size / 2; k++) {
        const lo = (k - .5) * df, hi = Math.min(sr / 2, (k + .5) * df), psd = (re[k] ** 2 + im[k] ** 2) * (k === size / 2 ? 1 : 2) / (sr * windowPower * c * count);
        for (let j = 0; j < 9; j++) { const overlap = Math.max(0, Math.min(hi, BANDS[j][1]) - Math.max(lo, BANDS[j][0])); energy[j] += psd * overlap; }
      }
    }
  }
  const total = energy.reduce((s, v) => s + v, 0), bw = width.reduce((s, v) => s + v, 0), mean = total / bw;
  return {
    duration: n / sr, sr, channels: c, peak: db(peak), rms: db(rms), crest: db(peak / rms), cor: lr / Math.sqrt(sl * rr || 1), clip, width,
    energy: Array.from(energy), band: Array.from(energy, (e, i) => width[i] ? pdb(e / width[i] / mean) : null), absolute: Array.from(energy, pdb), windows: count,
  };
}

// model: { tolerance, slope (dB/oitava, já em escala de bandas), offsets[9], factors[9] }
export function comparison(a, b, model) {
  const tol = model.tolerance;
  let target;
  if (b) target = b.band;
  else {
    const shape = BANDS.map(([lo, hi], i) => {
      const upper = Math.min(hi, a.sr / 2);
      if (upper <= lo) return 0;
      let sum = 0;
      const steps = 128;
      for (let k = 0; k < steps; k++) { const f = lo + (k + .5) * (upper - lo) / steps; sum += 10 ** ((model.slope * Math.log2(f / 1000) + model.offsets[i]) / 10); }
      return sum / steps;
    });
    const mean = shape.reduce((v, x, i) => v + x * a.width[i], 0) / a.width.reduce((v, x) => v + x, 0);
    target = shape.map((x, i) => a.width[i] ? 10 * Math.log10(x / mean) : null);
  }
  return target.map((t, i) => {
    const valid = a.band[i] !== null && t !== null && BANDS[i][1] <= Math.min(a.sr / 2, b ? b.sr / 2 : Infinity);
    const limit = tol * (b ? 1 : model.factors[i]), delta = valid ? a.band[i] - t : null;
    return { i, target: t, lo: t - limit, hi: t + limit, limit, delta, valid, state: !valid ? 'na' : delta > limit ? 'high' : delta < -limit ? 'low' : 'ok' };
  });
}
