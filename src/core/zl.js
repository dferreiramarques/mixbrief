// Preset nativo do ZL Equalizer 2 (formato da release 1.4.1), vindo do MAPP v2.7.
// Fontes do formato no README. O plugin obtém-se à parte; não incluímos código do ZL.
import { tr } from './i18n.js';
import { BANDS } from './tonal.js';

const ZL_DEFAULTS = {
  globals: { total_filter_structure: 0, total_external_side: 0, total_bypass: 0, total_output_gain: 0, total_gain_scale: 100, total_auto_gain: 0, total_static_gain: 0, total_phase_flip: 0, total_lookahead: 0 },
  band: { filter_status: 0, filter_type: 0, order: 1, lr_mode: 0, freq: 1000, gain: 0, target_gain: 0, q: .707, dynamic_on: 0, dynamic_learn: 0, dynamic_bypass: 0, dynamic_relative: 0, side_swap: 0, side_link: 0, threshold: -40, knee_width: 8, attack: 100, release: 500, dynamic_rms_length: 0, dynamic_rms_mix: 50, dynamic_smooth: 100, side_filter_type: 0, side_order: 1, side_freq: 1000, side_q: .707 },
  nonAutomatable: { eq_max_db: 1, fft_top_db: 1, fft_min_db: 0, fft_pre_on: 1, fft_post_on: 1, fft_side_on: 0, fft_smooth_oct_value: 1, fft_smooth_erb_value: 1, fft_smooth_type: 1, fft_speed: 2, fft_tilt: 3, fft_freeze_on: 0, fft_stereo: 0, collision_on: 0, collision_strength: .5 },
};

export function zlFilename(song, dynamic) {
  let b = String(song || 'Musica').normalize('NFC').replace(/\.(wav|wave|mp3|flac|aiff?|ogg|m4a|aac)$/i, '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  b = Array.from(b || 'Musica').slice(0, 120).join('');
  return b + ' - Mixcheck ZL EQ2' + (dynamic ? ' Dynamic' : '') + '.json';
}

// Plano estático: até 4 bandas fora do intervalo, cortes pequenos (e reforços opcionais).
export function staticPlan(mix, rows, stage, boosts) {
  const master = stage === 'master', total = mix.energy.reduce((s, v) => s + v, 0);
  const cand = rows.filter(z => z.valid && z.state !== 'ok' && (z.state === 'high' || boosts) && total > 0 && mix.energy[z.i] / total >= .005)
    .sort((a, b) => (Math.abs(b.delta) - b.limit) - (Math.abs(a.delta) - a.limit)).slice(0, 4);
  const filters = cand.map(z => {
    const excess = Math.max(0, Math.abs(z.delta) - z.limit), magnitude = Math.max(.5, Math.round(Math.min(z.delta > 0 ? (master ? 1.5 : 2) : 1, .35 * excess) * 4) / 4);
    const [lo, hi] = BANDS[z.i];
    return { band: z.i, frequency: Math.round(Math.sqrt(lo * hi) * 10) / 10, gain: z.delta > 0 ? -magnitude : magnitude, q: Math.round(Math.max(.5, Math.min(1.4, Math.sqrt(lo * hi) / (hi - lo))) * 1000) / 1000, delta: z.delta, limit: z.limit, dynamic: false };
  }).sort((a, b) => a.frequency - b.frequency);
  return { mode: 'static', filename: zlFilename(mix.name, false), song: mix.name, stage, filters, outputGain: -filters.reduce((s, f) => s + Math.max(0, f.gain), 0), boosts };
}

export function dynamicPlan(mix, summary, stage) {
  const filters = summary.bands.slice(0, 4).sort((a, b) => a.frequency - b.frequency);
  return { mode: 'dynamic', filename: zlFilename(mix.name, true), song: mix.name, stage, filters, outputGain: 0, boosts: false, events: summary.events };
}

export function buildZLPreset(plan, refName) {
  const para = { ...ZL_DEFAULTS.globals }, state = { ...ZL_DEFAULTS.nonAutomatable };
  for (let i = 0; i < 24; i++) for (const [id, value] of Object.entries(ZL_DEFAULTS.band)) para[id + i] = value;
  plan.filters.forEach((f, i) => {
    Object.assign(para, { ['filter_status' + i]: 2, ['filter_type' + i]: 0, ['order' + i]: 1, ['lr_mode' + i]: 0, ['freq' + i]: f.frequency, ['gain' + i]: f.gain, ['target_gain' + i]: f.dynamic ? f.targetGain : f.gain, ['q' + i]: f.q, ['dynamic_on' + i]: f.dynamic ? 1 : 0, ['side_freq' + i]: f.frequency, ['side_q' + i]: f.q });
    if (f.dynamic) Object.assign(para, { ['threshold' + i]: f.threshold, ['knee_width' + i]: f.knee, ['attack' + i]: f.attack, ['release' + i]: f.release, ['dynamic_rms_length' + i]: f.rmsLength, ['dynamic_rms_mix' + i]: f.rmsMix, ['dynamic_relative' + i]: 0, ['dynamic_learn' + i]: 0, ['side_link' + i]: 0 });
  });
  para.total_output_gain = plan.outputGain; para.total_auto_gain = 0; para.total_static_gain = 0;
  const node = (type, properties = {}, children = []) => ({ type, properties, children });
  const tree = (type, values) => node(type, {}, Object.entries(values).map(([id, value]) => node('PARAM', { id, value })));
  return {
    format: 'ZLEqualizerPreset', version: 1,
    state: node('ParaState', {}, [tree('Para', para), tree('State', state)]),
    mixcheck: { targetPlugin: 'ZL Equalizer 2', schemaRelease: '1.4.1', song: plan.song, stage: plan.stage, mode: plan.mode, filters: plan.filters, outputGain: plan.outputGain, reference: refName || tr`modelo`, notes: tr`Preset de ensaio. No modo dinâmico, base 0 dB e cortes limitados com threshold absoluto aproximado: confirma ao mesmo ganho de entrada. Auto gain e sidechain externo desligados.` },
  };
}
