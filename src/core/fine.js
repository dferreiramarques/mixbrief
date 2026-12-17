// Análise fina (vinda do MAPP v2.7): observações independentes de 250 ms, janelas sobrepostas
// de 750 ms. Um excesso só conta se persistir durante o tempo escolhido.
import { tr } from './i18n.js';
import { db, quantile } from './dsp.js';
import { slice } from './audio.js';
import { bandAnalysis, BANDS } from './tonal.js';
import { timeLabel } from './format.js';

export const FINE_DEFAULTS = { windowSeconds: .75, hopSeconds: .25, persistenceSeconds: .75, minimumBandShare: .01 };

export async function analyzeFine(a, progress = async () => {}) {
  const chunks = [], seconds = a.ch[0].length / a.sr, hop = .25;
  const detectors = BANDS.map(([lo, hi]) => {
    const freq = Math.sqrt(lo * hi), q = Math.max(.5, Math.min(1.4, freq / (hi - lo))), w = 2 * Math.PI * freq / a.sr, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
    return { valid: hi <= a.sr / 2, b0: alpha / a0, b2: -alpha / a0, a1: -2 * Math.cos(w) / a0, a2: (1 - alpha) / a0, z: a.ch.map(() => [0, 0]) };
  });
  for (let start = 0, index = 0; start < seconds; start += hop, index++) {
    if (index % 8 === 0) await progress(tr`Análise fina: ${timeLabel(start)} / ${timeLabel(seconds)}…`);
    const end = Math.min(seconds, start + hop), piece = slice(a, start, end), from = Math.round(start * a.sr), to = Math.round(end * a.sr), n = piece.ch[0].length, side = [];
    for (let j = 0; j < 9; j++) {
      const d = detectors[j];
      let sum = 0;
      if (!d.valid) { side.push(null); continue; }
      for (let ch = 0; ch < a.ch.length; ch++) {
        let [z1, z2] = d.z[ch];
        const x = a.ch[ch];
        for (let i = from; i < to; i++) { const y = d.b0 * x[i] + z1; z1 = -d.a1 * y + z2; z2 = d.b2 * x[i] - d.a2 * y; sum += y * y; }
        d.z[ch] = [z1, z2];
      }
      side.push(10 * Math.log10(Math.max(1e-24, sum / Math.max(1, n) * 2 / a.ch.length)));
    }
    let power = 0;
    for (const x of a.ch) for (let i = from; i < to; i++) power += x[i] * x[i] / a.ch.length;
    const rms = db(Math.sqrt(power / Math.max(1, n)));
    let tonal = null;
    if (rms > -100 && n > 0) { try { tonal = bandAnalysis(piece, { maxWindows: 1 }); } catch { tonal = null; } }
    chunks.push({ start, end, rms, tonal, side });
  }
  return { windowSeconds: .75, hopSeconds: .25, detector: tr`passa-banda de 2.ª ordem aproximado, RMS, soma energética estéreo`, chunks };
}

// rows: comparison(mix, ref, model). stage: 'mix' | 'master'.
export function fineSummary(mix, fine, rows, stage, cfg = FINE_DEFAULTS) {
  if (!fine) return { available: false, bands: [], events: [], windows: 0 };
  const chunks = fine.chunks;
  const windows = chunks.map((chunk, i) => {
    const portion = chunks.slice(Math.max(0, i - 2), i + 1), dur = portion.reduce((s, v) => s + v.end - v.start, 0);
    if (dur < .5) return null;
    const energy = BANDS.map((_, j) => portion.reduce((s, v) => s + (v.tonal?.energy[j] || 0) * (v.end - v.start), 0) / dur);
    const total = energy.reduce((s, v) => s + v, 0), mean = total / mix.width.reduce((s, v) => s + v, 0);
    return energy.map((e, j) => mix.width[j] && mean > 0 ? 10 * Math.log10(Math.max(1e-24, e / mix.width[j] / mean)) - rows[j].target : null);
  });
  const result = [], events = [], floor = Math.max(-65, mix.rms - 40);
  for (let j = 0; j < 9; j++) {
    const t = rows[j];
    if (!t.valid) continue;
    const runs = [];
    let run = null, activeSeconds = 0;
    chunks.forEach((c, i) => {
      const total = c.tonal?.energy.reduce((s, v) => s + v, 0) || 0, active = c.rms > floor && total > 0;
      if (active) activeSeconds += c.end - c.start;
      const hot = active && c.tonal.energy[j] / total >= cfg.minimumBandShare && c.tonal.band[j] - t.target > t.limit;
      if (hot) { if (!run) run = { start: c.start, end: c.end, indices: [] }; run.end = c.end; run.indices.push(i); }
      else if (run) { runs.push(run); run = null; }
    });
    if (run) runs.push(run);
    const sustained = runs.filter(r => r.end - r.start + 1e-8 >= cfg.persistenceSeconds && quantile(r.indices.map(i => windows[i]?.[j]).filter(Number.isFinite), .5) > t.limit);
    if (!sustained.length) continue;
    const indices = sustained.flatMap(r => r.indices), excess = indices.map(i => Math.max(0, (windows[i]?.[j] ?? 0) - t.limit));
    const hotLevels = indices.map(i => chunks[i].side[j]).filter(Number.isFinite);
    if (!hotLevels.length) continue;
    const selected = new Set(indices), baseline = chunks.filter((c, i) => !selected.has(i) && c.rms > floor && Number.isFinite(c.side[j])).map(c => c.side[j]);
    const hotLevel = quantile(hotLevels, .25), baselineLevel = quantile(baseline, .8), separation = baselineLevel === null ? null : hotLevel - baselineLevel;
    const rawThreshold = separation !== null && separation >= 4 ? (hotLevel + baselineLevel) / 2 : hotLevel - 3;
    const threshold = Math.round(Math.max(-75, Math.min(-1, rawThreshold)) * 10) / 10;
    if (hotLevel < -75) continue;
    const freq = Math.sqrt(BANDS[j][0] * BANDS[j][1]), q = Math.round(Math.max(.5, Math.min(1.4, freq / (BANDS[j][1] - BANDS[j][0]))) * 1000) / 1000;
    const maxCut = stage === 'master' ? 1.5 : 2, magnitude = Math.max(.5, Math.round(Math.min(maxCut, quantile(excess, .75) * .35) * 4) / 4);
    const secs = sustained.reduce((s, r) => s + r.end - r.start, 0);
    result.push({
      band: j, frequency: Math.round(freq * 10) / 10, gain: 0, targetGain: -magnitude, q, type: 'Peak', stereo: 'Stereo', dynamic: true, threshold, knee: 3,
      attack: freq < 250 ? 150 : freq < 2000 ? 80 : 40, release: freq < 250 ? 400 : freq < 2000 ? 250 : 180, rmsLength: 20, rmsMix: 100, relative: false,
      seconds: secs, coverage: activeSeconds ? secs / activeSeconds : 0, confidence: separation !== null && separation >= 4 ? tr`separação de nível útil` : tr`threshold a confirmar`,
      separationDB: separation, excessDB: quantile(excess, .75), events: sustained.map(r => ({ start: r.start, end: r.end })),
    });
    sustained.forEach(r => events.push({ band: j, start: r.start, end: r.end }));
  }
  result.sort((a, b) => b.seconds * b.excessDB - a.seconds * a.excessDB);
  events.sort((a, b) => a.start - b.start || a.band - b.band);
  return { available: true, bands: result, events, windows: windows.length, settings: cfg, activeFloorDBFS: floor };
}
