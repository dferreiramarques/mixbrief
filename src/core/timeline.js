// Análise ao longo da música (vinda do MAPP): blocos de 10 s com tom e dinâmica,
// e contraste de nível, timbre e dinâmica entre blocos adjacentes.
// reasons usa identificadores em português ('nível', 'timbre', 'dinâmica'); mostrar com T().
import { db, quantile } from './dsp.js';
import { slice } from './audio.js';
import { bandAnalysis, BANDS } from './tonal.js';
import { f1, sg, timeLabel } from './format.js';
import { tr, T } from './i18n.js';

export const DYNAMIC_DEFAULTS = { headroomTarget: 6, crestLow: 6, crestHigh: 12 };
export const CONTRAST_DEFAULTS = { levelDB: 3, toneDB: 4, crestDB: 3 };

export function measureDynamics(a) {
  const sr = a.sr, c = a.ch.length, n = a.ch[0].length, step = Math.max(1, Math.round(sr * .4)), frames = [];
  let total = 0, peak = 0, near = 0;
  for (let from = 0; from < n; from += step) {
    const to = Math.min(n, from + step);
    let ss = 0, p = 0;
    for (let i = from; i < to; i++) {
      let nearHere = false;
      for (let ch = 0; ch < c; ch++) { const v = a.ch[ch][i], av = Math.abs(v); ss += v * v / c; if (av > p) p = av; if (av >= .99999) nearHere = true; }
      if (nearHere) near++;
    }
    total += ss; if (p > peak) peak = p;
    const rms = Math.sqrt(ss / (to - from));
    if (to - from >= sr * .1) frames.push({ rms: db(rms), crest: rms > 0 ? db(p / rms) : null });
  }
  const maxRms = frames.length ? Math.max(...frames.map(f => f.rms)) : -240, gate = Math.max(-70, maxRms - 40);
  const active = frames.filter(f => f.rms > gate && f.crest !== null), rms = Math.sqrt(total / Math.max(1, n)), silent = rms < 10 ** (-70 / 20);
  return {
    duration: n / sr, peak: rms || peak ? db(peak) : null, rms: rms ? db(rms) : null, headroom: peak ? -db(peak) : null, crest: rms ? db(peak / rms) : null,
    medianCrest: quantile(active.map(f => f.crest), .5),
    rmsSpread: active.length >= 3 ? quantile(active.map(f => f.rms), .95) - quantile(active.map(f => f.rms), .1) : null,
    activeFrames: active.length, frames: frames.length, nearZeroPercent: 100 * near / Math.max(1, n), silent, short: n / sr < 2,
  };
}

export async function analyzeSections(a, progress = async () => {}) {
  const sections = [], dur = a.ch[0].length / a.sr;
  for (let start = 0; start < dur; start += 10) {
    const end = Math.min(start + 10, dur);
    await progress(tr`A analisar ${timeLabel(start)}–${timeLabel(end)}…`);
    const piece = slice(a, start, end), dynamics = measureDynamics(piece);
    let tonal = null;
    if (!dynamics.silent) tonal = bandAnalysis(piece);
    sections.push({ start, end, tonal, dynamics });
  }
  return sections;
}

