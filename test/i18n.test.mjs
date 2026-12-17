import test from 'node:test';
import assert from 'node:assert/strict';
import { allKeys } from '../scripts/i18n-keys.mjs';
import en from '../src/i18n/en.js';
import fr from '../src/i18n/fr.js';
import { tr, T, setLocale, getLocale, pickLocale } from '../src/core/i18n.js';
import { f1, sg } from '../src/core/format.js';
import { evaluate } from '../src/core/media.js';
import { measure } from '../src/core/measure.js';
import { demo } from '../src/core/audio.js';

const ph = s => (s.match(/\{\d+\}/g) || []).sort().join();

test('traduções: todas as chaves existem em en e fr, sem chaves a mais e com os mesmos {n}', async () => {
  const keys = await allKeys();
  assert.ok(keys.length > 500);
  for (const [name, d] of [['en', en], ['fr', fr]]) {
    assert.deepEqual(keys.filter(k => !(k in d)), [], `${name}: em falta`);
    assert.deepEqual(Object.keys(d).filter(k => !keys.includes(k)), [], `${name}: a mais`);
    for (const k of keys) assert.equal(ph(d[k]), ph(k), `${name}: marcadores diferentes em ${JSON.stringify(k)}`);
    for (const k of keys) assert.ok(d[k].trim(), `${name}: vazia ${JSON.stringify(k)}`);
  }
});

test('tr: troca e reordena valores; números seguem a língua', () => {
  try {
    setLocale('en');
    assert.equal(tr`${'−3,0'} dBTP.`, '−3,0 dBTP.');
    assert.equal(f1(-1.25, 2), '−1.25'); assert.equal(sg(2), '+2.0');
    assert.equal(T('Dentro'), 'Within');
    setLocale('fr');
    assert.equal(f1(-1.25, 2), '−1,25');
    assert.equal(tr`Excesso de ${'5'} dB por volta de ${'2 kHz'}`, 'Excès de 5 dB autour de 2 kHz');
    setLocale('xx');
    assert.equal(getLocale(), 'pt');
    assert.equal(pickLocale(['de-DE', 'fr-CA']), 'fr');
    assert.equal(pickLocale(['de-DE']), 'en');
    assert.equal(pickLocale(['pt-BR']), 'pt');
  } finally { setLocale('pt'); }
});

test('diagnósticos completos em inglês e francês, sem português nem chaves por traduzir', async () => {
  const r = await measure(demo());
  try {
    for (const l of ['en', 'fr']) {
      setLocale(l);
      for (const m of ['cassete', 'cd', 'mp3', 'vinil']) for (const stage of ['mix', 'master']) {
        const v = evaluate(r, m, {}, stage), text = JSON.stringify([v.name, v.figs, v.sug, v.chain, v.tl.title, v.tl.cap, v.exp.label]);
        assert.doesNotMatch(text, /\b(mistura|limitação|agudos|graves em|picos)\b/i, `${l} ${m} ${stage}`);
        assert.doesNotMatch(text, /\{\d+\}/);
      }
    }
  } finally { setLocale('pt'); }
});
