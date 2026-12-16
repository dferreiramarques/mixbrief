// Testes da direção artística e do brief.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo } from '../src/core/audio.js';
import { analyzeMix } from '../src/core/analyze.js';
import { comparison, PROFILES, FACTORS, bandSlope } from '../src/core/tonal.js';
import { evaluate, FAMILIES, DEFAULT_OPTS } from '../src/core/media.js';
import { stageGuidance } from '../src/core/advice.js';
import { fineSummary } from '../src/core/fine.js';
import { DYNAMIC_DEFAULTS } from '../src/core/timeline.js';
import { NEUTRAL, AXES, cleanDirection, proposeDirection, directionTargets, directionImplications, spectralTilt } from '../src/core/direction.js';
import { buildBrief, parseBrief, briefFilename, BRIEF_SCHEMA } from '../src/core/brief.js';

const mixP = analyzeMix(demo());
async function setup(direction = NEUTRAL, family = 'pop-rock') {
  const mix = await mixP;
  const rows = comparison(mix.bands, null, { tolerance: 3, slope: bandSlope(FAMILIES[family].slope), offsets: PROFILES.neutro.offsets, factors: FACTORS });
  const guidance = stageGuidance(mix.bands, mix.r, rows, DYNAMIC_DEFAULTS, false);
  const fine = fineSummary(mix.bands, mix.fine, rows, 'mix');
  const opts = { ...DEFAULT_OPTS };
  const targets = directionTargets(direction, { r: mix.r, family, opts });
  const implications = directionImplications(targets, mix.r);
  const brief = buildBrief({ version: 'test', stage: 'mix', mix, ref: null, family, profile: 'neutro', opts, direction, source: 'manual', targets, implications, guidance, fine });
  return { mix, targets, implications, brief };
}

test('direção limpa: valores fora do intervalo, não numéricos e em falta', () => {
  assert.deepEqual(cleanDirection({ brightness: 3, density: -2, width: 'x', loudness: .333 }), { brightness: 1, density: -1, width: 0, colour: 0, loudness: .35 });
  assert.deepEqual(Object.keys(cleanDirection({})), AXES.map(a => a.k));
});

test('direção neutra segue a família; brilho inclina; densidade baixa o PLR alvo', async () => {
  const { targets: n } = await setup();
  assert.equal(n.slope, -4.5);
  assert.deepEqual(n.plr, [8, 11]);
  const { targets: b } = await setup({ ...NEUTRAL, brightness: 1, density: 1 });
  assert.equal(b.slope, -3);
  assert.ok(b.plr[0] < n.plr[0]);
  // O EQ do master nunca passa de ±3 dB.
  for (const x of [...n.tone, ...b.tone]) assert.ok(Math.abs(x.db) <= 3);
  // Mais brilho pede mais agudos no EQ do master.
  const hi = t => t.tone.find(x => x.hz == 10000).db;
  assert.ok(hi(b) >= hi(n));
});

test('loudness: desloca CD, vinil e cassete; o streaming fica na plataforma', async () => {
  const { targets: a } = await setup(), { targets: b } = await setup({ ...NEUTRAL, loudness: 1 });
  assert.equal(a.dest.cd.T, -12); assert.equal(b.dest.cd.T, -9);
  assert.equal(a.dest.vinil.T, -16); assert.equal(b.dest.vinil.T, -14);
  assert.equal(a.dest.mp3.T, b.dest.mp3.T);
  // A projeção dos suportes usa o mesmo alvo.
  const mix = await mixP, e = evaluate(mix.r, 'cd', { ...DEFAULT_OPTS, loudness: 1 }, 'mix');
  assert.equal(e.pj.T, -9);
});

test('proposta da referência: a própria mistura como referência devolve a sua posição', async () => {
  const mix = await mixP, p = proposeDirection(mix.r, 'pop-rock');
  assert.equal(p.source, 'reference');
  assert.ok(Math.abs(p.direction.brightness - Math.max(-1, Math.min(1, (spectralTilt(mix.r) + 4.5) / 1.5))) <= .05);
  assert.equal(p.direction.loudness, 1);          // o exemplo está a −6 LUFS: muito alto
  assert.deepEqual(proposeDirection(null, 'pop-rock'), { direction: { ...NEUTRAL }, source: 'neutral' });
});

test('implicações: mistura já densa e loudness alto dão avisos', async () => {
  const { implications } = await setup({ ...NEUTRAL, density: -1, loudness: 1 }, 'acustico');
  assert.ok(implications.some(x => /mais densa/.test(x.t)));
  assert.ok(implications.every(x => ['ok', 'info', 'warn', 'bad'].includes(x.l)));
});

test('brief.json: schema, campos do plugin, JSON e leitura de volta', async () => {
  const dir = { brightness: .3, density: -.2, width: .1, colour: .5, loudness: -.4 };
  const { brief } = await setup(dir);
  assert.equal(brief.schema, BRIEF_SCHEMA);
  assert.deepEqual(brief.direction, dir);
  for (const k of ['tilt_db_per_oct', 'tone', 'plr_db', 'lra_lu', 'side_db', 'low_mono_hz']) assert.ok(k in brief.targets, k);
  assert.deepEqual(Object.keys(brief.destinations), ['streaming', 'cd', 'vinyl', 'cassette']);
  assert.equal(brief.destinations.vinyl.limiter, false);
  assert.ok(brief.destinations.vinyl.low_mono_hz >= 150);
  assert.ok(brief.mix_fixes.length > 0);
  for (const f of brief.mix_fixes) assert.ok(f.issue && typeof f.fix == 'string');
  const back = parseBrief(JSON.stringify(brief));
  assert.deepEqual(back.direction, dir);
  assert.equal(back.family, 'pop-rock');
});

test('brief.json: rejeita ficheiros que não são briefs', () => {
  assert.throws(() => parseBrief('{'), /JSON válido/);
  assert.throws(() => parseBrief('{"schema":"mixbrief-report/1"}'), /Não é um brief/);
  assert.throws(() => parseBrief('{"schema":"mastering-brief/2","direction":{"brightness":0}}'), /não suportada/);
  assert.throws(() => parseBrief('{"schema":"mastering-brief/1"}'), /direção/);
  assert.equal(briefFilename('A/B: mix.wav'), 'A_B_ mix.brief.json');
});
