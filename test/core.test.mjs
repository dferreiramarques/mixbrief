// Testes do núcleo: loudness e true peak contra o ffmpeg (ebur128) e o pipeline completo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav, parseWav, demo } from '../src/core/audio.js';
import { loudness, truePeak } from '../src/core/loudness.js';
import { db } from '../src/core/dsp.js';
import { analyzeMix } from '../src/core/analyze.js';
import { comparison, PROFILES, FACTORS, bandSlope } from '../src/core/tonal.js';
import { evaluate, MEDIA } from '../src/core/media.js';
import { stageGuidance } from '../src/core/advice.js';
import { sectionContrasts, DYNAMIC_DEFAULTS } from '../src/core/timeline.js';
import { fineSummary } from '../src/core/fine.js';
import { buildReport, reportText } from '../src/core/report.js';

const dir = mkdtempSync(join(tmpdir(), 'mixcheck-'));

function ffmpegStats(path) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  return r.stderr;
}
function parseSummary(txt) {
  const s = txt.slice(txt.lastIndexOf('Summary:'));
  const num = re => parseFloat(s.match(re)[1]);
  return { I: num(/I:\s+(-?[\d.]+) LUFS/), lra: num(/LRA:\s+(-?[\d.]+) LU/), tp: num(/Peak:\s+(-?[\d.]+) dBFS/) };
}
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// Sinal de teste: ruído rosa filtrado com envelope (secções alta/baixa) e um seno intersample.
function signal(sr = 48000, secs = 30) {
  const n = sr * secs, L = new Float32Array(n), R = new Float32Array(n);
  let s = 42, b0 = 0, b1 = 0, b2 = 0;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647 * 2 - 1;
  for (let i = 0; i < n; i++) {
    const w = rnd();
    b0 = .99765 * b0 + w * .099046; b1 = .963 * b1 + w * .2965164; b2 = .57 * b2 + w * 1.0526913;
    const pink = (b0 + b1 + b2 + w * .1848) * .05, t = i / sr, env = t % 10 < 5 ? 1 : .3;
    const sine = .3 * Math.sin(2 * Math.PI * (sr / 4) * t + Math.PI / 4);
    L[i] = pink * env + (t > 20 && t < 21 ? sine : 0);
    R[i] = pink * env * .8 + (t > 20 && t < 21 ? sine : 0);
  }
  return { sr, ch: [L, R], name: 'teste.wav' };
}

test('WAV 24-bit: escrever e ler preserva o sinal', () => {
  const a = signal(44100, 2), u = encodeWav(a, 24, false), b = parseWav(u.buffer);
  assert.equal(b.sr, 44100);
  let err = 0;
  for (let i = 0; i < a.ch[0].length; i++) err = Math.max(err, Math.abs(a.ch[0][i] - b.ch[0][i]));
  assert.ok(err < 2e-7, `erro máximo ${err}`);
});

test('loudness, LRA e true peak batem com o ffmpeg ebur128', { skip: !hasFfmpeg && 'ffmpeg não encontrado' }, () => {
  for (const sr of [44100, 48000]) {
    const a = signal(sr), path = join(dir, `sig${sr}.wav`);
    writeFileSync(path, encodeWav(a, 24, false));
    const ff = parseSummary(ffmpegStats(path)), b = parseWav(new Uint8Array(encodeWav(a, 24, false)).buffer);
    const L = loudness(b.ch, sr), tp = db(truePeak(b.ch).tp);
    assert.ok(Math.abs(L.I - ff.I) <= .1, `${sr} Hz: I ${L.I.toFixed(2)} vs ffmpeg ${ff.I}`);
    assert.ok(Math.abs(L.lra - ff.lra) <= .3, `${sr} Hz: LRA ${L.lra.toFixed(2)} vs ffmpeg ${ff.lra}`);
    assert.ok(Math.abs(tp - ff.tp) <= .3, `${sr} Hz: TP ${tp.toFixed(2)} vs ffmpeg ${ff.tp}`);
  }
});

test('pipeline completo: mistura → relatório, nos quatro suportes e nas duas fases', async () => {
  const a = demo(), mix = await analyzeMix(a);
  const model = { tolerance: 3, slope: bandSlope(-4.5), offsets: PROFILES.kraut.offsets, factors: FACTORS };
  const rows = comparison(mix.bands, null, model);
  assert.equal(rows.length, 9);
  assert.ok(Number.isFinite(mix.r.I) && mix.r.I < 0);
  for (const stage of ['mix', 'master']) {
    const media = Object.fromEntries(MEDIA.map(m => [m, evaluate(mix.r, m, {}, stage)]));
    for (const m of MEDIA) {
      assert.ok(media[m].sug.length > 0);
      if (stage == 'mix') assert.ok(media[m].pj && Number.isFinite(media[m].pj.shift), `${m}: projeção`);
    }
    const rep = buildReport({
      version: 'test', stage, settings: {}, mix, ref: null, stems: [], rows,
      guidance: stageGuidance(mix.bands, mix.r, rows, DYNAMIC_DEFAULTS, stage == 'master'),
      contrasts: sectionContrasts(mix.sections), fineSummary: fineSummary(mix.bands, mix.fine, rows, stage), media, zlPlan: null, stemFindings: [],
    });
    assert.equal(rep.schema, 'mixcheck-report/1');
    JSON.parse(JSON.stringify(rep));
    assert.match(reportText(rep), /Mixcheck/);
  }
});

test('projeção de mistura para streaming: master no alvo e com teto', async () => {
  const a = signal(48000), mix = await analyzeMix(a);
  const v = evaluate(mix.r, 'mp3', { plat: -14 }, 'mix');
  assert.ok(Math.abs(v.r.I - -14) < 1e-9);
  assert.ok(v.r.tp <= -1 + 1e-9);
  const vinyl = evaluate(mix.r, 'vinil', {}, 'mix');
  assert.ok(vinyl.r.peak <= -4 + 1e-9, 'vinil: picos a −4 dBFS sem limiter');
});

test('true peak com agudos extremos (exemplo saturado) fica perto do ffmpeg', { skip: !hasFfmpeg && 'ffmpeg não encontrado' }, () => {
  const a = demo(), path = join(dir, 'demo.wav');
  writeFileSync(path, encodeWav(a, 24, false));
  const ff = parseSummary(ffmpegStats(path)), b = parseWav(new Uint8Array(encodeWav(a, 24, false)).buffer), tp = db(truePeak(b.ch).tp);
  assert.ok(Math.abs(tp - ff.tp) <= .3, `TP ${tp.toFixed(2)} vs ffmpeg ${ff.tp}`);
});
