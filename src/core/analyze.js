// Orquestração: corre todas as análises sobre um ficheiro (e referência/stems opcionais).
import { tr } from './i18n.js';
import { measure } from './measure.js';
import { bandAnalysis } from './tonal.js';
import { measureDynamics, analyzeSections } from './timeline.js';
import { analyzeFine } from './fine.js';
import { suggestCategory } from './advice.js';

const noop = async () => {};

export async function analyzeMix(a, progress = noop) {
  const r = await measure(a, progress);
  await progress(tr`A calcular o balanço tonal…`);
  const bands = bandAnalysis(a);
  bands.name = a.name;
  bands.dynamics = measureDynamics(a);
  const sections = await analyzeSections(a, progress);
  const fine = await analyzeFine(a, progress);
  return { name: a.name, r, bands, sections, fine };
}

export async function analyzeReference(a, progress = noop) {
  await progress(tr`A analisar a referência…`);
  const r = await measure(a);
  const bands = bandAnalysis(a);
  bands.name = a.name;
  return { name: a.name, r, bands };
}

export function analyzeStem(a) {
  const s = bandAnalysis(a);
  s.name = a.name;
  s.category = suggestCategory(a.name);
  return s;
}
