// Gráficos SVG: cores só por variáveis CSS, para o tema claro/escuro trocar apenas cores.
import { tr } from '../core/i18n.js';
import { f1, fF, mmss } from '../core/format.js';
import { BANDS, bandLabel } from '../core/tonal.js';

const path = a => 'M' + a.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
const size = s => ({ W: s.clientWidth, H: s.clientHeight });

// Espectro (do pre-master): curva média e lateral, curva de referência ±tol, marcadores e zonas.
export function drawSpectrum(s, r, T, zones = []) {
  const { W, H } = size(s);
  if (!W || !H) return;
  const ml = W < 520 ? 34 : 44, mr = 12, mt = 26, mb = 28, pw = W - ml - mr, ph = H - mt - mb, fmax = Math.min(20000, r.sr / 2);
  const X = f => ml + pw * Math.log(f / 20) / Math.log(fmax / 20);
  const top = Math.max(...T.P.map(p => Math.max(p.d, p.r + T.tol))), Y = d => mt + ph * Math.min(1, Math.max(0, (top - d) / 66));
  const M = T.P.map(p => [X(p.f), Y(p.d)]), Sd = r.curve.map(p => [X(p[0]), Y(10 * Math.log10(p[2] + 1e-20))]);
  const z = ([a, b, c, lab]) => {
    const x1 = X(Math.max(20, a)), x2 = X(Math.min(fmax, b));
    if (x2 <= x1 + 1) return '';
    return `<rect x="${x1}" y="${mt}" width="${x2 - x1}" height="${ph}" fill="${c}" opacity=".12"/>` + (x2 - x1 > 50 && lab ? `<text x="${(x1 + x2) / 2}" y="${mt - 8}" text-anchor="middle">${lab}</text>` : '');
  };
  let g = zones.map(z).join('');
  const TK = W < 520 ? [100, 1000, 10000] : [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  g += TK.filter(f => f <= fmax).map(f => `<line x1="${X(f)}" x2="${X(f)}" y1="${mt}" y2="${mt + ph}" stroke="var(--line)"/><text x="${X(f)}" y="${H - 8}" text-anchor="middle">${f >= 1000 ? f / 1000 + 'k' : f}</text>`).join('');
  const up = T.P.map(p => [X(p.f), Y(p.r + T.tol)]), dn = T.P.map(p => [X(p.f), Y(p.r - T.tol)]).reverse();
  g += `<path d="${path(up)}L${dn.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L')}Z" fill="var(--ink)" opacity=".07"/>`;
  g += `<path d="${path(T.P.map(p => [X(p.f), Y(p.r)]))}" fill="none" stroke="var(--mut)" stroke-width="1.5" stroke-dasharray="6 4"/>`;
  if (r.st) g += `<path d="${path(Sd)}" fill="none" stroke="var(--blue)" stroke-width="1.2" stroke-dasharray="3 4" opacity=".5"/>`;
  g += `<path d="${path(M)}" fill="none" stroke="var(--blue)" stroke-width="2.5"/>`;
  for (const m of T.M) {
    const p = T.P.find(q => q.f === m.f), x = X(m.f), y = Y(p.d), yr = Y(p.r), ex = m.dev > 0;
    const lab = `${ex ? '+' : '−'}${f1(Math.abs(m.dev), 0)} dB · ${fF(m.f)}`, ly = Math.max(mt + 14, Math.min(mt + ph - 6, ex ? y - 12 : y + 22));
    const anc = x > ml + pw - 70 ? 'end' : x < ml + 70 ? 'start' : 'middle', col = ex ? 'var(--red)' : 'var(--amb)';
    g += `<line x1="${x}" x2="${x}" y1="${y}" y2="${yr}" stroke="${col}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="6" fill="${ex ? col : 'var(--bg)'}" stroke="${col}" stroke-width="2.5"/><text x="${x}" y="${ly}" text-anchor="${anc}" style="fill:var(--ink);font-weight:600">${lab}</text>`;
  }
  s.innerHTML = g;
}

// Desvio por banda (do MAPP, agora em SVG): caixa de tolerância, alvo em 0, ponto colorido por estado.
export function drawRanges(s, rows) {
  const { W, H } = size(s);
  if (!W || !H) return;
  const ml = 40, mr = 8, mt = 14, mb = 28, pw = W - ml - mr, ph = H - mt - mb;
  const vals = rows.filter(z => z.valid).flatMap(z => [z.delta, -z.limit, z.limit]);
  const lo = Math.floor(Math.min(-6, ...vals) / 3) * 3 - 1, hi = Math.ceil(Math.max(6, ...vals) / 3) * 3 + 1;
  const Y = v => mt + (hi - v) / (hi - lo) * ph, X = i => ml + (i + .5) * pw / 9, bw = pw / 9 * .7;
  let g = '';
  for (let v = Math.ceil(lo / 3) * 3; v <= hi; v += 3) g += `<line x1="${ml}" x2="${ml + pw}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${ml - 6}" y="${Y(v) + 4}" text-anchor="end">${v > 0 ? '+' + v : v}</text>`;
  g += `<line x1="${ml}" x2="${ml + pw}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--mut)" stroke-dasharray="6 4"/>`;
  for (const z of rows) {
    const x = X(z.i), b = BANDS[z.i];
    g += `<text x="${x}" y="${H - 8}" text-anchor="middle">${b[0] >= 1000 ? b[0] / 1000 + 'k' : b[0]}</text>`;
    if (!z.valid) { g += `<text x="${x}" y="${Y(0) - 8}" text-anchor="middle">${tr`N/D`}</text>`; continue; }
    const col = z.state === 'high' ? 'var(--amb)' : z.state === 'low' ? 'var(--blue)' : 'var(--green)';
    g += `<rect x="${x - bw / 2}" y="${Y(z.limit)}" width="${bw}" height="${Y(-z.limit) - Y(z.limit)}" fill="var(--green)" opacity=".14" stroke="var(--green)" stroke-opacity=".5"/>`;
    g += `<line x1="${x}" x2="${x}" y1="${Y(0)}" y2="${Y(z.delta)}" stroke="${col}" stroke-width="2"/><circle cx="${x}" cy="${Y(z.delta)}" r="6" fill="${col}"><title>${bandLabel(z.i)} (${b[0]}–${b[1]} Hz): ${tr`${f1(z.delta)} dB, limite ±${f1(z.limit)} dB`}</title></circle>`;
  }
  s.innerHTML = g;
}

// Timeline (do pre-master): valor por coluna, a vermelho acima do limiar.
export function drawTimeline(s, dur, t) {
  const { W, H } = size(s);
  if (!W || !H) return;
  const ml = 8, mr = 8, mt = 10, mb = 24, pw = W - ml - mr, ph = H - mt - mb, cols = Math.max(40, Math.floor(pw / 3)), n = t.v.length;
  const Y = d => mt + ph * (1 - Math.min(1, Math.max(0, (d - t.lo) / (t.hi - t.lo)))), bw = pw / cols;
  let g = '';
  for (let c = 0; c < cols && n; c++) {
    let m = -999;
    for (let j = Math.floor(c * n / cols); j < Math.max(Math.floor(c * n / cols) + 1, Math.floor((c + 1) * n / cols)); j++) if (t.v[j] > m) m = t.v[j];
    if (m <= t.lo) continue;
    const x = ml + c * bw, y0 = Y(t.lo), y = Y(m), yt = Y(t.thr);
    g += `<rect x="${x}" y="${Math.max(y, yt)}" width="${Math.max(1, bw - 1)}" height="${y0 - Math.max(y, yt)}" fill="var(--blue)" opacity=".55"/>`;
    if (m > t.thr) g += `<rect x="${x}" y="${y}" width="${Math.max(1, bw - 1)}" height="${yt - y}" fill="var(--red)"/>`;
  }
  g += `<line x1="${ml}" x2="${ml + pw}" y1="${Y(t.thr)}" y2="${Y(t.thr)}" stroke="var(--ink)" stroke-dasharray="3 3"/><text x="${ml + pw}" y="${Y(t.thr) - 6}" text-anchor="end">${t.lab}</text>`;
  const k = W < 520 ? 3 : 6;
  for (let i = 0; i <= k; i++) g += `<text x="${ml + pw * i / k}" y="${H - 6}" text-anchor="${i == 0 ? 'start' : i == k ? 'end' : 'middle'}">${mmss(dur * i / k)}</text>`;
  s.innerHTML = g;
}
