// Interface do Mixcheck. Todo o texto vindo de ficheiros (nomes) passa por esc().
import { parseWav, encodeWav, demo } from '../core/audio.js';
import { biq, filt, f2, db } from '../core/dsp.js';
import { loudness, truePeak } from '../core/loudness.js';
import { analyzeMix, analyzeReference, analyzeStem } from '../core/analyze.js';
import { BANDS, PROFILES, FACTORS, comparison, bandSlope, bandLabel } from '../core/tonal.js';
import { sectionContrasts, dynamicReading, headroomAdvice, contrastText, DYNAMIC_DEFAULTS, CONTRAST_DEFAULTS } from '../core/timeline.js';
import { fineSummary, FINE_DEFAULTS } from '../core/fine.js';
import { staticPlan, dynamicPlan, buildZLPreset } from '../core/zl.js';
import { stageGuidance, stemFindings, STEM_CATEGORIES } from '../core/advice.js';
import { evaluate, tone, MEDIA, FAMILIES, DEFAULT_OPTS } from '../core/media.js';
import { buildReport, reportText } from '../core/report.js';
import { AXES, NEUTRAL, proposeDirection, directionTargets, directionImplications, spectralTilt, sideRatio } from '../core/direction.js';
import { buildBrief, parseBrief, briefFilename } from '../core/brief.js';
import { f1, sg, mmss, timeLabel, esc, hz } from '../core/format.js';
import { drawSpectrum, drawRanges, drawTimeline } from './charts.js';
import { reportPDF } from './pdf.js';
import { tr, T, setLocale, getLocale, pickLocale, LOCALES } from '../core/i18n.js';
import { translateStatic } from './i18n-dom.js';

const VERSION = '__VERSION__';
const $ = id => document.getElementById(id);
const tick = msg => { $('status').textContent = msg; return new Promise(r => setTimeout(r, 0)); };

// ---------- estado ----------
const S = {
  a: null, mix: null, ref: null, stems: [],
  view: 'resumo', medium: 'cassete', block: 0,
  proc: {}, p: null, actx: null, src: null, which: null, t0: 0, off: 0,
  derived: null,
};
const KEY = 'mixcheck-settings-v1', OLD_KEY = 'mixbrief-settings-v1';
const set = {
  stage: 'mix', family: 'pop-rock', profile: 'neutro', tolerance: 3,
  dynamic: { ...DYNAMIC_DEFAULTS }, contrast: { ...CONTRAST_DEFAULTS }, fine: { ...FINE_DEFAULTS },
  zlMode: 'dynamic', zlBoosts: false, media: { ...DEFAULT_OPTS, vscope: 'track' }, theme: null, lang: null,
  direction: { ...NEUTRAL }, dirSource: 'neutral',
};
try { const v = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY)); if (v && typeof v === 'object') for (const k of Object.keys(set)) if (v[k] !== undefined && typeof v[k] === typeof set[k]) set[k] = typeof set[k] === 'object' && set[k] ? { ...set[k], ...v[k] } : v[k]; } catch { /* armazenamento bloqueado ou inválido */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(set)); } catch { /* ignorado */ } };

const model = () => ({ tolerance: set.tolerance, slope: bandSlope(FAMILIES[set.family].slope), offsets: (PROFILES[set.profile] || PROFILES.neutro).offsets, factors: FACTORS });
const master = () => set.stage === 'master';
const mediaOpts = () => ({ ...set.media, family: set.family, tgt: S.proc.cd?.tgt, loudness: set.direction.loudness });

// ---------- idioma ----------
setLocale(set.lang || pickLocale(navigator.languages || [navigator.language]));
const fileInfo = () => { const a = S.a; return a.demo ? tr`A mostrar um exemplo sintético. Carrega um WAV (ou larga-o na página) para analisar o teu.` : `${a.name} · ${a.sr} Hz · ${a.ch.length > 1 ? tr`estéreo` : tr`mono`} · ${mmss(a.ch[0].length / a.sr)}`; };
const stemsLabel = n => n ? (n > 1 ? tr`${n} ficheiros` : tr`1 ficheiro`) : tr`opcional`;
function applyLang() {
  document.documentElement.lang = getLocale();
  $('lang').value = getLocale();
  translateStatic();
  if (S.stems.length) $('nStems').textContent = stemsLabel(S.stems.length);
}
$('lang').onchange = () => {
  set.lang = $('lang').value; setLocale(set.lang); save();
  applyLang(); syncDials();
  if (S.a?.demo) S.a.name = S.mix.name = tr`Exemplo sintético (16 s)`;
  if (S.a && !busy) $('status').textContent = fileInfo();
  renderAll();
};

// ---------- leitura de ficheiros ----------
function ctx() { if (!S.actx) S.actx = new (window.AudioContext || window.webkitAudioContext)(); return S.actx; }
async function readAudio(f) {
  const ab = await f.arrayBuffer();
  let a = null;
  try { a = parseWav(ab); } catch { a = null; }
  if (!a) {
    const b = await ctx().decodeAudioData(ab.slice(0));
    a = { sr: b.sampleRate, ch: [...Array(Math.min(2, b.numberOfChannels))].map((_, i) => b.getChannelData(i).slice()) };
  }
  a.name = f.name;
  return a;
}

// ---------- análise ----------
let busy = false;
async function runMix(a) {
  busy = true;
  stop(); S.p = null; S.proc = {};
  try {
    S.a = a;
    S.mix = await analyzeMix(a, tick);
    S.block = 0;
    $('status').textContent = fileInfo();
    renderAll();
  } catch (e) {
    console.error(e);
    $('status').textContent = tr`Erro na análise: ${e.message}. Experimenta exportar como WAV PCM.`;
  } finally { busy = false; }
}

