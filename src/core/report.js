// Relatório unificado: um objeto JSON (schema mixbrief-report/1) e uma versão em texto.
import { BANDS, bandLabel } from './tonal.js';
import { tr, T, getLocale } from './i18n.js';
import { f1, sg, timeLabel } from './format.js';

const mark = l => l == 'bad' ? '[!!]' : l == 'warn' ? '[!]' : l == 'info' ? '[i]' : '[ok]';
const strip = ({ l, t, d, fix }) => ({ level: l, title: t, detail: d, action: fix || '' });

// ctx: { version, stage, settings, mix, ref, stems, rows, guidance, contrasts, fineSummary, media: {m: evaluate()}, zlPlan, stemFindings }
export function buildReport(ctx) {
  const { mix, ref } = ctx, r = mix.r;
  return {
    schema: 'mixbrief-report/1',
    app: { name: 'Mixbrief', version: ctx.version, lang: getLocale() },
    date: new Date().toISOString(),
    file: { name: mix.name, stage: ctx.stage, sampleRate: r.sr, channels: r.st ? 2 : 1, durationSeconds: +r.dur.toFixed(2) },
    reference: ref ? { name: ref.name, lufs: +ref.r.I.toFixed(1), truePeak: +ref.r.tp.toFixed(1) } : null,
    settings: ctx.settings,
    measurements: {
      lufsIntegrated: +r.I.toFixed(2), truePeak: +r.tp.toFixed(2), samplePeak: +r.peak.toFixed(2), plr: +r.plr.toFixed(2), lra: +r.lra.toFixed(2),
      correlation: +r.corr.toFixed(3), correlationBelow150: +r.corrLow.toFixed(3), monoLossDB: +r.monoLoss.toFixed(2), dcOffset: r.dc, clips: r.clips,
      medianCrest: mix.bands.dynamics.medianCrest,
    },
    mix: ctx.guidance.map(strip),
    direction: ctx.direction ? {
      axes: ctx.direction.values, source: ctx.direction.source, tiltDbPerOct: ctx.direction.targets.slope, plr: ctx.direction.targets.plr, lra: ctx.direction.targets.lra,
      sideDb: ctx.direction.targets.side.target, lowMonoHz: ctx.direction.targets.lowMono, toneMoves: ctx.direction.targets.tone.map(x => ({ hz: x.hz, db: x.db })),
      implications: ctx.direction.implications.map(strip),
    } : null,
    tonal: ctx.rows.map(z => ({ band: `${BANDS[z.i][0]}-${BANDS[z.i][1]}`, label: bandLabel(z.i), mix: mix.bands.band[z.i], target: z.target, low: z.lo, high: z.hi, delta: z.delta, state: z.state })),
    timeline: mix.sections.map((s, i) => ({ start: s.start, end: s.end, rms: s.dynamics.rms, headroom: s.dynamics.headroom, medianCrest: s.dynamics.medianCrest, contrast: ctx.contrasts[i].available ? { level: ctx.contrasts[i].levelDB, tone: ctx.contrasts[i].toneDB, crest: ctx.contrasts[i].crestDB, flagged: ctx.contrasts[i].reasons.map(T) } : null })),
    persistentExcess: ctx.fineSummary.available ? ctx.fineSummary.events.map(e => ({ start: e.start, end: e.end, band: `${BANDS[e.band][0]}-${BANDS[e.band][1]}` })) : [],
    stems: (ctx.stems || []).map(s => ({ name: s.name, category: s.category, rms: s.rms, peak: s.peak })),
    stemFindings: (ctx.stemFindings || []).map(strip),
    media: Object.fromEntries(Object.entries(ctx.media).map(([m, v]) => [m, {
      name: v.name, projected: !!v.pj, projection: v.pj ? { targetLUFS: v.pj.T, ceiling: v.pj.ceil, gainDB: +v.pj.shift.toFixed(2), limitingDB: +v.pj.lim.toFixed(2) } : null,
      findings: v.sug.map(strip), chain: v.chain.map(([a, b]) => `${a} (${b})`),
    }])),
    zlPreset: ctx.zlPlan ? { mode: ctx.zlPlan.mode, filename: ctx.zlPlan.filename, filters: ctx.zlPlan.filters.map(f => ({ frequency: f.frequency, q: f.q, gain: f.gain, targetGain: f.targetGain ?? f.gain, threshold: f.threshold ?? null })) } : null,
    notes: tr`Heurísticas para orientar experiências, não correções automáticas. Loudness segundo a ITU-R BS.1770; true peak por sobreamostragem 4×. Confirma sempre de ouvido.`,
  };
}

