// Formatação de números: vírgula decimal em português e francês, ponto em inglês; sinal de menos tipográfico.
import { decimalSep } from './i18n.js';
export const f1 = (x, d = 1) => Number.isFinite(x) ? x.toFixed(d).replace('.', decimalSep()).replace(/^-(?=.*[1-9])/, '−').replace(/^-/, '') : '—';
export const sg = (x, d = 1) => Number.isFinite(x) ? (x > 0 ? '+' : x < 0 ? '−' : '') + f1(Math.abs(x), d) : '—';
export const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
export function timeLabel(s) {
  const m = Math.floor(s / 60), r = s - m * 60;
  return String(m).padStart(2, '0') + ':' + r.toFixed(Number.isInteger(r) ? 0 : 1).padStart(2, '0');
}
export const fF = f => f < 1000 ? Math.round(f / (f < 100 ? 5 : 10)) * (f < 100 ? 5 : 10) + ' Hz' : f1(f / 1000, 1) + ' kHz';
export const hz = f => f >= 1000 ? f / 1000 + 'k' : String(f);
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