$('fMix').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  $('nMix').textContent = f.name;
  await tick(tr`A ler ${f.name}…`);
  try { await runMix(await readAudio(f)); } catch (err) { $('status').textContent = tr`Não consegui ler este ficheiro: ${err.message}`; }
});
$('fRef').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  $('nRef').textContent = f.name;
  try { S.ref = await analyzeReference(await readAudio(f), tick); $('clearRef').hidden = false; proposeFromRef(); $('status').textContent = tr`Referência: ${f.name} (${f1(S.ref.r.I)} LUFS). Direção proposta a partir dela, no separador «Direção».`; renderAll(); }
  catch (err) { $('status').textContent = tr`Não consegui ler a referência: ${err.message}`; }
});
$('clearRef').addEventListener('click', () => { S.ref = null; if (set.dirSource === 'reference') { set.direction = { ...NEUTRAL }; set.dirSource = 'neutral'; save(); syncDials(); } $('fRef').value = ''; $('nRef').textContent = tr`opcional`; $('clearRef').hidden = true; renderAll(); });
$('fStems').addEventListener('change', async e => {
  const files = [...e.target.files], out = [], errs = [];
  $('nStems').textContent = stemsLabel(files.length);
  for (let i = 0; i < files.length; i++) {
    await tick(tr`A analisar stem ${i + 1}/${files.length}: ${files[i].name}`);
    try { out.push(analyzeStem(await readAudio(files[i]))); } catch (err) { errs.push(`${files[i].name}: ${err.message}`); }
  }
  S.stems = out;
  $('status').textContent = (out.length == 1 ? tr`1 stem analisado.` : tr`${out.length} stems analisados.`) + (errs.length ? ' ' + tr`Erros:` + ' ' + errs.join(' · ') : '');
  renderAll();
  if (out.length) setView('stems');
});

// ---------- derivações (recalculadas quando mudam definições, sem reanalisar) ----------
function derive() {
  const mix = S.mix, rows = comparison(mix.bands, S.ref?.bands || null, model());
  const contrasts = sectionContrasts(mix.sections, set.contrast);
  const fine = fineSummary(mix.bands, mix.fine, rows, set.stage, set.fine);
  const guidance = stageGuidance(mix.bands, mix.r, rows, set.dynamic, master());
  const media = Object.fromEntries(MEDIA.map(m => [m, evaluate(mix.r, m, mediaOpts(), set.stage, S.ref?.r.curve || null)]));
  const zl = set.zlMode === 'dynamic' ? dynamicPlan(mix.bands, fine, set.stage) : staticPlan(mix.bands, rows, set.stage, set.zlBoosts);
  const stemsF = S.stems.length ? stemFindings(S.stems, mix.bands, rows, master()) : [];
  const dir = directionDerive(mix, guidance, fine);
  const report = buildReport({ version: VERSION, stage: set.stage, settings: { family: set.family, profile: set.profile, tolerance: set.tolerance, dynamic: set.dynamic, contrast: set.contrast, fine: set.fine, media: set.media }, mix, ref: S.ref, stems: S.stems, rows, guidance, contrasts, fineSummary: fine, media, zlPlan: zl, stemFindings: stemsF, direction: { values: dir.brief.direction, source: set.dirSource, targets: dir.targets, implications: dir.implications } });
  return { rows, contrasts, fine, guidance, media, zl, stemsF, report, dir };
}

const LED = { bad: 'vc-led--rec', warn: 'vc-led--warn', info: 'vc-led--info', ok: '' };
const li = x => `<li class="${x.l}"><span class="vc-led ${LED[x.l] || ''}"></span><div><strong>${esc(x.t)}</strong><p>${esc(x.d)}</p>${x.fix ? `<p class="fix">${esc(x.fix)}</p>` : ''}</div></li>`;
const kv = ([a, b, c]) => `<div class="kv"><span>${esc(a)}</span><b>${esc(b)}</b><small>${esc(c)}</small></div>`;
const count = (list, l) => list.filter(x => x.l == l).length;

function renderAll() {
  if (!S.mix) return;
  S.derived = derive();
  renderResumo(); renderDirecao(); renderTonal(); renderTempo(); renderStems(); renderSuporte(); renderRelatorio();
  renderBadges();
}

