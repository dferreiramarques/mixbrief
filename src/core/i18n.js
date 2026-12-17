// Tradução: o português é a língua de origem e serve de chave.
// tr`Texto com ${a} e ${b}` procura "Texto com {0} e {1}" no dicionário da língua ativa; T('Texto') para chaves simples.
// As traduções podem reordenar os {n}. Sem tradução, fica o português (e a chave entra em missing, para os testes).
import en from '../i18n/en.js';
import fr from '../i18n/fr.js';

export const LOCALES = { pt: 'Português', en: 'English', fr: 'Français' };
const DICTS = { en, fr };
let LOC = 'pt';
export const missing = new Set();

export function setLocale(l) { LOC = l in LOCALES ? l : 'pt'; }
export const getLocale = () => LOC;
export function pickLocale(langs = []) {
  for (const l of langs) { const k = String(l).slice(0, 2).toLowerCase(); if (k in LOCALES) return k; }
  return 'en';
}

const look = key => {
  if (LOC === 'pt') return key;
  const v = DICTS[LOC][key];
  if (v === undefined) { missing.add(key); return key; }
  return v;
};
export const keyOf = (strings, n) => { let k = strings[0]; for (let i = 0; i < n; i++) k += '{' + i + '}' + strings[i + 1]; return k; };
export function tr(strings, ...vals) {
  const tpl = look(keyOf(strings, vals.length));
  return vals.length ? tpl.replace(/\{(\d+)\}/g, (_, i) => vals[+i]) : tpl;
}
export const T = s => look(s);
export const decimalSep = () => (LOC === 'en' ? '.' : ',');

// Texto do HTML que conta como chave: tem pelo menos duas letras e não é um termo igual em todas as línguas.
const SAME = new Set(['Mixcheck', 'Hz', 'dB', 'dBFS', 'dBTP', 'LUFS', 'LU', 'RMS', 'CD', 'LRA', 'PLR', 'Loudness', 'Stems', 'High-pass', 'Low-pass']);
export const isKey = k => (k.match(/\p{L}/gu) || []).length >= 2 && !SAME.has(k);
