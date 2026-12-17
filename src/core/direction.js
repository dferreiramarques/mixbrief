// Direção artística do master: cinco eixos percetivos, de −1 a +1, com 0 = o habitual da família.
// Os eixos descrevem o master pretendido (absoluto), não a mudança face à mistura; os movimentos saem da diferença.
import { FAMILIES, destinationTargets } from './media.js';
import { curveAt } from './measure.js';
import { f1, sg, hz } from './format.js';
import { tr, T } from './i18n.js';

// n, lo, hi são chaves em português: mostrar com T().
export const AXES = [
  { k: 'brightness', n: 'Brilho', lo: 'Escuro', hi: 'Brilhante' },
  { k: 'density', n: 'Densidade', lo: 'Dinâmico', hi: 'Denso' },
  { k: 'width', n: 'Largura', lo: 'Íntimo', hi: 'Largo' },
  { k: 'colour', n: 'Cor', lo: 'Limpo', hi: 'Vintage' },
  { k: 'loudness', n: 'Loudness', lo: 'Natural', hi: 'Alto' },
];
export const NEUTRAL = Object.freeze({ brightness: 0, density: 0, width: 0, colour: 0, loudness: 0 });

// Dinâmica habitual de masters comerciais por família (PLR em dB, LRA em LU).
export const FAMILY_DYNAMICS = {
  'pop-rock': { plr: 9.5, lra: [5, 9] },
  electronica: { plr: 8, lra: [4, 7] },
  acustico: { plr: 13, lra: [7, 13] },
};
const SIDE_NORM = -11;            // energia lateral face à central (150 Hz–10 kHz) num master estéreo típico, dB
const TILT_PER_UNIT = 1.5;        // dB/oitava por unidade de brilho
const TONE_FREQS = [40, 80, 160, 315, 630, 1250, 2500, 5000, 10000, 14000];
const MASTER_EQ_MAX = 3;          // o master move no máximo ±3 dB; o resto é trabalho de mistura

const clamp = (x, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, x));
const r1 = x => Math.round(x * 10) / 10, r05 = x => Math.round(x * 2) / 2;
export const cleanDirection = d => Object.fromEntries(AXES.map(({ k }) => [k, Number.isFinite(+d?.[k]) ? Math.round(clamp(+d[k]) * 20) / 20 : 0]));

// Inclinação espectral (dB/oitava, regressão entre 100 Hz e 10 kHz) e largura (energia lateral face à central).
export function spectralTilt(r) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [f, m] of r.curve) if (f >= 100 && f <= 10000 && m > 0) { const x = Math.log2(f / 1000), y = 10 * Math.log10(m); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  return n > 2 ? (n * sxy - sx * sy) / (n * sxx - sx * sx) : NaN;
}
export function sideRatio(r) {
  if (!r.st) return null;
  let m = 0, s = 0;
  for (const [f, a, b] of r.curve) if (f >= 150 && f <= 10000) { m += a; s += b; }
  return m > 0 ? 10 * Math.log10((s + 1e-20) / m) : null;
}

// Proposta: sem referência, a direção neutra da família; com referência, a posição da referência nos eixos.
export function proposeDirection(ref, family) {
  if (!ref) return { direction: { ...NEUTRAL }, source: 'neutral' };
  const fam = FAMILIES[family] || FAMILIES['pop-rock'], dyn = FAMILY_DYNAMICS[family] || FAMILY_DYNAMICS['pop-rock'];
  const side = sideRatio(ref);
  return {
    source: 'reference',
    direction: cleanDirection({
      brightness: (spectralTilt(ref) - fam.slope) / TILT_PER_UNIT,
      density: (dyn.plr - ref.plr) / 3,
      width: side == null ? 0 : (side - SIDE_NORM) / 3,
      colour: 0,
      loudness: (ref.I + 12) / 3,
    }),
  };
}