// ---------- direção ----------
function directionDerive(mix, guidance, fine) {
  const targets = directionTargets(set.direction, { r: mix.r, family: set.family, refCurve: S.ref?.r.curve || null, opts: mediaOpts() });
  const implications = directionImplications(targets, mix.r);
  const brief = buildBrief({ version: VERSION, lang: getLocale(), stage: set.stage, mix, ref: S.ref, family: set.family, profile: set.profile, opts: set.media, direction: set.direction, source: set.dirSource, targets, implications, guidance, fine });
  return { targets, implications, brief };
}
function proposeFromRef() {
  const p = proposeDirection(S.ref?.r || null, set.family);
  set.direction = p.direction; set.dirSource = p.source; save(); syncDials();
}
const dials = [...document.querySelectorAll('.vc-dial[data-axis]')];
const dialValue = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v * 100))}`;
function setDial(el, v) {
  const n = Math.round(v * 100);
  el.setAttribute('aria-valuenow', n); el.style.setProperty('--value', (n + 100) / 200);
  const ax = AXES.find(a => a.k === el.dataset.axis);
  el.setAttribute('aria-valuetext', `${dialValue(v)} (${T(v < 0 ? ax.lo : v > 0 ? ax.hi : 'neutro')})`);
  $('dv-' + ax.k).textContent = dialValue(v);
}
function syncDials() { for (const el of dials) setDial(el, set.direction[el.dataset.axis]); }
let dirFrame = 0, dirTimer = 0;
for (const el of dials) el.addEventListener('input', e => {
  const n = Number.isFinite(e.detail) ? e.detail : +el.getAttribute('aria-valuenow'), v = Math.max(-1, Math.min(1, n / 100));
  if (v === set.direction[el.dataset.axis]) return;
  set.direction = { ...set.direction, [el.dataset.axis]: v }; set.dirSource = 'manual';
  const ax = AXES.find(a => a.k === el.dataset.axis);
  el.setAttribute('aria-valuetext', `${dialValue(v)} (${T(v < 0 ? ax.lo : v > 0 ? ax.hi : 'neutro')})`);
  $('dv-' + ax.k).textContent = dialValue(v);
  // Painel da direção ao ritmo do ecrã; o resto (suportes, relatório) quando o gesto acalma.
  cancelAnimationFrame(dirFrame); dirFrame = requestAnimationFrame(() => { if (!S.derived) return; S.derived.dir = directionDerive(S.mix, S.derived.guidance, S.derived.fine); renderDirecao(); });
  clearTimeout(dirTimer); dirTimer = setTimeout(() => { save(); renderAll(); }, 300);
});
$('dirPropose').onclick = () => { proposeFromRef(); renderAll(); };
$('dirReset').onclick = () => { set.direction = { ...NEUTRAL }; set.dirSource = 'neutral'; save(); syncDials(); renderAll(); };
$('dirExport').onclick = () => { if (!S.derived) return; download(new Blob([JSON.stringify(S.derived.dir.brief, null, 2)], { type: 'application/json' }), briefFilename(S.mix.name)); };
$('fBrief').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const b = parseBrief(await f.text());
    set.direction = b.direction; set.dirSource = 'brief';
    if (b.family && FAMILIES[b.family]) { set.family = b.family; $('family').value = b.family; }
    if (b.profile && PROFILES[b.profile]) { set.profile = b.profile; $('profile').value = b.profile; }
    save(); syncDials(); renderAll();
    $('status').textContent = b.source ? tr`Direção carregada de ${f.name} (brief de ${b.source}).` : tr`Direção carregada de ${f.name}.`;
  } catch (err) { $('status').textContent = tr`Não consegui ler o brief: ${err.message}`; }
});
const SRC = { neutral: () => tr`Direção neutra: o habitual em masters comerciais da família escolhida.`, reference: () => tr`Proposta a partir da referência: a posição dela em cada eixo. Ajusta à vontade.`, manual: () => tr`Direção ajustada por ti.`, brief: () => tr`Direção carregada de um brief.` };
function renderDirecao() {
  const { targets: t, implications, brief } = S.derived.dir, r = S.mix.r;
  $('dirPropose').disabled = !S.ref;
  $('dirSource').textContent = SRC[set.dirSource]?.() || '';
  const tilt = spectralTilt(r), side = sideRatio(r);
  $('dirFigs').innerHTML = [
    [tr`Inclinação`, `${f1(t.slope)} dB/oct`, tr`Mistura: ${f1(tilt)} dB/oct (100 Hz–10 kHz).`],
    [tr`PLR do master`, `${f1(t.plr[0])}–${f1(t.plr[1])} dB`, tr`Mistura: ${f1(r.plr)} dB.`],
    ['LRA', `${f1(t.lra[0])}–${f1(t.lra[1])} LU`, tr`Mistura: ${f1(r.lra)} LU. Preserva o contraste entre blocos.`],
    [tr`Lados face ao centro`, side == null ? tr`mono` : `${f1(t.side.target)} dB`, side == null ? tr`Ficheiro mono.` : tr`Mistura: ${f1(side)} dB · no master: ${sg(t.side.move)} dB nos lados.`],
    [tr`Graves em mono`, `< ${t.lowMono} Hz`, tr`Mais largo, mais baixo o corte; o vinil fica sempre em 150 Hz ou mais.`],
    [tr`Cor`, t.tapeDrive ? tr`fita ${f1(t.tapeDrive)} dB` : tr`limpa`, t.hfSoften ? tr`Agudos ${sg(t.hfSoften)} dB acima de 12 kHz.` : tr`Sem amaciar os agudos.`],
  ].map(kv).join('');
  $('dirSug').innerHTML = implications.map(li).join('');
  const nm = { mp3: tr`Streaming`, cd: tr`CD`, vinil: tr`Vinil`, cassete: tr`Cassete` };
  $('dirDest').innerHTML = `<table><thead><tr><th>${tr`Destino`}</th><th>${tr`Alvo`}</th><th>${tr`Teto`}</th><th>${tr`Ganho`}</th><th>${tr`Limitação`}</th><th>${tr`PLR final`}</th></tr></thead><tbody>${Object.entries(t.dest).map(([m, v]) => `<tr><td>${nm[m]}</td><td>${f1(v.T)} LUFS</td><td>${f1(v.ceil)} ${v.unit}</td><td>${sg(v.gain)} dB</td><td>${v.limiter ? f1(v.lim) + ' dB' : tr`sem limiter`}</td><td>${f1(v.plr)} dB</td></tr>`).join('')}</tbody></table>`;
  $('dirTone').innerHTML = `<table class="matrix"><thead><tr><th class="time">Hz</th>${t.tone.map(x => `<th>${hz(x.hz)}</th>`).join('')}</tr></thead><tbody><tr><th class="time">${tr`Diferença`}</th>${t.tone.map(x => `<td>${sg(x.diff)}</td>`).join('')}</tr><tr><th class="time">${tr`EQ do master`}</th>${t.tone.map(x => `<td class="${x.db ? (x.db > 0 ? 'c-low' : 'c-high') : 'c-na'}">${x.db ? sg(x.db) : '0'}</td>`).join('')}</tr></tbody></table>`;
  $('dirFixes').innerHTML = brief.mix_fixes.length ? brief.mix_fixes.map(x => li({ l: 'warn', t: x.issue + (x.t ? ` · ${timeLabel(x.t[0])}–${timeLabel(x.t[1])}` : ''), d: x.detail || (x.hz ? `${hz(x.hz[0])}${x.hz[1] !== x.hz[0] ? '–' + hz(x.hz[1]) : ''} Hz` : ''), fix: x.fix })).join('') : li({ l: 'ok', t: tr`Nada a corrigir antes do master`, d: '', fix: '' });
  $('briefText').textContent = JSON.stringify(brief, null, 2);
}

// ---------- resumo ----------
function renderResumo() {
  const { guidance, media, contrasts, fine, rows } = S.derived, r = S.mix.r, d = S.mix.bands.dynamics;
  const pri = [...guidance];
  const flagged = contrasts.filter(c => c.flagged).length;
  if (flagged) pri.push({ l: 'warn', t: flagged == 1 ? tr`1 transição com grande contraste` : tr`${flagged} transições com grande contraste`, d: tr`Mudanças de nível, timbre ou dinâmica entre blocos de 10 s.`, fix: tr`Vê o separador «No tempo». Uma entrada de refrão pode justificar o contraste.` });
  if (fine.available && fine.events.length) pri.push({ l: 'info', t: tr`${fine.events.length} excessos persistentes`, d: tr`Em ${fine.bands.length} banda(s), detetados pela análise fina.`, fix: tr`Vê «No tempo» e o preset dinâmico para o ZL Equalizer 2 em «Tom».` });
  const ord = { bad: 0, warn: 1, info: 2, ok: 3 };
  pri.sort((a, b) => ord[a.l] - ord[b.l]);
  $('resumoH').textContent = master() ? tr`Prioridades no master` : tr`Prioridades na mistura`;
  $('resumoSug').innerHTML = pri.map(li).join('');
  const out = rows.filter(z => z.valid && z.state !== 'ok').length;
  $('resumoFigs').innerHTML = [
    [tr`Loudness integrado`, `${f1(r.I)} LUFS`, S.ref ? tr`Referência: ${f1(S.ref.r.I)} LUFS.` : 'ITU-R BS.1770.'],
    [tr`True peak`, `${sg(r.tp)} dBTP`, tr`Sample peak ${sg(r.peak)} dBFS.`],
    [tr`PLR (pico − loudness)`, `${f1(r.plr)} dB`, master() ? tr`Abaixo de 8 dB soa esmagado.` : tr`Margem dinâmica da mistura.`],
    [tr`Loudness range`, `${f1(r.lra)} LU`, tr`Diferença entre partes calmas e fortes.`],
    [tr`Crest mediano`, `${f1(d.medianCrest)} dB`, tr`Pico − RMS em janelas ativas de 400 ms.`],
    [tr`Correlação estéreo`, r.st ? f1(r.corr, 2) : tr`mono`, r.st ? tr`Graves (< 150 Hz): ${f1(r.corrLow, 2)}.` : tr`Ficheiro mono.`],
    [tr`Bandas fora do alvo`, tr`${out} de 9`, S.ref ? tr`Face à referência carregada.` : tr`Face ao modelo da família e perfil.`],
  ].map(kv).join('');
  $('resumoMedia').innerHTML = MEDIA.map(m => {
    const v = media[m], b = count(v.sug, 'bad'), w = count(v.sug, 'warn');
    return `<button class="vc-btn vc-btn--secondary" type="button" data-go="${m}"><span class="vc-led ${b ? 'vc-led--rec' : w ? 'vc-led--warn' : 'vc-led--on'}"></span>${esc(v.name[0].toUpperCase() + v.name.slice(1))} · ${b ? (b > 1 ? tr`${b} problemas` : tr`1 problema`) : w ? (w > 1 ? tr`${w} avisos` : tr`1 aviso`) : tr`pronto`}</button>`;
  }).join('');
  $('resumoMediaCap').textContent = master() ? tr`O master avaliado com as regras de cada suporte.` : tr`Para cada suporte, a mistura é levada ao alvo de loudness do suporte (master projetado) e avaliada com as suas regras.`;
  $('resumoMedia').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { setMedium(b.dataset.go); setView('suportes'); });
}

// ---------- tom ----------
function renderTonal() {
  const { rows, zl } = S.derived, mix = S.mix, a = mix.bands;
  const TC = tone(mix.r, 35, 16000, { slope: FAMILIES[set.family].slope, refCurve: S.ref?.r.curve || null });
  S.tonalCurve = TC;
  drawSpectrum($('tSpec'), mix.r, TC, []);
  $('tSpecCap').textContent = S.ref ? tr`Linha azul: o teu ficheiro. Tracejado: a referência «${S.ref.name}», alinhada entre 100 Hz e 5 kHz, com ±4 dB a sombreado.` : tr`Linha azul: o teu ficheiro. Tracejado: inclinação média de masters comerciais de ${FAMILIES[set.family].label.toLowerCase()} (${f1(FAMILIES[set.family].slope)} dB/oitava), com ±4 dB a sombreado.`;
  drawRanges($('tRange'), rows);
  $('tTable').innerHTML = `<table><thead><tr><th>${tr`Banda`}</th><th>${tr`Ficheiro`}</th><th>${tr`Alvo`}</th><th>${tr`Limites`}</th><th>${tr`Desvio`}</th><th>${tr`Estado`}</th></tr></thead><tbody>${rows.map(z => `<tr><td>${bandLabel(z.i)} (${BANDS[z.i][0]}–${BANDS[z.i][1]} Hz)</td><td>${f1(a.band[z.i])}</td><td>${f1(z.target)}</td><td>${tr`${f1(z.lo)} a ${f1(z.hi)}`}</td><td>${z.valid ? sg(z.delta) : '—'}</td><td>${T({ high: 'Possível excesso', low: 'Possível falta', ok: 'Dentro', na: 'N/D' }[z.state])}</td></tr>`).join('')}</tbody></table>`;
  $('zlMode').value = set.zlMode; $('finePersistence').value = set.fine.persistenceSeconds; $('zlBoosts').checked = set.zlBoosts; $('zlBoosts').disabled = set.zlMode === 'dynamic';
  $('zlPreview').innerHTML = zl.filters.length
    ? `<table><thead><tr><th>${tr`Banda`}</th><th>${tr`Frequência`}</th><th>${tr`Ganho`}</th><th>Q</th><th>${zl.mode === 'dynamic' ? tr`Detetor` : tr`Tipo`}</th></tr></thead><tbody>${zl.filters.map(f => `<tr><td>${BANDS[f.band][0]}–${BANDS[f.band][1]} Hz</td><td>${f1(f.frequency)} Hz</td><td>${f.dynamic ? `0 → ${f1(f.targetGain, 2)}` : f1(f.gain, 2)} dB</td><td>${f1(f.q, 2)}</td><td>${f.dynamic ? `${f1(f.threshold)} dBFS · A ${f.attack} / R ${f.release} ms · ${esc(f.confidence)}` : tr`Bell · estéreo`}</td></tr>`).join('')}</tbody></table>`
    : `<p class="empty">${tr`Sem correções elegíveis nos critérios atuais. O preset fica neutro.`}</p>`;
  $('zlInfo').textContent = `${zl.filename} · ` + tr`${zl.filters.length} banda(s), até quatro.` + ' ' + (zl.mode === 'dynamic' ? tr`Base 0 dB, só cortes, threshold absoluto aproximado.` : tr`EQ estática; dinâmica e auto gain desligados.`);
}
$('zlExport').onclick = () => {
  if (!S.derived) return;
  const plan = S.derived.zl;
  download(new Blob([JSON.stringify(buildZLPreset(plan, S.ref?.name), null, 2)], { type: 'application/json' }), plan.filename);
  $('status').textContent = tr`Preset exportado: ${plan.filename}`;
};

// ---------- no tempo ----------
function renderTempo() {
  const { contrasts, fine, rows } = S.derived, mix = S.mix, d = mix.bands.dynamics, sections = mix.sections;
  $('tempoFigs').innerHTML = [
    [tr`Margem global`, `${f1(d.headroom)} dB`, tr`Headroom de sample peak.`],
    [tr`Crest mediano`, `${f1(d.medianCrest)} dB`, tr`Pico − RMS, janelas ativas de 400 ms.`],
    [tr`Loudness range`, `${f1(mix.r.lra)} LU`, 'EBU Tech 3342.'],
    [tr`Transições a rever`, String(contrasts.filter(c => c.flagged).length), tr`Em ${sections.length} blocos de 10 s.`],
  ].map(kv).join('');
  $('tempoReading').textContent = dynamicReading(d, set.dynamic) + ' ' + headroomAdvice(d, set.dynamic, master());
  for (const [id, v] of Object.entries({ headroomTarget: set.dynamic.headroomTarget, crestLow: set.dynamic.crestLow, crestHigh: set.dynamic.crestHigh, contrastLevel: set.contrast.levelDB, contrastTone: set.contrast.toneDB, contrastCrest: set.contrast.crestDB })) $(id).value = v;
  $('headroomTarget').disabled = master();
  S.block = Math.max(0, Math.min(S.block, sections.length - 1));
  const head = `<tr><th class="time">${tr`Bloco`}</th>` + BANDS.map(b => `<th>${hz(b[0])}–${hz(b[1])}</th>`).join('') + `<th>Crest</th><th>${tr`Contraste`}</th></tr>`;
  const body = sections.map((s, i) => {
    const rr = s.tonal ? comparison(s.tonal, S.ref?.bands || null, model()) : [], c = contrasts[i];
    const cells = BANDS.map((_, j) => { const z = rr[j]; return z && z.valid ? `<td class="c-${z.state}" title="${bandLabel(j)}: ${sg(z.delta)} dB">${sg(z.delta)}</td>` : '<td class="c-na">—</td>'; }).join('');
    return `<tr class="${c.flagged ? 'flag' : ''}"><th class="time"><button type="button" data-b="${i}" aria-pressed="${i === S.block}">${timeLabel(s.start)}–${timeLabel(s.end)}</button></th>${cells}<td>${f1(s.dynamics.medianCrest)}</td><td>${c.available ? (c.flagged ? c.reasons.map(T).join(', ') : 'ok') : '—'}</td></tr>`;
  }).join('');
  $('matrix').innerHTML = `<table class="matrix"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  $('matrix').querySelectorAll('[data-b]').forEach(b => b.onclick = () => { S.block = +b.dataset.b; renderTempo(); });
  const s = sections[S.block];
  if (s) {
    const rr = s.tonal ? comparison(s.tonal, S.ref?.bands || null, model()).filter(z => z.valid && z.state !== 'ok').sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)) : [];
    const items = [{ l: 'info', t: `${timeLabel(s.start)}–${timeLabel(s.end)}`, d: (s.tonal ? (rr.length ? rr.map(z => `${bandLabel(z.i)} ${sg(z.delta)} dB`).join(' · ') : tr`Sem bandas fora dos limites.`) : tr`Silêncio ou sinal muito baixo.`) + ' ' + tr`Headroom ${f1(s.dynamics.headroom)} dB; crest mediano ${f1(s.dynamics.medianCrest)} dB.`, fix: dynamicReading(s.dynamics, set.dynamic) }];
    const ct = contrastText(s, contrasts[S.block], sections);
    if (ct) items.push({ l: contrasts[S.block].flagged ? 'warn' : 'ok', t: ct.title, d: ct.body, fix: ct.action });
    $('blockDetail').innerHTML = `<ul class="sug" style="margin-top:18px">${items.map(li).join('')}</ul>`;
  }
  $('fineCap').textContent = fine.available ? tr`${fine.windows} observações de 250 ms; ${fine.bands.length} banda(s) com excesso persistente durante pelo menos ${f1(set.fine.persistenceSeconds, 2)} s.` : tr`Análise fina indisponível.`;
  $('fineEvents').innerHTML = fine.events.length ? `<table><thead><tr><th>${tr`Início`}</th><th>${tr`Fim`}</th><th>${tr`Banda`}</th></tr></thead><tbody>${fine.events.map(e => `<tr><td>${timeLabel(e.start)}</td><td>${timeLabel(e.end)}</td><td>${bandLabel(e.band)} (${BANDS[e.band][0]}–${BANDS[e.band][1]} Hz)</td></tr>`).join('')}</tbody></table>` : `<p class="empty">${tr`Sem excessos persistentes. Transientes breves não contam.`}</p>`;
}

