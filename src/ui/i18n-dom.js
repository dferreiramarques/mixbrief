// Tradução do HTML estático. Na primeira chamada guarda o texto original (português) de cada nó de texto
// e dos atributos legíveis; nas seguintes repõe-no traduzido. Saltam-se elementos com translate="no".
// Parágrafos com marcação interna (data-i18n="html") traduzem-se inteiros, pelo innerHTML.
// A mesma regra de chaves está em scripts/i18n-keys.mjs (extração e teste de cobertura).
import { T, isKey } from '../core/i18n.js';

const ATTRS = ['aria-label', 'title', 'placeholder'];
const norm = s => s.replace(/\s+/g, ' ').trim();
let recs = null;

function collect(node, out) {
  if (node.nodeType === 3) {
    const k = norm(node.nodeValue);
    if (isKey(k)) out.push({ n: node, k, kind: 'text', pre: node.nodeValue.match(/^\s*/)[0], post: node.nodeValue.match(/\s*$/)[0] });
    return;
  }
  if (node.nodeType !== 1 || node.getAttribute('translate') === 'no' || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
  for (const a of ATTRS) if (node.hasAttribute(a)) { const k = norm(node.getAttribute(a)); if (isKey(k)) out.push({ n: node, k, kind: a }); }
  if (node.dataset?.i18n === 'html') { out.push({ n: node, k: norm(node.innerHTML), kind: 'html' }); return; }
  for (const c of node.childNodes) collect(c, out);
}

export function translateStatic(root = document.body) {
  if (!recs) { recs = []; collect(root, recs); }
  for (const r of recs) {
    const v = T(r.k);
    if (r.kind === 'text') r.n.nodeValue = r.pre + v + r.post;
    else if (r.kind === 'html') r.n.innerHTML = v;
    else r.n.setAttribute(r.kind, v);
  }
}