// Alvos concretos a partir da direção, da família e da mistura medida.
// ctx: { r (medição da mistura), family, refCurve?, opts (suportes) }
export function directionTargets(dir, ctx) {
  const d = cleanDirection(dir), r = ctx.r;
  const fam = FAMILIES[ctx.family] || FAMILIES['pop-rock'], dyn = FAMILY_DYNAMICS[ctx.family] || FAMILY_DYNAMICS['pop-rock'];
  const slope = fam.slope + TILT_PER_UNIT * d.brightness;
  // Curva alvo: a referência (com o brilho por cima) ou a inclinação; alinhada à mistura entre 100 Hz e 5 kHz.
  const shape = f => (ctx.refCurve ? curveAt(ctx.refCurve, f) + TILT_PER_UNIT * d.brightness * Math.log2(f / 1000) : slope * Math.log2(f / 1000));
  const nyq = r.sr / 2 * .9, freqs = TONE_FREQS.filter(f => f < nyq);
  let off = 0, c = 0;
  for (const [f] of r.curve) if (f >= 100 && f <= 5000) { off += curveAt(r.curve, f) - shape(f); c++; }
  off = c ? off / c : 0;
  const tone = freqs.map(hz => {
    const diff = shape(hz) + off - curveAt(r.curve, hz);
    return { hz, diff: r1(diff), db: r05(clamp(diff * .5, -MASTER_EQ_MAX, MASTER_EQ_MAX)) };
  });
  const plrC = dyn.plr - 3 * d.density, plr = [r1(plrC - 1.5), r1(plrC + 1.5)];
  const lra = dyn.lra.map(v => r1(Math.max(1, v - 2 * d.density)));
  const sideNow = sideRatio(r), sideTarget = SIDE_NORM + 3 * d.width;
  const sideMove = sideNow == null ? 0 : r05(clamp(sideTarget - sideNow, -3, 3));
  const lowMono = Math.round((150 - 40 * d.width) / 10) * 10;
  const tapeDrive = r05(Math.max(0, 3 + 3 * d.colour));
  const hfSoften = d.colour > 0 ? r05(-1.5 * d.colour) : 0;
  const dest = {};
  for (const m of ['mp3', 'cd', 'vinil', 'cassete']) {
    const p = destinationTargets(m, ctx.opts, d.loudness);
    // Projeção simples: ganho até ao alvo; com limiter, os picos acima do teto são limitados; sem limiter, o ganho para no teto.
    let gain = p.T - r.I, lim = 0;
    if (p.limiter) lim = Math.max(0, r.tp + gain - p.ceil); else gain = Math.min(gain, p.ceil - r.peak);
    const lufs = r.I + gain, plrOut = Math.min(r.plr, (p.limiter ? p.ceil : r.peak + gain) - lufs);
    dest[m] = { ...p, T: r1(p.T), gain: r1(gain), lim: r1(lim), lufs: r1(lufs), plr: r1(plrOut) };
  }
  return { d, slope: r1(slope), tone, plr, lra, side: { now: sideNow == null ? null : r1(sideNow), target: r1(sideTarget), move: sideMove }, lowMono, tapeDrive, hfSoften, dest };
}

// O que a direção implica: conflitos e movimentos, no formato das recomendações ({l, t, d, fix}).
export function directionImplications(t, r) {
  const out = [], name = { mp3: () => tr`Streaming`, cd: () => tr`CD`, vinil: () => tr`Vinil`, cassete: () => tr`Cassete` };
  for (const [m, v] of Object.entries(t.dest)) {
    if (!v.limiter) {
      if (v.lufs < v.T - .5) out.push({ l: 'warn', t: tr`Vinil fica abaixo do alvo`, d: tr`Sem limiter e com picos a ${f1(v.ceil)} dBFS, a mistura só chega a ${f1(v.lufs)} LUFS (alvo ${f1(v.T)}).`, fix: tr`Controla os picos na mistura (transientes, subgrave) ou aceita um corte mais baixo.` });
      continue;
    }
    if (v.plr < t.plr[0] - .5) out.push({ l: 'warn', t: tr`${name[m]()}: loudness contra densidade`, d: tr`A ${f1(v.T)} LUFS com teto de ${f1(v.ceil)} ${v.unit}, o PLR máximo é ${f1(v.plr)} dB, abaixo do alvo de densidade (${f1(t.plr[0])}–${f1(t.plr[1])} dB).`, fix: tr`Baixa o eixo de loudness ou aceita um master mais denso.` });
    else if (v.lim > 6) out.push({ l: 'warn', t: tr`${name[m]()}: ${f1(v.lim)} dB de limitação`, d: tr`A mistura tem PLR de ${f1(r.plr)} dB; chegar a ${f1(v.T)} LUFS pede muita limitação.`, fix: tr`Controla os picos mais altos na mistura antes do master (bateria, transientes isolados).` });
  }
  if (r.plr < t.plr[0] - .5) out.push({ l: 'warn', t: tr`A mistura já é mais densa do que a direção`, d: tr`PLR da mistura ${f1(r.plr)} dB, alvo ${f1(t.plr[0])}–${f1(t.plr[1])} dB.`, fix: tr`O master não devolve dinâmica: alivia compressão e limitação no master bus da mistura.` });
  const big = t.tone.filter(x => Math.abs(x.diff) > 2 * MASTER_EQ_MAX);
  if (big.length) out.push({ l: 'warn', t: tr`Diferenças de tom grandes demais para o master`, d: big.map(x => `${hz(x.hz)} Hz: ${sg(x.diff)} dB`).join(' · '), fix: tr`Corrige na mistura; o master move no máximo ±3 dB.` });
  if (t.side.now != null && Math.abs(t.side.target - t.side.now) > 3) out.push({ l: 'info', t: t.side.target > t.side.now ? tr`Mais largura do que o master consegue dar` : tr`Mistura mais larga do que a direção`, d: tr`Lados a ${f1(t.side.now)} dB do centro; alvo ${f1(t.side.target)} dB.`, fix: t.side.target > t.side.now ? tr`Abre o panorama na mistura (duplas, pans, reverbs estéreo).` : tr`Estreita na mistura ou aceita um master mais largo.` });
  if (!out.length) out.push({ l: 'ok', t: tr`Direção compatível com a mistura`, d: tr`O master consegue chegar aos alvos sem conflitos.`, fix: '' });
  return out;
}