// ---------- stems ----------
function renderStems() {
  if (!S.stems.length) { $('stemTable').innerHTML = `<p class="empty">${tr`Sem stems carregados. Usa o botão «Stems» no topo.`}</p>`; $('stemSug').innerHTML = ''; return; }
  $('stemTable').innerHTML = `<table><thead><tr><th>${tr`Ficheiro`}</th><th>${tr`Categoria`}</th><th>RMS</th><th>${tr`Pico`}</th><th>${tr`Duração`}</th></tr></thead><tbody>${S.stems.map((st, i) => `<tr><td>${esc(st.name)}</td><td><span class="vc-select"><select class="vc-input" data-stem="${i}" aria-label="${esc(tr`Categoria de ${st.name}`)}">${STEM_CATEGORIES.map(c => `<option value="${c}" ${c === st.category ? 'selected' : ''}>${T(c)}</option>`).join('')}</select></span></td><td>${f1(st.rms)} dBFS</td><td>${f1(st.peak)} dBFS</td><td>${f1(st.duration)} s</td></tr>`).join('')}</tbody></table>`;
  $('stemTable').querySelectorAll('[data-stem]').forEach(sel => sel.onchange = () => { S.stems[+sel.dataset.stem].category = sel.value; renderAll(); });
  $('stemSug').innerHTML = S.derived.stemsF.map(li).join('');
}

