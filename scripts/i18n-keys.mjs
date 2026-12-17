// Chaves de tradução: tudo o que passa por tr`…` e T('…') no código, os textos dinâmicos (bandas, categorias,
// eixos) e o texto do HTML estático, com a mesma regra de src/ui/i18n-dom.js.
// node scripts/i18n-keys.mjs            → lista as chaves em falta em en e fr
// node scripts/i18n-keys.mjs --json     → todas as chaves, em JSON
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const imp = p => import(pathToFileURL(join(src, p)).href);

// Salta um template literal a partir de i (logo a seguir à crase); devolve { strings, n, end }.
function readTemplate(s, i) {
  const strings = [''];
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') { strings[strings.length - 1] += s[i] + s[i + 1]; i += 2; continue; }
    if (c === '`') return { strings, end: i + 1 };
    if (c === '$' && s[i + 1] === '{') { i = skipExpr(s, i + 2); strings.push(''); continue; }
    strings[strings.length - 1] += c; i++;
  }
  throw new Error('template sem fim');
}
function skipExpr(s, i) {
  let depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"') { i++; while (s[i] !== c) i += s[i] === '\\' ? 2 : 1; i++; continue; }
    if (c === '`') { i = readTemplate(s, i + 1).end; continue; }
    if (c === '{') depth++;
    if (c === '}') { if (!depth) return i + 1; depth--; }
    i++;
  }
  throw new Error('expressão sem fim');
}
const unescape = t => t.replace(/\\(.)/g, '$1');

function jsKeys(text) {
  const out = [];
  for (let i = 0; (i = text.indexOf('tr`', i)) >= 0; i += 3) {
    if (/[\w$]/.test(text[i - 1] || '')) continue;
    const { strings } = readTemplate(text, i + 3);
    let k = strings[0];
    for (let j = 1; j < strings.length; j++) k += '{' + (j - 1) + '}' + strings[j];
    out.push(unescape(k));
  }
  for (const m of text.matchAll(/(?<![\w$])T\('((?:[^'\\]|\\.)*)'\)/g)) out.push(unescape(m[1]));
  return out;
}

function htmlKeys(html, isKey) {
  const out = [], norm = s => s.replace(/\s+/g, ' ').trim();
  const body = html.slice(html.indexOf('<body'));
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g;
  const skip = [];
  let m;
  while ((m = re.exec(body))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[4] !== undefined) { if (!skip.length) { const k = norm(m[4]); if (isKey(k)) out.push(k); } continue; }
    const [, close, tag, attrs] = m, t = tag.toLowerCase();
    if (close) { if (skip.length && skip[skip.length - 1].t === t && --skip[skip.length - 1].d === 0) skip.pop(); else if (skip.length && skip[skip.length - 1].t === t) { /* fecho aninhado */ } continue; }
    const selfClose = /\/$/.test(attrs) || /^(input|br|img|meta|link|hr)$/.test(t);
    if (skip.length) { if (skip[skip.length - 1].t === t && !selfClose) skip[skip.length - 1].d++; continue; }
    if (/translate="no"/.test(attrs) || t === 'script' || t === 'style') { if (!selfClose) skip.push({ t, d: 1 }); continue; }
    for (const a of attrs.matchAll(/(aria-label|title|placeholder)="([^"]*)"/g)) { const k = norm(a[2]); if (isKey(k)) out.push(k); }
    if (/data-i18n="html"/.test(attrs)) {
      const endTag = `</${t}>`, start = m.index + m[0].length, end = body.indexOf(endTag, start);
      out.push(norm(body.slice(start, end)));
      re.lastIndex = end + endTag.length;
    }
  }
  return out;
}

const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name === 'i18n' ? [] : walk(join(d, e.name))) : e.name.endsWith('.js') && e.name !== 'i18n.js' ? [join(d, e.name)] : []);

export async function allKeys() {
  const { isKey } = await imp('core/i18n.js');
  const keys = new Set();
  for (const f of walk(src)) for (const k of jsKeys(readFileSync(f, 'utf8'))) keys.add(k);
  for (const k of htmlKeys(readFileSync(join(src, 'index.html'), 'utf8'), isKey)) keys.add(k);
  const { BANDS } = await imp('core/tonal.js'), { STEM_CATEGORIES } = await imp('core/advice.js'), { AXES } = await imp('core/direction.js');
  for (const b of BANDS) keys.add(b[2]);
  for (const c of STEM_CATEGORIES) keys.add(c);
  for (const a of AXES) { keys.add(a.n); keys.add(a.lo); keys.add(a.hi); }
  for (const k of ['neutro', 'nível', 'timbre', 'dinâmica', 'Possível excesso', 'Possível falta', 'Dentro', 'N/D']) keys.add(k);
  return [...keys].sort((a, b) => a.localeCompare(b, 'pt'));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const keys = await allKeys();
  if (process.argv.includes('--json')) console.log(JSON.stringify(keys, null, 1));
  else {
    for (const l of ['en', 'fr']) {
      const d = (await imp(`i18n/${l}.js`)).default, miss = keys.filter(k => !(k in d)), extra = Object.keys(d).filter(k => !keys.includes(k));
      console.log(`${l}: ${keys.length - miss.length}/${keys.length} traduzidas; em falta ${miss.length}; a mais ${extra.length}`);
      for (const k of miss) console.log('  - ' + JSON.stringify(k));
      for (const k of extra) console.log('  + ' + JSON.stringify(k));
    }
  }
}