export function sectionContrasts(sections, cfg = CONTRAST_DEFAULTS) {
  return sections.map((s, i) => {
    const prev = sections[i - 1], result = { index: i, previous: i - 1, available: false, flagged: false, reasons: [] };
    if (!prev || !s.tonal || !prev.tonal || s.dynamics.silent || prev.dynamics.silent || s.dynamics.short || prev.dynamics.short) return result;
    const A = prev.tonal, B = s.tonal, at = A.energy.reduce((v, x) => v + x, 0), bt = B.energy.reduce((v, x) => v + x, 0);
    let weighted = 0, weights = 0, strongest = null;
    for (let j = 0; j < BANDS.length; j++) {
      if (BANDS[j][1] > Math.min(A.sr, B.sr) / 2 || A.band[j] === null || B.band[j] === null) continue;
      const shareA = A.energy[j] / at, shareB = B.energy[j] / bt;
      if (Math.max(shareA, shareB) < .01) continue;
      const weight = (shareA + shareB) / 2, delta = B.band[j] - A.band[j];
      weighted += weight * delta * delta; weights += weight;
      if (!strongest || Math.abs(delta) > Math.abs(strongest.delta)) strongest = { band: j, delta };
    }
    const level = s.dynamics.rms - prev.dynamics.rms, tone = weights ? Math.sqrt(weighted / weights) : null;
    const crest = s.dynamics.medianCrest !== null && prev.dynamics.medianCrest !== null ? s.dynamics.medianCrest - prev.dynamics.medianCrest : null, reasons = [];
    if (Math.abs(level) >= cfg.levelDB) reasons.push('nível');
    if (tone !== null && tone >= cfg.toneDB) reasons.push('timbre');
    if (crest !== null && Math.abs(crest) >= cfg.crestDB) reasons.push('dinâmica');
    return { ...result, available: true, levelDB: level, toneDB: tone, crestDB: crest, strongest, reasons, flagged: reasons.length > 0 };
  });
}

export function dynamicReading(d, cfg = DYNAMIC_DEFAULTS) {
  if (d.silent) return tr`Sinal muito baixo ou silêncio: sem apreciação de dinâmica.`;
  if (d.short || d.activeFrames < 3) return tr`Amostra curta ou poucas janelas ativas: confiança reduzida.`;
  if (d.medianCrest < cfg.crestLow) return tr`Pouco contraste pico/RMS: investigar limitação, compressão ou som sustentado.`;
  if (d.medianCrest >= cfg.crestHigh) return tr`Transientes destacados face ao RMS; confirmar de ouvido o impacto e o arranjo.`;
  return tr`Contraste pico/RMS intermédio; não prova nem exclui compressão.`;
}

export function headroomAdvice(d, cfg, master) {
  if (d.silent) return tr`Sem recomendação de ganho para sinal muito baixo ou silêncio.`;
  if (master) return tr`Master: a margem de pré-master não se aplica. Qualquer EQ pode alterar os picos; volta a medir true peak e loudness depois.`;
  return d.headroom < cfg.headroomTarget
    ? tr`Para o master ter onde trabalhar, cria ${f1(cfg.headroomTarget)} dB de margem: baixa cerca de ${f1(cfg.headroomTarget - d.headroom)} dB no master bus. Baixar o fader não recupera transientes já limitados.`
    : tr`Margem de trabalho disponível. Preserva os transientes; não aumentes a limitação só para igualar o volume da referência.`;
}

export function contrastText(s, c, sections) {
  if (!c?.available) return null;
  const prev = sections[c.previous];
  const median = quantile(sections.filter(z => !z.dynamics.silent && !z.dynamics.short).map(z => z.dynamics.rms), .5), offset = s.dynamics.rms - median;
  const head = c.flagged ? tr`Grande contraste a rever` : tr`Transição dentro dos limites`;
  const span = `${timeLabel(prev.start)}–${timeLabel(prev.end)} → ${timeLabel(s.start)}–${timeLabel(s.end)}`;
  const crest = c.crestDB === null ? '—' : sg(c.crestDB) + ' dB';
  const big = c.strongest ? ' ' + tr`Maior mudança: ${BANDS[c.strongest.band][0]}–${BANDS[c.strongest.band][1]} Hz, ${sg(c.strongest.delta)} dB.` : '';
  return {
    title: `${head} · ${span}`,
    body: tr`Nível RMS ${sg(c.levelDB)} dB; contraste tonal ${f1(c.toneDB)} dB; crest mediano ${crest}.` + big + ' ' + tr`Este bloco está ${sg(offset)} dB face à mediana dos blocos ativos.`,
    action: c.reasons.includes('nível')
      ? tr`Se a mudança de nível não for intencional, experimenta automação de cerca de ${sg(-offset)} dB. Uma entrada de refrão pode justificar o contraste.`
      : c.reasons.length ? tr`Revê o equilíbrio das pistas nesta transição; não apliques o desvio como ganho de EQ.` : '',
  };
}