// ---------- suportes ----------
function setMedium(m) {
  if (S.mix && S.proc[S.medium]) S.proc[S.medium] = readOpt();
  S.medium = m;
  if (S.p) { if (S.which == 'b') stop(); S.p = null; $('pb').disabled = true; $('procinfo').textContent = tr`Os valores vêm das sugestões. Ajusta, gera e compara A/B.`; $('exphint').textContent = ''; }
  for (const b of document.querySelectorAll('.subtabs [data-m]')) b.setAttribute('aria-selected', b.dataset.m === m);
  for (const c of document.querySelectorAll('.mctl')) c.hidden = c.dataset.m !== m;
  renderSuporte();
}
function renderSuporte() {
  if (!S.mix) return;
  const v = S.derived.media[S.medium], r = v.r;
  for (const [id, val] of Object.entries({ tape: set.media.tape, vu: set.media.vu, plat: String(set.media.plat), vfmt: set.media.vfmt, vscope: set.media.vscope })) $(id).value = val;
  $('projNote').textContent = v.pj ? tr`Mistura sem master: os valores abaixo são de um master projetado para ${v.name} (${f1(v.pj.r.I)} LUFS, ${sg(v.pj.shift)} dB de ganho${v.pj.limiter ? (v.pj.lim > .05 ? tr`, ~${f1(v.pj.lim)} dB de limitação` : tr`, sem limitação`) : tr`, sem limiter`}).` : '';
  $('mSpecH').textContent = tr`Espectro para ${v.name}`;
  drawSpectrum($('mSpec'), r, v.e.tone, v.zones);
  const mx = Math.max(...v.e.bands.map(b => b.v));
  $('mBands').innerHTML = v.e.bands.map((b, i) => `<div class="bar"><span>${b.n}</span><span class="bar__track"><i class="${(i == 0 && b.v > -25) || (i >= 5 && b.v > -18) ? 'hot' : ''}" style="width:${Math.max(1, 100 * (b.v + 60) / (mx + 60))}%"></i></span><em>${f1(b.v)} dB</em></div>`).join('');
  $('mFigs').innerHTML = v.figs.map(kv).join('');
  $('mTlH').textContent = v.tl.title;
  drawTimeline($('mTl'), r.dur, v.tl);
  $('mTlCap').textContent = v.tl.cap;
  const nb = count(v.sug, 'bad'), nw = count(v.sug, 'warn');
  $('mSugH').textContent = nb ? tr`Problemas: ${nb} · avisos: ${nw} · ${v.name}` : nw ? tr`Quase pronto para ${v.name} · avisos: ${nw}` : tr`Pronto para ${v.name}`;
  $('mSug').innerHTML = v.sug.map(li).join('');
  $('mChain').innerHTML = v.chain.map(([a, b]) => `<li>${esc(a)} <span>· ${esc(b)}</span></li>`).join('');
  $('procH').textContent = tr`Versão para ${v.name}`;
  const isMaster = master();
  for (const el of $('procPanel').querySelectorAll('input,button')) el.disabled = !isMaster && el.id !== 'pa' && el.id !== 'ps';
  if (!isMaster) { $('procinfo').textContent = tr`Numa mistura sem master, a versão final faz-se no master (em breve no plugin de master). Aqui vês a projeção e podes ouvir o original.`; $('exp').textContent = tr`Exportar`; }
  else {
    if (!S.proc[S.medium]) S.proc[S.medium] = v.def;
    writeOpt(S.proc[S.medium]);
    $('pb').disabled = !S.p;
    $('exp').textContent = v.exp.label;
    if (!S.p) $('procinfo').textContent = tr`Os valores vêm das sugestões. Ajusta, gera e compara A/B.`;
  }
}
document.querySelectorAll('.subtabs [data-m]').forEach(b => b.onclick = () => setMedium(b.dataset.m));
for (const id of ['tape', 'vu', 'plat', 'vfmt', 'vscope']) $(id).addEventListener('change', () => {
  const el = $(id);
  set.media[id] = el.type === 'number' || id === 'plat' ? +el.value : el.value;
  delete S.proc[S.medium]; save(); renderAll();
});

