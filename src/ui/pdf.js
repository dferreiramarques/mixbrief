// PDF vetorial autónomo (do MAPP): Helvetica/WinAnsi, sem bibliotecas nem fontes externas.
import { tr, T, getLocale } from '../core/i18n.js';
import { f1, sg, timeLabel } from '../core/format.js';

function latin(s) {
  const map = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
  return Array.from(String(s).replace(/−/g, '-').replace(/→/g, ' -> ').replace(/≈/g, '~').replace(/⅓/g, '1/3')).map(c => c.charCodeAt(0) < 256 ? c.charCodeAt(0) : map[c] ?? 63);
}
const hex = s => latin(s).map(v => v.toString(16).padStart(2, '0')).join('');

class LocalPDF {
  constructor(title) { this.title = title; this.pages = []; this.y = 0; this.ctx = document.createElement('canvas').getContext('2d'); this.page(); }
  page() { this.pages.push(''); this.y = 46; this.text(this.title, 36, 26, 11, true); this.rect(36, 33, 770, 1, [.65, .65, .7]); }
  add(s) { this.pages[this.pages.length - 1] += s + '\n'; }
  text(s, x, y, size = 10, bold = false, color = [.1, .11, .13]) { this.add(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color.join(' ')} rg 1 0 0 1 ${x.toFixed(2)} ${(595.28 - y).toFixed(2)} Tm <${hex(s)}> Tj ET`); }
  rect(x, y, w, h, color) { this.add(`${color.join(' ')} rg ${x} ${(595.28 - y - h).toFixed(2)} ${w} ${h} re f`); }
  width(s, size, bold) { this.ctx.font = `${bold ? 'bold ' : ''}${size}px Arial`; return this.ctx.measureText(s).width; }
  wrap(s, width, size = 10, bold = false) {
    const out = [];
    for (const para of String(s).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        if (!word) continue;
        if (this.width((line ? line + ' ' : '') + word, size, bold) <= width) { line += (line ? ' ' : '') + word; continue; }
        if (line) out.push(line);
        line = word;
      }
      out.push(line);
    }
    return out;
  }
  ensure(h) { if (this.y + h > 550) this.page(); }
  paragraph(s, size = 9, bold = false, color) { for (const line of this.wrap(s, 770, size, bold)) { this.ensure(size * 1.4); this.text(line, 36, this.y + size, size, bold, color); this.y += size * 1.4; } this.y += 5; }
  heading(s) { this.ensure(80); this.y += 8; this.paragraph(s, 13, true, [.14, .25, .82]); }
  finding(x) {
    const col = x.level == 'bad' ? [.84, .2, .16] : x.level == 'warn' ? [.69, .42, 0] : x.level == 'info' ? [.14, .25, .82] : [.45, .45, .5];
    this.ensure(30);
    this.rect(36, this.y + 2, 4, 9, col);
    const save = this.y;
    this.y = save;
    for (const line of this.wrap(x.title, 760, 9.5, true)) { this.ensure(14); this.text(line, 46, this.y + 9.5, 9.5, true); this.y += 13; }
    for (const line of this.wrap(x.detail + (x.action ? ' -> ' + x.action : ''), 760, 9)) { this.ensure(13); this.text(line, 46, this.y + 9, 9); this.y += 12.6; }
    this.y += 6;
  }
  table(headers, rows, widths) {
    const size = 7.8, lineH = 10.5;
    const row = (cells, header) => {
      const wraps = cells.map((v, i) => this.wrap(String(v), widths[i] - 10, size, header)), h = Math.max(...wraps.map(x => x.length)) * lineH + 10;
      if (this.y + h > 550) { this.page(); if (!header) row(headers, true); }
      let x = 36;
      cells.forEach((_, i) => { this.rect(x, this.y, widths[i] - 1, h - 1, header ? [.11, .11, .12] : [.95, .95, .97]); wraps[i].forEach((line, k) => this.text(line, x + 5, this.y + 10 + k * lineH, size, header, header ? [1, 1, 1] : undefined)); x += widths[i]; });
      this.y += h;
    };
    row(headers, true);
    rows.forEach(r => row(r, false));
    this.y += 8;
  }
  bytes(footer, pageWord = 'Página') {
    const objects = [null, '<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'], kids = [];
    this.pages.forEach((stream, i) => {
      stream += `BT /F1 8 Tf 0.4 0.4 0.4 rg 1 0 0 1 36 20 Tm <${hex(`${footer} - ${pageWord} ${i + 1} / ${this.pages.length}`)}> Tj ET\n`;
      const content = objects.length;
      objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
      const page = objects.length;
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${content} 0 R >>`);
      kids.push(`${page} 0 R`);
    });
    objects[2] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
    let file = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets = [0];
    for (let i = 1; i < objects.length; i++) { offsets.push(file.length); file += `${i} 0 obj\n${objects[i]}\nendobj\n`; }
    const start = file.length;
    file += `xref\n0 ${objects.length}\n0000000000 65535 f \n` + offsets.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
    return Uint8Array.from(file, c => c.charCodeAt(0));
  }
}