export function reportText(rep) {
  const m = rep.measurements, L = [];
  L.push(`Mixbrief — ${rep.file.name} (${rep.file.stage == 'mix' ? tr`mistura sem master` : tr`master`})`);
  L.push(tr`Loudness ${f1(m.lufsIntegrated)} LUFS · True peak ${sg(m.truePeak)} dBTP · PLR ${f1(m.plr)} dB · LRA ${f1(m.lra)} LU · Correlação ${f1(m.correlation, 2)}`);
  if (rep.reference) L.push(tr`Referência: ${rep.reference.name} (${f1(rep.reference.lufs)} LUFS)`);
  L.push('', '== ' + tr`Na mistura` + ' ==');
  for (const x of rep.mix) L.push(`${mark(x.level)} ${x.title}: ${x.detail}${x.action ? ' → ' + x.action : ''}`);
  if (rep.direction) {
    const D = rep.direction, ax = { brightness: tr`brilho`, density: tr`densidade`, width: tr`largura`, colour: tr`cor`, loudness: tr`loudness` };
    L.push('', '== ' + tr`Direção do master` + ' ==');
    L.push(Object.entries(D.axes).map(([k, v]) => `${ax[k]} ${sg(v * 100, 0)}`).join(' · ') + (D.source == 'reference' ? ' (' + tr`proposta da referência` + ')' : ''));
    L.push(tr`Inclinação ${f1(D.tiltDbPerOct)} dB/oct · PLR ${f1(D.plr[0])}–${f1(D.plr[1])} dB · LRA ${f1(D.lra[0])}–${f1(D.lra[1])} LU · mono abaixo de ${D.lowMonoHz} Hz`);
    const mv = D.toneMoves.filter(x => x.db);
    if (mv.length) L.push(tr`EQ do master:` + ' ' + mv.map(x => `${x.hz >= 1000 ? x.hz / 1000 + 'k' : x.hz} ${sg(x.db)}`).join(' · ') + ' dB');
    for (const x of D.implications.filter(x => x.level != 'ok')) L.push(`${mark(x.level)} ${x.title}: ${x.detail}${x.action ? ' → ' + x.action : ''}`);
  }
  const flagged = rep.timeline.filter(t => t.contrast?.flagged?.length);
  if (flagged.length) { L.push('', '== ' + tr`Transições com grande contraste` + ' =='); for (const t of flagged) L.push(`${timeLabel(t.start)}–${timeLabel(t.end)}: ${t.contrast.flagged.join(', ')}`); }
  if (rep.persistentExcess.length) { L.push('', '== ' + tr`Excessos persistentes` + ' =='); for (const e of rep.persistentExcess) L.push(`${timeLabel(e.start)}–${timeLabel(e.end)} · ${e.band} Hz`); }
  if (rep.stemFindings.length) { L.push('', '== Stems =='); for (const x of rep.stemFindings) L.push(`${mark(x.level)} ${x.title}: ${x.detail}${x.action ? ' → ' + x.action : ''}`); }
  for (const v of Object.values(rep.media)) {
    L.push('', `== ${v.name[0].toUpperCase() + v.name.slice(1)}${v.projected ? ' (' + tr`master projetado` + ')' : ''} ==`);
    for (const x of v.findings.filter(x => x.level != 'ok')) L.push(`${mark(x.level)} ${x.title}: ${x.detail}${x.action ? ' → ' + x.action : ''}`);
    L.push(tr`Cadeia:` + ' ' + v.chain.join(' · '));
  }
  return L.join('\n');
}