const OPT = ['hpf', 'hpfF', 'mono', 'monoF', 'lpf', 'lpfF', 'shelf', 'shelfG', 'tgt', 'ceil'];
function readOpt() { const o = {}; for (const k of OPT) { const el = $('o_' + k); o[k] = el.type == 'checkbox' ? el.checked : +el.value; } return o; }
function writeOpt(o) { for (const k of OPT) { const el = $('o_' + k); if (el.type == 'checkbox') el.checked = !!o[k]; else el.value = o[k]; } }
$('o_tgt').addEventListener('change', () => { S.proc[S.medium] = readOpt(); if (S.medium === 'cd') renderAll(); });

// ---------- áudio: ouvir, gerar versão, exportar (do pre-master) ----------
function toAB(a) { const b = new AudioBuffer({ numberOfChannels: a.ch.length, length: a.ch[0].length, sampleRate: a.sr }); a.ch.forEach((x, i) => b.copyToChannel(x, i)); return b; }
function pos() { return S.src ? (S.off + ctx().currentTime - S.t0) % (S.a.ch[0].length / S.a.sr) : S.off; }
function play(w) {
  const a = w == 'b' ? S.p : S.a;
  if (!a) return;
  const c = ctx(); c.resume();
  const at = S.src ? pos() : S.off;
  stop(true);
  const s = c.createBufferSource();
  s.buffer = a._ab || (a._ab = toAB(a)); s.loop = true; s.connect(c.destination); s.start(0, at);
  S.src = s; S.t0 = c.currentTime; S.off = at; S.which = w;
  $('pa').classList.toggle('vc-knob--active', w == 'a'); $('pb').classList.toggle('vc-knob--active', w == 'b');
  loop();
}
function stop(keep) {
  if (S.src) { S.off = pos(); try { S.src.stop(); } catch { /* já parado */ } S.src = null; }
  if (!keep) { S.off = 0; S.which = null; $('pa').classList.remove('vc-knob--active'); $('pb').classList.remove('vc-knob--active'); $('ptime').textContent = ''; }
}
function loop() { if (!S.src) return; $('ptime').textContent = `${S.which == 'b' ? tr`Processado` : tr`Original`} · ${mmss(pos())}`; requestAnimationFrame(loop); }