export function reportPDF(rep) {
  const p = new LocalPDF(`Mixcheck ${rep.app.version} - ${tr`Relatório`}`), m = rep.measurements;
  p.heading(`${rep.file.name} · ${rep.file.stage == 'mix' ? tr`mistura sem master` : tr`master`}`);
  p.paragraph(`${new Date(rep.date).toLocaleString({ pt: 'pt-PT', en: 'en-GB', fr: 'fr-FR' }[getLocale()])} · ${rep.reference ? tr`Referência: ${rep.reference.name} (${f1(rep.reference.lufs)} LUFS)` : tr`Sem referência (modelo tonal)`}`);
  p.paragraph(tr`Loudness ${f1(m.lufsIntegrated)} LUFS · True peak ${sg(m.truePeak)} dBTP · Sample peak ${sg(m.samplePeak)} dBFS · PLR ${f1(m.plr)} dB · LRA ${f1(m.lra)} LU · Correlação ${f1(m.correlation, 2)} (graves ${f1(m.correlationBelow150, 2)})`);
  p.heading(tr`Na mistura`);
  rep.mix.forEach(x => p.finding(x));
  p.heading(tr`Balanço tonal por banda`);
  p.table([tr`Banda Hz`, tr`Nome`, tr`Ficheiro dB`, tr`Alvo dB`, tr`Desvio dB`, tr`Estado`], rep.tonal.map(t => [t.band, t.label, f1(t.mix), f1(t.target), t.delta == null ? tr`N/D` : f1(t.delta), T({ high: 'Possível excesso', low: 'Possível falta', ok: 'Dentro', na: 'N/D' }[t.state])]), [110, 130, 120, 120, 120, 170]);
  const flagged = rep.timeline.filter(t => t.contrast?.flagged?.length);
  if (flagged.length) { p.heading(tr`Transições com grande contraste`); p.table([tr`Bloco`, tr`Nível dB`, tr`Tom dB`, tr`Crest dB`, tr`Motivo`], flagged.map(t => [`${timeLabel(t.start)}-${timeLabel(t.end)}`, f1(t.contrast.level), f1(t.contrast.tone), f1(t.contrast.crest), t.contrast.flagged.join(', ')]), [140, 120, 120, 120, 270]); }
  if (rep.persistentExcess.length) { p.heading(tr`Excessos persistentes (análise fina)`); p.table([tr`Início`, tr`Fim`, tr`Banda Hz`], rep.persistentExcess.map(e => [timeLabel(e.start), timeLabel(e.end), e.band]), [200, 200, 370]); }
  if (rep.stemFindings.length) { p.heading(tr`Stems`); rep.stemFindings.forEach(x => p.finding(x)); }
  for (const v of Object.values(rep.media)) {
    p.heading(tr`Suporte: ${v.name}` + (v.projected ? ' ' + tr`(master projetado a ${f1(v.projection.targetLUFS)} LUFS)` : ''));
    v.findings.filter(x => x.level != 'ok').forEach(x => p.finding(x));
    p.paragraph(tr`Cadeia:` + ' ' + v.chain.join(' · '));
  }
  p.heading(tr`Método e limites`);
  p.paragraph(rep.notes);
  return p.bytes(tr`Mixcheck - análise heurística; confirma de ouvido`, tr`Página`);
}
