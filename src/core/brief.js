// brief.json: a ponte entre a ferramenta online e o plugin (schema mastering-brief/1).
// O plugin lê direction + targets para posicionar os eixos e destinations para os estágios finais; chain é sugestão.
import { AXES, cleanDirection } from './direction.js';
import { BANDS, bandLabel } from './tonal.js';
import { tr } from './i18n.js';

export const BRIEF_SCHEMA = 'mastering-brief/1';
const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;

// ctx: { version, stage, mix, ref, family, profile, opts, direction, source, targets, implications, guidance, fine }
export function buildBrief(ctx) {
  const r = ctx.mix.r, t = ctx.targets, d = t.dest;
  const fixes = [
    ...ctx.guidance.filter(x => x.l == 'bad' || x.l == 'warn').map(x => ({ issue: x.t, detail: x.d, fix: x.fix || '' })),
    ...(ctx.fine?.available ? ctx.fine.events.map(e => ({ t: [r2(e.start), r2(e.end)], hz: [BANDS[e.band][0], BANDS[e.band][1]], issue: tr`Excesso persistente em ${bandLabel(e.band)}`, fix: tr`EQ dinâmica ou ajuste na pista responsável, só nesse trecho.` })) : []),
    ...t.tone.filter(x => Math.abs(x.diff) > 6).map(x => ({ hz: [x.hz, x.hz], issue: x.diff > 0 ? tr`Tom acima do alvo em ${r1(Math.abs(x.diff))} dB` : tr`Tom abaixo do alvo em ${r1(Math.abs(x.diff))} dB`, fix: tr`Corrige na mistura; o master move no máximo ±3 dB.` })),
  ];
  return {
    schema: BRIEF_SCHEMA,
    generator: { name: 'Mixbrief', version: ctx.version, lang: ctx.lang || 'pt' },
    created: new Date().toISOString(),
    source: { file: ctx.mix.name, stage: ctx.stage, sample_rate: r.sr, channels: r.st ? 2 : 1, duration_s: r2(r.dur), lufs_i: r2(r.I), tp: r2(r.tp), peak: r2(r.peak), plr: r2(r.plr), lra: r2(r.lra) },
    reference: ctx.ref ? { file: ctx.ref.name, lufs_i: r2(ctx.ref.r.I), tp: r2(ctx.ref.r.tp), plr: r2(ctx.ref.r.plr) } : null,
    context: { family: ctx.family, profile: ctx.profile, direction_source: ctx.source },
    direction: cleanDirection(ctx.direction),
    targets: {
      tilt_db_per_oct: t.slope,
      tone: t.tone.map(x => ({ hz: x.hz, db: x.db })),
      plr_db: t.plr,
      lra_lu: t.lra,
      side_db: t.side.target,
      low_mono_hz: t.lowMono,
      preserve_block_contrast: true,
    },
    destinations: {
      streaming: { platform_lufs: d.mp3.T, lufs: d.mp3.T, tp: d.mp3.ceil, limiter: true },
      cd: { lufs: d.cd.T, tp: d.cd.ceil, limiter: true, sample_rate: 44100, bits: 16, dither: 'tpdf' },
      vinyl: { lufs: d.vinil.T, peak_dbfs: d.vinil.ceil, limiter: false, low_mono_hz: Math.max(150, t.lowMono), format: ctx.opts.vfmt },
      cassette: { lufs: d.cassete.T, peak_dbfs: d.cassete.ceil, limiter: true, tape: ctx.opts.tape, vu_ref_dbfs: ctx.opts.vu },
    },
    mix_fixes: fixes,
    chain: {
      note: tr`Sugestão de ponto de partida, não ordem.`,
      hpf_hz: 25,
      eq: t.tone.filter(x => x.db !== 0).map(x => ({ hz: x.hz, db: x.db, q: .7 })),
      hf_shelf: t.hfSoften ? { hz: 12000, db: t.hfSoften } : null,
      tape_drive_db: t.tapeDrive,
      comp: { ratio: r1(1.5 + .4 * t.d.density), attack_ms: Math.round(30 - 10 * t.d.density), release_ms: 150, gr_db: r1(1 + 1.5 * Math.max(0, t.d.density + .5)) },
      side_gain_db: t.side.move,
      low_mono_hz: t.lowMono,
    },
    notes: ctx.implications.filter(x => x.l != 'ok').map(x => `${x.t}: ${x.d}${x.fix ? ' → ' + x.fix : ''}`),
  };
}

// Lê um brief e devolve o que a ferramenta reaproveita (direção e contexto). Lança erro legível se não for um brief.
export function parseBrief(text) {
  let j;
  try { j = typeof text == 'string' ? JSON.parse(text) : text; } catch { throw new Error(tr`O ficheiro não é JSON válido.`); }
  if (!j || typeof j != 'object' || typeof j.schema != 'string' || !j.schema.startsWith('mastering-brief/')) throw new Error(tr`Não é um brief (falta "schema": "mastering-brief/1").`);
  const major = +j.schema.split('/')[1];
  if (major !== 1) throw new Error(tr`Versão de brief não suportada: ${j.schema}.`);
  if (!j.direction || !AXES.some(a => a.k in j.direction)) throw new Error(tr`O brief não tem direção.`);
  return { direction: cleanDirection(j.direction), family: j.context?.family ?? null, profile: j.context?.profile ?? null, source: j.source?.file ?? null };
}

export const briefFilename = song => `${String(song || 'mistura').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_')}.brief.json`;