async function makeProc() {
  const a = S.a;
  if (!a || !master()) return;
  S.proc[S.medium] = readOpt();
  const o = S.proc[S.medium], name = S.derived.media[S.medium].name;
  await tick(tr`A gerar versão para ${name}…`);
  const sr = a.sr, st = a.ch.length > 1;
  let L = a.ch[0], R = a.ch[1] || a.ch[0];
  if (o.hpf && o.hpfF > 0) { const k = biq('hp', o.hpfF, .707, 0, sr); L = f2(L, k); R = st ? f2(R, k) : L; }
  if (o.mono && st && o.monoF > 0) {
    const k = biq('hp', o.monoF, .707, 0, sr), n = L.length, M = new Float32Array(n), Sd = new Float32Array(n);
    for (let i = 0; i < n; i++) { M[i] = (L[i] + R[i]) / 2; Sd[i] = (L[i] - R[i]) / 2; }
    const S2 = f2(Sd, k);
    L = new Float32Array(n); R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = M[i] + S2[i]; R[i] = M[i] - S2[i]; }
  }
  if (o.lpf && o.lpfF > 1000 && o.lpfF < sr / 2) { const k = biq('lp', o.lpfF, .707, 0, sr); L = f2(L, k); R = st ? f2(R, k) : L; }
  if (o.shelf && o.shelfG < 0) { const k = biq('hs', 8000, .707, o.shelfG, sr); L = filt(L, k); R = st ? filt(R, k) : L; }
  const ch = (st ? [L, R] : [L]).map((x, i) => x === a.ch[i] ? x.slice() : x);
  const I = loudness(ch, sr).I, tp = truePeak(ch).tp;
  let gain = 10 ** ((o.tgt - I) / 20);
  const cl = 10 ** (o.ceil / 20), capped = tp * gain > cl;
  if (capped) gain = cl / tp;
  for (const x of ch) for (let i = 0; i < x.length; i++) x[i] *= gain;
  const I2 = loudness(ch, sr).I;
  S.p = { sr, ch, name: a.name };
  $('pb').disabled = false;
  $('procinfo').textContent = tr`Resultado: ${f1(I2)} LUFS, true peak ${f1(db(tp * gain))} dBTP.` + (capped ? ' ' + tr`O teto travou o ganho: para chegar a ${f1(o.tgt)} LUFS precisas de um limiter suave.` : '');
  $('status').textContent = tr`Versão para ${name} pronta. Compara A/B.`;
  if (S.which) play(S.which);
}
async function resample(a, to) {
  if (a.sr === to) return a;
  const n = Math.round(a.ch[0].length * to / a.sr), oc = new OfflineAudioContext(a.ch.length, n, to), s = oc.createBufferSource();
  s.buffer = toAB(a); s.connect(oc.destination); s.start();
  const b = await oc.startRendering();
  return { sr: to, ch: a.ch.map((_, i) => b.getChannelData(i)), name: a.name };
}
function mp3(a) {
  if (typeof lamejs == 'undefined') throw new Error(tr`codificador MP3 indisponível`);
  const nc = a.ch.length, enc = new lamejs.Mp3Encoder(nc, a.sr, 320), n = a.ch[0].length, out = [];
  const i16 = a.ch.map(x => { const y = new Int16Array(n); for (let i = 0; i < n; i++) y[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); return y; });
  for (let i = 0; i < n; i += 1152) {
    const b = nc > 1 ? enc.encodeBuffer(i16[0].subarray(i, i + 1152), i16[1].subarray(i, i + 1152)) : enc.encodeBuffer(i16[0].subarray(i, i + 1152));
    if (b.length) out.push(new Uint8Array(b.buffer, b.byteOffset, b.length).slice());
  }
  const f = enc.flush();
  if (f.length) out.push(new Uint8Array(f.buffer, f.byteOffset, f.length).slice());
  return new Blob(out, { type: 'audio/mpeg' });
}
function download(blob, name) {
  const url = URL.createObjectURL(blob), el = document.createElement('a');
  el.href = url; el.download = name; document.body.appendChild(el); el.click(); el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function doExport() {
  if (!master()) return;
  const X = S.derived.media[S.medium].exp;
  if (!S.p) await makeProc();
  if (!S.p) return;
  const base = (S.p.name || 'master').replace(/\.[^.]+$/, '') + '_' + X.suf;
  await tick(tr`A preparar o ficheiro…`);
  let a = S.p;
  if (X.sr) { try { a = await resample(a, X.sr); } catch { $('exphint').textContent = tr`Não consegui converter para 44,1 kHz neste browser.`; return; } }
  download(new Blob([encodeWav(a, X.bits, X.dither)], { type: 'audio/wav' }), base + '.wav');
  const done = [base + '.wav'];
  if (X.mp3) {
    await tick(tr`A codificar MP3 320 kbps…`);
    try { const m = a.sr > 48000 ? await resample(a, 44100) : a; download(mp3(m), base + '_320.mp3'); done.push(base + '_320.mp3'); }
    catch (e) { $('exphint').textContent = tr`MP3 indisponível (${e.message}). Segue só o WAV.`; }
  }
  $('exphint').textContent = tr`Descarregado: ${done.join(' + ')}.`;
  $('status').textContent = tr`Pronto.`;
}
$('mk').onclick = makeProc; $('exp').onclick = doExport;
$('pa').onclick = () => play('a'); $('pb').onclick = () => play('b'); $('ps').onclick = () => stop();

// ---------- relatório ----------
function renderRelatorio() { $('repText').textContent = reportText(S.derived.report); }
$('repCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(reportText(S.derived.report)); $('repCopy').textContent = tr`Copiado`; }
  catch { $('repCopy').textContent = tr`Não foi possível copiar`; }
  setTimeout(() => $('repCopy').textContent = tr`Copiar texto`, 1800);
};
const repName = ext => (S.mix?.name || 'mixcheck').replace(/\.[^.]+$/, '') + ' - Mixcheck.' + ext;
$('repJson').onclick = () => download(new Blob([JSON.stringify(S.derived.report, null, 2)], { type: 'application/json' }), repName('json'));
$('repPdf').onclick = () => { try { download(new Blob([reportPDF(S.derived.report)], { type: 'application/pdf' }), repName('pdf')); } catch (e) { console.error(e); $('status').textContent = tr`Erro ao gerar PDF: ${e.message}`; } };

// ---------- navegação, definições, tema ----------
function renderBadges() {
  const { guidance, media } = S.derived;
  const badge = (id, list) => { const b = count(list, 'bad'), w = count(list, 'warn'), t = $(id); t.querySelector('.n')?.remove(); if (b || w) t.insertAdjacentHTML('beforeend', `<span class="n vc-badge" aria-label="${b ? tr`Problemas: ${b}` : tr`Avisos: ${w}`}"><i class="vc-led ${b ? 'vc-led--rec' : 'vc-led--warn'}"></i>${b || w}</span>`); };
  badge('t-resumo', guidance);
  badge('t-suportes', MEDIA.flatMap(m => media[m].sug));
}
function setView(v) {
  S.view = v;
  for (const t of document.querySelectorAll('.tab')) { const on = t.dataset.v === v; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; }
  for (const s of document.querySelectorAll('.view')) s.hidden = s.dataset.v !== v;
  if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  // Os SVG medem o contentor: só se desenham quando a secção está visível.
  if (S.derived) { if (v === 'tonal') renderTonal(); if (v === 'suportes') renderSuporte(); }
}
const tabs = [...document.querySelectorAll('.tab')];
tabs.forEach((t, i) => {
  t.onclick = () => setView(t.dataset.v);
  t.onkeydown = e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; setView(n.dataset.v); n.focus(); } };
});

for (const r of document.querySelectorAll('input[name=stage]')) {
  r.checked = r.value === set.stage;
  r.onchange = () => { set.stage = r.value; save(); stop(); S.p = null; renderAll(); };
}
$('family').value = set.family; $('profile').value = set.profile; $('tolerance').value = String(set.tolerance);
$('family').onchange = () => { set.family = $('family').value; if (set.dirSource === 'reference') proposeFromRef(); save(); renderAll(); };
$('profile').onchange = () => { set.profile = $('profile').value; save(); renderAll(); };
$('tolerance').onchange = () => { set.tolerance = +$('tolerance').value; save(); renderAll(); };
$('zlMode').onchange = () => { set.zlMode = $('zlMode').value; save(); renderAll(); };
$('zlBoosts').onchange = () => { set.zlBoosts = $('zlBoosts').checked; save(); renderAll(); };
$('finePersistence').onchange = () => { const v = +$('finePersistence').value; if (v >= .5 && v <= 2) { set.fine.persistenceSeconds = v; save(); renderAll(); } };
const num = (id, obj, key) => $(id).onchange = () => {
  const el = $(id), v = +el.value;
  if (!el.checkValidity() || !Number.isFinite(v)) { el.reportValidity(); return; }
  obj[key] = v;
  if (set.dynamic.crestHigh <= set.dynamic.crestLow) { set.dynamic.crestLow = 6; set.dynamic.crestHigh = 12; }
  save(); renderAll();
};
num('headroomTarget', set.dynamic, 'headroomTarget'); num('crestLow', set.dynamic, 'crestLow'); num('crestHigh', set.dynamic, 'crestHigh');
num('contrastLevel', set.contrast, 'levelDB'); num('contrastTone', set.contrast, 'toneDB'); num('contrastCrest', set.contrast, 'crestDB');

function applyTheme() { if (set.theme) document.documentElement.dataset.theme = set.theme; else delete document.documentElement.dataset.theme; }
$('theme').onclick = () => {
  const now = set.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  set.theme = now === 'dark' ? 'light' : 'dark'; save(); applyTheme();
};
applyTheme();
applyLang();
syncDials();

// Largar um ficheiro em qualquer sítio da página = carregar a mistura.
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
document.addEventListener('drop', async e => {
  e.preventDefault(); document.body.classList.remove('drop');
  const f = e.dataTransfer.files[0];
  if (!f || busy) return;
  $('nMix').textContent = f.name;
  try { await runMix(await readAudio(f)); } catch (err) { $('status').textContent = tr`Não consegui ler este ficheiro: ${err.message}`; }
});
// Redesenha só os SVG quando os contentores mudam de tamanho (sem tocar no resto da página).
const ro = new ResizeObserver(() => {
  if (!S.derived) return;
  if (S.view === 'tonal') { drawSpectrum($('tSpec'), S.mix.r, S.tonalCurve, []); drawRanges($('tRange'), S.derived.rows); }
  if (S.view === 'suportes') { const v = S.derived.media[S.medium]; drawSpectrum($('mSpec'), v.r, v.e.tone, v.zones); drawTimeline($('mTl'), v.r.dur, v.tl); }
});
for (const id of ['tSpecBox', 'tRangeBox', 'mSpecBox', 'mTlBox']) ro.observe($(id));

// ---------- arranque ----------
setMedium('cassete');
const start = location.hash.slice(1);
setView(document.querySelector(`.view[data-v="${start}"]`) ? start : 'resumo');
runMix(demo());
