// Regras por suporte (vindas do pre-master): cassete, CD, streaming/MP3, vinil.
// Num master, avalia o ficheiro tal como está. Numa mistura, projeta o master:
// leva a mistura ao alvo do suporte (com limiter onde ele existe) e avalia o resultado.
import { pct } from './dsp.js';
import { bandPower, curveAt } from './measure.js';
import { f1, sg, mmss, fF } from './format.js';
import { tr } from './i18n.js';

export const MEDIA = ['cassete', 'cd', 'mp3', 'vinil'];
export const TAPE = { I: { n: 'Type I', mol: 4, sol: -6, cut: 14000 }, II: { n: 'Type II', mol: 4, sol: -2, cut: 16000 }, IV: { n: 'Type IV', mol: 7, sol: 2, cut: 17000 } };
export const VF = { '12_33': { n: '12" 33⅓', ideal: 18, max: 22 }, '12_45': { n: '12" 45', ideal: 12, max: 15 }, '7_45': { n: '7" 45', ideal: 4.5, max: 5.5 } };
export const FAMILIES = {
  'pop-rock': { get label() { return tr`Pop e rock`; }, slope: -4.5 },
  electronica: { get label() { return tr`Eletrónica e hip-hop`; }, slope: -3.5 },
  acustico: { get label() { return tr`Acústico e jazz`; }, slope: -5.5 },
};
export const DEFAULT_OPTS = { tape: 'II', vu: -10, plat: -14, vfmt: '12_33', vscope: 'album', family: 'pop-rock' };

// Distribuição de energia por zonas, relativa ao total (dB).
export function base(r) {
  const pt = r.pm.map((v, i) => v + r.ps[i]), tot = bandPower(pt, r, 20, 20000) + 1e-20, e = {};
  const rel = (lo, hi) => 10 * Math.log10(bandPower(pt, r, lo, hi) / tot + 1e-12);
  const B = [['< 30 Hz', 5, 30], ['30–120 Hz', 30, 120], ['120–500 Hz', 120, 500], [tr`0,5–2 kHz`, 500, 2000], ['2–6 kHz', 2000, 6000], ['6–12 kHz', 6000, 12000], ['12–16 kHz', 12000, 16000], ['> 16 kHz', 16000, 24000]];
  e.bands = B.map(([n, lo, hi]) => ({ n, lo, hi, v: rel(lo, hi) }));
  e.rel = rel;
  e.sub = rel(5, 30); e.sub20 = rel(5, 20); e.hfBal = rel(6000, 16000);
  e.hfSide = 10 * Math.log10((bandPower(r.ps, r, 8000, 16000) + 1e-20) / (bandPower(r.pm, r, 8000, 16000) + 1e-20));
  return e;
}

// Curva tonal face à referência: a curva de uma faixa comercial carregada ou, sem ela,
// uma inclinação por família. Alinhada entre 100 Hz e 5 kHz; quebra fora de [lo, hi].
export function tone(r, lo, hi, { slope = -4.5, refCurve = null } = {}) {
  const shape = f => (refCurve ? curveAt(refCurve, f) : slope * Math.log2(f / 1000)) - (f < lo ? 12 * Math.log2(lo / f) : 0) - (f > hi ? 12 * Math.log2(f / hi) : 0);
  const P = r.curve.map(([f, m]) => ({ f, d: 10 * Math.log10(m + 1e-20), r: shape(f) }));
  let s = 0, c = 0;
  for (const p of P) if (p.f >= 100 && p.f <= 5000) { s += p.d - p.r; c++; }
  const off = c ? s / c : 0, tol = 4;
  for (const p of P) { p.r += off; p.dev = p.d - p.r; }
  const fmax = Math.min(16000, r.sr / 2 * .9), G = [];
  let cur = null;
  for (const p of P) {
    const sgn = p.f < 30 || p.f > fmax ? 0 : p.dev > tol ? 1 : p.dev < -tol ? -1 : 0;
    if (sgn && cur && cur.s == sgn) cur.pts.push(p);
    else { cur = sgn ? { s: sgn, pts: [p] } : null; if (cur) G.push(cur); }
  }
  const M = G.filter(g => g.pts.length >= 2).map(g => {
    const pk = g.pts.reduce((a, b) => Math.abs(b.dev) > Math.abs(a.dev) ? b : a);
    return { f: pk.f, dev: pk.dev, oct: Math.log2(g.pts[g.pts.length - 1].f / g.pts[0].f) };
  }).sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev)).slice(0, 3);
  return { P, tol, M, ref: refCurve ? 'ref' : 'slope' };
}

// Alvo de cada suporte quando se projeta um master a partir de uma mistura.
// Destinos: o eixo de loudness desloca o alvo onde o suporte o permite; o streaming fica no alvo da plataforma.
export function destinationTargets(m, opts = {}, loud = 0) {
  if (m == 'cassete') return { T: -15 + 2 * loud, ceil: -3, limiter: true, unit: 'dBFS' };
  if (m == 'cd') return { T: -12 + 3 * loud, ceil: -1, limiter: true, unit: 'dBTP' };
  if (m == 'mp3') { const p = opts.plat ?? -14; return { T: p, ceil: p > -14 ? -2 : -1, limiter: true, unit: 'dBTP' }; }
  return { T: -16 + 2 * loud, ceil: -4, limiter: false, unit: 'dBFS' };
}

const target = (m, o) => destinationTargets(m, o, o.loudness ?? 0);
export function project(r, m, o) {
  const p = target(m, o);
  let shift = p.T - r.I, lim = 0;
  if (!p.limiter) shift = Math.min(shift, p.ceil - r.peak);
  else lim = Math.max(0, r.tp + shift - p.ceil);
  const add = arr => Float32Array.from(arr, v => v <= -98 ? v : v + shift);
  const I = r.I + shift, tp = Math.min(r.tp + shift, p.limiter ? p.ceil : Infinity), peak = Math.min(r.peak + shift, tp);
  return {
    ...p, shift, lim,
    r: { ...r, I, tp, peak, plr: tp - I, hf: add(r.hf), fb: add(r.fb), stL: add(r.stL), smax: r.smax + shift },
  };
}

function projSug(pj, name, P) {
  P('info', tr`Projeção do master para ${name}`, tr`A mistura está a ${f1(pj.r.I - pj.shift)} LUFS. Para ${name}, o master ficaria a ${f1(pj.r.I)} LUFS (${sg(pj.shift)} dB de ganho).`, tr`Os valores abaixo descrevem esse master projetado, não a mistura.`);
  if (pj.limiter) {
    const L = pj.lim;
    if (L > 6) P('bad', tr`A mistura vai precisar de muita limitação`, tr`Cerca de ${f1(L)} dB de redução nos picos para chegar a ${f1(pj.T)} LUFS com teto a ${f1(pj.ceil)} ${pj.unit}.`, tr`Controla os picos na mistura (bateria, transientes isolados, ressonâncias) ou aceita um master mais baixo. Tanta limitação achata o impacto.`);
    else if (L > 3) P('warn', tr`Limitação moderada no master`, tr`Cerca de ${f1(L)} dB de redução nos picos para chegar a ${f1(pj.T)} LUFS.`, tr`Aceitável. Se a bateria perder impacto, controla os picos mais isolados na mistura.`);
    else P('ok', tr`Pouca limitação necessária`, L > .05 ? tr`Cerca de ${f1(L)} dB de redução nos picos para chegar a ${f1(pj.T)} LUFS.` : tr`Nenhuma redução nos picos para chegar a ${f1(pj.T)} LUFS.`, '');
  } else if (pj.r.I < pj.T - .5) {
    P('ok', tr`Os picos definem o nível do corte`, tr`Sem limiter e com picos a ${f1(pj.ceil)} dBFS, o master fica a ${f1(pj.r.I)} LUFS.`, tr`É normal no vinil: o engenheiro de corte decide o nível. Não compenses com limiter.`);
  }
}

// Cada suporte: setup (campos próprios e zonas), fig, tl (timeline), sug, chain, def, exp.
// o.proj = true quando os valores são de um master projetado a partir de uma mistura.
const MED = {
  cassete: {
    get n() { return tr`cassete`; },
    get hint() { return { I: tr`Para cassete: −14 a −16 LUFS.`, tp: tr`Ideal: −3 dBFS ou abaixo.`, plr: tr`Mais de 11 dB deixa espaço à fita.` }; },
    setup(r, e, o) {
      const tp = TAPE[o.tape], off = o.vu - 3.01;
      e.tp = tp; e.off = off;
      const hre = [], fre = [];
      for (let j = 0; j < r.hf.length; j++) { if (r.fb[j] < -60) continue; hre.push(r.hf[j] - off - tp.sol); fre.push(r.fb[j] - off - tp.mol); }
      if (!hre.length) { hre.push(-99); fre.push(-99); }
      e.hfPct = 100 * hre.filter(x => x > 0).length / hre.length; e.hfOver = pct(hre, .995);
      e.molPct = 100 * fre.filter(x => x > 0).length / fre.length; e.molOver = pct(fre, .999);
      e.above = e.rel(tp.cut, 24000);
      e.zones = [[20, 30, 'var(--amb)', tr`sub`], [6000, Math.min(tp.cut, 12000), 'var(--red)', tr`satura`], [tp.cut, 24000, 'var(--mut)', tr`fora da fita`]];
    },
    fig: (r, e, o) => [tr`Agudos acima do limite`, `${f1(e.hfPct)}%`, tr`${e.tp.n}, 0 VU = ${o.vu} dBFS (1 kHz).`],
    tl(r, e, o) {
      const v = new Float32Array(r.hf.length);
      for (let j = 0; j < v.length; j++) v[j] = r.fb[j] < -60 ? -99 : r.hf[j] - e.off - e.tp.sol;
      return { v, dt: .01, thr: 0, lo: -30, hi: 12, lab: tr`limite ${e.tp.n}`, title: e.hfPct > .3 ? tr`Os agudos passam o limite da fita em ${f1(e.hfPct)}% do tempo` : tr`Os agudos ficam abaixo do limite da fita`, cap: tr`Agudos acima de 6 kHz (janelas de 10 ms, canal mais alto) face ao limite aproximado da ${e.tp.n}, com 0 VU = ${o.vu} dBFS. A vermelho, o que satura.` };
    },
    sug(r, e, P, o) {
      if (r.plr < 8) P('bad', tr`Master demasiado espremido`, tr`PLR de ${f1(r.plr)} dB.`, tr`Alivia o limiter até o PLR passar dos 11 dB (≈ −14 a −16 LUFS com picos a −3 dBFS). A fita comprime à sua maneira, e um master já esmagado fica mole e embaciado.`);
      else if (r.plr < 11) P('warn', tr`Compressão no limite`, tr`PLR de ${f1(r.plr)} dB.`, tr`Tira 2–3 dB de redução no limiter para deixar a fita fazer a compressão.`);
      else P('ok', tr`Dinâmica com margem`, tr`PLR de ${f1(r.plr)} dB.`, '');
      if (r.tp > -1) P('warn', tr`Picos entre amostras`, tr`True peak a ${sg(r.tp)} dBTP.`, tr`Teto do limiter a −1 dBTP, melhor −3 dBFS. A saída de auscultadores pode distorcer com estes picos.`);
      if (e.hfPct > 2) P('bad', tr`Os agudos vão saturar a fita`, tr`${f1(e.hfPct)}% do tempo acima de 6 kHz passa o limite da ${e.tp.n}, com picos ${f1(e.hfOver)} dB acima.`, tr`De-esser ou EQ dinâmico 6–10 kHz com ~${Math.ceil(e.hfOver)} dB de redução nos picos. Ou grava ${Math.ceil(e.hfOver)} dB mais baixo (mais hiss), ou usa fita com mais margem nos agudos.`);
      else if (e.hfPct > .3) P('warn', tr`Picos de agudos no limite`, tr`${f1(e.hfPct, 2)}% do tempo acima do limite da ${e.tp.n}, até ${f1(e.hfOver)} dB por cima.`, tr`Um de-esser leve (2–4 dB) nos sibilantes e pratos resolve.`);
      else P('ok', tr`Agudos dentro do que a fita aguenta`, tr`Com a ${e.tp.n} e 0 VU a ${o.vu} dBFS.`, '');
      if (e.molPct > 1) P('warn', tr`Nível geral acima do MOL`, tr`${f1(e.molPct)}% do tempo acima do nível máximo da ${e.tp.n} (picos ${f1(e.molOver)} dB).`, tr`Baixa o nível de gravação ~${Math.ceil(e.molOver)} dB.`);
      if (e.sub > -25) P('warn', tr`Subgrave a ocupar headroom`, tr`${f1(e.sub)} dB da energia está abaixo dos 30 Hz.`, tr`High-pass a 25–30 Hz, 24 dB/oitava.`);
      if (r.st && (r.corrLow < .9 || r.sideLow > -15)) P('warn', tr`Graves com estéreo`, tr`Correlação abaixo de 150 Hz: ${f1(r.corrLow, 2)}.`, tr`Graves em mono abaixo de ~120 Hz. Com erro de azimute, graves com fase diferente cancelam-se.`);
      if (r.st && (r.corr < .3 || r.monoLoss < -2)) P('warn', tr`Estéreo muito largo`, tr`Correlação ${f1(r.corr, 2)}. Em mono perde ${f1(-r.monoLoss)} dB.`, tr`Reduz wideners. O que desaparece em mono desaparece num deck desalinhado.`);
      if (r.st && e.hfSide > -6) P('warn', tr`Agudos muito laterais`, tr`Lateral/médio acima de 8 kHz: ${f1(e.hfSide)} dB.`, tr`O azimute afeta sobretudo os agudos laterais: estreita a imagem acima dos 8 kHz.`);
      if (e.above > -30) P('warn', tr`Conteúdo acima do que a fita grava`, tr`${f1(e.above)} dB da energia acima de ${e.tp.cut / 1000} kHz.`, tr`Low-pass suave a ~${e.tp.cut / 1000} kHz.`);
      if (r.lra > 14) P('warn', tr`Partes calmas perto do hiss`, tr`LRA de ${f1(r.lra)} LU.`, tr`Compressão suave (2:1, ataque lento) ou Dolby B ligado.`);
      const m = r.dur / 60, c = [['C46', 23], ['C60', 30], ['C90', 45]], a = c.find(([, x]) => m <= x), b = c.find(([, x]) => m / 2 <= x - .5);
      P('ok', tr`Duração`, tr`${mmss(r.dur)} no total.`, a ? tr`Cabe num só lado de uma ${a[0]}.` : b ? tr`Em dois lados, uma ${b[0]} chega (${mmss(r.dur / 2)} por lado).` : tr`Não cabe numa C90.`);
    },
    chain(r, e) {
      const L = [];
      if (e.sub > -25 || r.dc > .001) L.push([tr`High-pass 25–30 Hz, 24 dB/oitava`, tr`subgrave e DC`]);
      if (r.st && r.corrLow < .9) L.push([tr`Bass mono abaixo de 120 Hz`, tr`EQ M/S`]);
      if (e.hfPct > .3) L.push([tr`De-esser / EQ dinâmico 6–10 kHz, ~${Math.max(2, Math.ceil(e.hfOver))} dB nos picos`, tr`sibilantes e pratos`]);
      if (e.above > -30) L.push([tr`Low-pass ~${e.tp.cut / 1000} kHz`, tr`o que a fita não grava`]);
      L.push([tr`Limiter suave, teto −3 dBFS`, tr`−14 a −16 LUFS, PLR acima de 11 dB`]);
      L.push([tr`Um ficheiro contínuo por lado`, tr`3–4 s entre faixas`]);
      return L;
    },
    def: (r, e) => ({ hpf: true, hpfF: 30, mono: r.st, monoF: 120, lpf: true, lpfF: e.tp.cut, shelf: e.hfPct > .3, shelfG: e.hfPct > .3 ? -Math.min(6, Math.max(1, Math.round(e.hfOver * 2) / 2)) : -2, tgt: -15, ceil: -3 }),
    get exp() { return { label: tr`Exportar WAV 24-bit`, suf: 'cassete', bits: 24 }; },
  },

  cd: {
    get n() { return tr`CD`; },
    get hint() { return { I: tr`CD não normaliza: −9 a −14 LUFS é a faixa habitual.`, tp: tr`Teto −1 dBTP (mínimo −0,3).`, plr: tr`Acima de 9 dB soa aberto.` }; },
    setup(r, e) { e.zones = [[5, 20, 'var(--amb)', tr`subsónico`]]; },
    fig: r => [tr`Formato de saída`, tr`16/44,1`, r.sr === 44100 ? tr`Já está a 44,1 kHz. Falta só o dither para 16-bit.` : tr`Original a ${f1(r.sr / 1000, 1)} kHz: converte para 44,1 kHz e só depois faz dither.`],
    tl(r, e, o) {
      const t = o.tgt ?? -12;
      return { v: r.stL, dt: .1, thr: t, lo: t - 20, hi: t + 8, lab: tr`alvo ${f1(t)} LUFS`, title: tr`Loudness de curto prazo ao longo do disco`, cap: tr`Loudness de curto prazo (janela de 3 s). Em CD não há normalização: as partes calmas e fortes ficam exatamente como as entregas.` };
    },
    sug(r, e, P, o) {
      if (!o.proj) {
        if (r.I > -8) P('bad', tr`Master demasiado alto`, tr`${f1(r.I)} LUFS.`, tr`Mesmo em CD, acima de −8 LUFS ouvem-se distorção e fadiga. Recua para −10 a −12.`);
        else if (r.I > -9.5) P('warn', tr`Master muito alto`, tr`${f1(r.I)} LUFS, no limite do que soa limpo.`, tr`Confirma no A/B que os transientes (tarola, bombo) não estão achatados.`);
        else if (r.I >= -14.5) P('ok', tr`Loudness dentro do habitual em CD`, tr`${f1(r.I)} LUFS.`, r.I < -12.5 ? tr`Fica 2–4 dB abaixo de um CD comercial típico. É uma escolha válida e mais dinâmica; quem ouve sobe o volume.` : '');
        else P('warn', tr`Mais baixo do que outros CDs`, tr`${f1(r.I)} LUFS.`, tr`Em CD não há normalização. Se o queres ao nível de outros discos, sobe 2–4 dB com um limiter suave.`);
      }
      if (r.plr < 7) P('bad', tr`Dinâmica esmagada`, tr`PLR de ${f1(r.plr)} dB.`, tr`Alivia o limiter: PLR acima de 8–9 dB.`);
      else if (r.plr < 9) P('warn', tr`Pouca dinâmica`, tr`PLR de ${f1(r.plr)} dB.`, tr`Tira 1–2 dB de redução no limiter.`);
      if (r.tp > 0) P('bad', tr`True peak acima de 0 dBTP`, tr`${sg(r.tp)} dBTP.`, tr`Os leitores de CD baratos distorcem com overs entre amostras. Teto do limiter a −1 dBTP.`);
      else if (r.tp > -1) P('warn', tr`True peak quase no topo`, tr`${sg(r.tp)} dBTP.`, tr`Teto a −1 dBTP (−0,3 no mínimo).`);
      else P('ok', tr`Picos com margem`, tr`${sg(r.tp)} dBTP.`, '');
      if (r.sr !== 44100) P('warn', tr`Taxa de amostragem diferente de 44,1 kHz`, tr`O ficheiro está a ${r.sr} Hz.`, tr`A exportação converte para 44,1 kHz e só depois faz dither para 16-bit. No DAW, faz o mesmo: SRC primeiro, dither em último.`);
      P('ok', tr`Dither para 16-bit`, tr`Obrigatório ao passar de 24 para 16-bit.`, tr`Último passo da cadeia, depois do limiter.`);
      if (e.sub20 > -30) P('warn', tr`Subsónico`, tr`${f1(e.sub20)} dB da energia abaixo de 20 Hz.`, tr`High-pass a 20 Hz: não se ouve e ocupa headroom.`);
      if (r.st && r.monoLoss < -3) P('warn', tr`Mono fraco`, tr`Em mono perde ${f1(-r.monoLoss)} dB.`, tr`Confirma em mono; aparelhagens portáteis somam os canais.`);
      const m = r.dur / 60;
      P(m > 79.9 ? 'bad' : 'ok', tr`Duração`, `${mmss(r.dur)}.`, m > 79.9 ? tr`Não cabe num CD (máximo 79:57). Divide por dois discos.` : m > 74 ? tr`Cabe em CD-R de 80 min. Alguns leitores antigos preferem até 74 min.` : tr`Cabe num CD. Conta com 2 s de pausa entre faixas.`);
    },
    chain(r, e) {
      const L = [];
      if (e.sub20 > -30) L.push([tr`High-pass 20 Hz`, tr`subsónico`]);
      L.push([tr`Limiter, teto −1 dBTP`, tr`alvo −10 a −14 LUFS, PLR acima de 9 dB`]);
      if (r.sr !== 44100) L.push([tr`Conversão para 44,1 kHz`, tr`SRC de alta qualidade`]);
      L.push([tr`Dither para 16-bit`, tr`sempre o último passo`]);
      L.push([tr`Alinhar faixas e pausas (DDP ou CD-Text)`, tr`2 s de pausa por defeito`]);
      return L;
    },
    def: (r, e) => ({ hpf: e.sub20 > -30, hpfF: 20, mono: false, monoF: 120, lpf: false, lpfF: 20000, shelf: false, shelfG: -2, tgt: Math.min(-10, Math.max(-14, Math.round(r.I * 2) / 2)), ceil: -1 }),
    get exp() { return { label: tr`Exportar WAV 16-bit 44,1 kHz`, suf: 'CD', bits: 16, sr: 44100, dither: true }; },
  },

  mp3: {
    get n() { return tr`streaming`; },
    get hint() { return { I: tr`Plataformas normalizam: −14 (Spotify, YouTube), −16 (Apple).`, tp: tr`−1 dBTP; −2 se o master passar −14 LUFS.`, plr: tr`Mais de 9 dB soa melhor depois de normalizado.` }; },
    setup(r, e, o) {
      e.t = o.plat; e.tpMax = r.I > -14 ? -2 : -1; e.above = e.rel(16000, 24000);
      e.zones = [[5, 20, 'var(--amb)', tr`subsónico`], [16000, 24000, 'var(--mut)', tr`cortado a 128 kbps`]];
    },
    fig: (r, e) => [tr`Ajuste na plataforma`, `${sg(Math.min(0, e.t - r.I))} dB`, r.I > e.t ? tr`A plataforma baixa o volume ao tocar.` : tr`Não baixa. Só o Spotify sobe masters mais baixos, se houver margem de pico.`],
    tl(r, e) {
      return { v: r.stL, dt: .1, thr: e.t, lo: e.t - 20, hi: e.t + 8, lab: tr`alvo ${f1(e.t)} LUFS`, title: r.smax > e.t + 3 ? tr`Partes do disco ficam acima do alvo da plataforma` : tr`Loudness de curto prazo face ao alvo da plataforma`, cap: tr`Loudness de curto prazo (janela de 3 s). A normalização usa o valor integrado: o que importa é a média, não cada pico.` };
    },
    sug(r, e, P, o) {
      const d = r.I - e.t;
      if (!o.proj) {
        if (d > 3) P('warn', tr`Master mais alto do que a plataforma toca`, tr`${f1(r.I)} LUFS: a plataforma baixa ~${f1(d)} dB.`, tr`O limiter extra não te dá volume, só tira dinâmica. Um master a −14 LUFS com mais PLR vai soar mais aberto depois de normalizado.`);
        else if (d >= -2) P('ok', tr`Loudness no ponto`, tr`${f1(r.I)} LUFS para um alvo de ${f1(e.t)}.`, e.t == -14 && Math.abs(d) < .6 ? tr`É o cenário ideal para streaming.` : '');
        else P('warn', tr`Master mais baixo do que o alvo`, tr`${f1(r.I)} LUFS.`, tr`O Spotify sobe até o pico chegar a −1 dBTP; YouTube e outras não sobem. Vai soar mais baixo nessas.`);
      }
      if (r.tp > e.tpMax) P(r.tp > 0 ? 'bad' : 'warn', tr`True peak alto para codificação`, tr`${sg(r.tp)} dBTP; o recomendado aqui é ${f1(e.tpMax)} dBTP.`, tr`Os codecs (MP3, AAC, Ogg) criam overshoots. Baixa o teto do limiter.`);
      else P('ok', tr`Picos seguros para codecs`, tr`${sg(r.tp)} dBTP.`, '');
      if (r.plr < 8) P('warn', tr`Pouca dinâmica`, tr`PLR de ${f1(r.plr)} dB.`, tr`Depois da normalização, masters esmagados soam mais pequenos do que masters abertos ao mesmo loudness.`);
      if (e.above > -25) P('warn', tr`Muito conteúdo acima de 16 kHz`, tr`${f1(e.above)} dB da energia.`, tr`Em MP3 de bitrate baixo isto gera artefactos ("chilrear"). A 320 kbps não há problema; se vais usar 128 kbps, um low-pass a 16 kHz ajuda.`);
      if (r.st && e.hfSide > -6) P('warn', tr`Agudos muito laterais`, tr`Lateral/médio acima de 8 kHz: ${f1(e.hfSide)} dB.`, tr`Gasta bits em joint stereo e gera artefactos em bitrates baixos.`);
      if (e.sub20 > -30) P('warn', tr`Subsónico`, tr`${f1(e.sub20)} dB abaixo de 20 Hz.`, tr`High-pass a 20 Hz.`);
      P('ok', tr`O que entregar`, tr`Distribuidoras pedem WAV, não MP3.`, tr`WAV 16 ou 24-bit, 44,1 kHz ou mais. O MP3 320 kbps fica para venda direta (Bandcamp, site).`);
    },
    chain(r, e) {
      const L = [];
      if (e.sub20 > -30) L.push([tr`High-pass 20 Hz`, tr`subsónico`]);
      L.push([tr`Limiter, teto ${f1(e.tpMax)} dBTP`, tr`alvo ${f1(e.t)} LUFS, PLR acima de 9 dB`]);
      L.push([tr`WAV 24-bit para a distribuidora`, tr`sem dither se ficar em 24-bit`]);
      L.push([tr`MP3 320 kbps CBR (ou V0)`, tr`para venda direta`]);
      return L;
    },
    def: (r, e) => ({ hpf: e.sub20 > -30, hpfF: 20, mono: false, monoF: 120, lpf: false, lpfF: 16000, shelf: false, shelfG: -2, tgt: e.t, ceil: e.t > -14 ? -2 : -1 }),
    get exp() { return { label: tr`Exportar WAV 24-bit + MP3 320`, suf: 'streaming', bits: 24, mp3: true }; },
  },

  vinil: {
    get n() { return tr`vinil`; },
    get hint() { return { I: tr`O corte define o nível: −14 a −18 LUFS sem limiter.`, tp: tr`Picos a −3/−6 dBFS.`, plr: tr`Mais de 12 dB: o corte gosta de transientes intactos.` }; },
    setup(r, e, o) {
      const f = VF[o.vfmt];
      e.vf = f;
      e.side = o.vscope == 'album' ? r.dur / 120 : o.vscope == 'side' ? r.dur / 60 : null;
      let c = 0, t = 0;
      for (let j = 0; j < r.hf.length; j++) { if (r.fb[j] < -60) continue; t++; if (r.hf[j] - r.I > -9) c++; }
      e.sibPct = t ? 100 * c / t : 0;
      e.zones = [[5, 30, 'var(--amb)', tr`rumble`], [30, 150, 'var(--blue)', tr`mono`], [5000, 10000, 'var(--red)', tr`sibilância`]];
    },
    fig: (r, e) => [tr`Duração por lado`, e.side == null ? '—' : mmss(e.side * 60), e.side == null ? tr`Uma faixa: a duração do lado não se aplica.` : tr`${e.vf.n}: ideal até ${mmss(e.vf.ideal * 60)}, máximo ~${mmss(e.vf.max * 60)}.`],
    tl(r, e) {
      const v = new Float32Array(r.hf.length);
      for (let j = 0; j < v.length; j++) v[j] = r.fb[j] < -60 ? -99 : r.hf[j] - r.I + 9;
      return { v, dt: .01, thr: 0, lo: -30, hi: 12, lab: tr`limiar de sibilância`, title: e.sibPct > .2 ? tr`Sibilância perigosa em ${f1(e.sibPct, 1)}% do tempo` : tr`Sem sibilância perigosa para o corte`, cap: tr`Agudos acima de 6 kHz (janelas de 10 ms) face ao loudness integrado. A vermelho, picos que costumam distorcer no corte e na reprodução, sobretudo no fim de cada lado.` };
    },
    sug(r, e, P, o) {
      if (r.plr < 9) P('bad', tr`Master limitado demais para corte`, tr`PLR de ${f1(r.plr)} dB.`, tr`Entrega uma versão sem o limiter final. O engenheiro de corte define o nível; um master esmagado só traz distorção.`);
      else if (r.plr < 12) P('warn', tr`Compressão a mais para vinil`, tr`PLR de ${f1(r.plr)} dB.`, tr`Tira o limiter final ou alivia-o. O vinil vive dos transientes.`);
      else P('ok', tr`Dinâmica boa para corte`, tr`PLR de ${f1(r.plr)} dB.`, '');
      if (!o.proj) {
        if (r.peak > -3) P('warn', tr`Picos sem margem`, tr`Pico a ${sg(r.peak)} dBFS.`, tr`Entrega com picos entre −3 e −6 dBFS, 24-bit, sem dither.`);
        if (r.I > -12) P('warn', tr`Master alto`, tr`${f1(r.I)} LUFS.`, tr`O corte baixa-o na mesma para caber no sulco. Prefere −14 a −18 LUFS sem limiter.`);
      }
      if (r.st && (r.corrLow < .95 || r.sideLow > -20)) P(r.corrLow < .7 ? 'bad' : 'warn', tr`Graves com estéreo`, tr`Correlação abaixo de 150 Hz: ${f1(r.corrLow, 2)}. Lateral/médio: ${f1(r.sideLow)} dB.`, tr`Graves em mono abaixo de 150 Hz (elliptical EQ). Graves estéreo ou fora de fase viram modulação vertical do sulco: a agulha salta ou o corte fica mais baixo.`);
      if (r.st && r.corr < 0) P('bad', tr`Conteúdo fora de fase`, tr`Correlação global ${f1(r.corr, 2)}.`, tr`Fase invertida entre canais é proibida no corte. Verifica pistas estéreo e plugins de largura.`);
      else if (r.st && r.monoLoss < -3) P('warn', tr`Estéreo muito largo`, tr`Em mono perde ${f1(-r.monoLoss)} dB.`, tr`Estreita a imagem; o vinil reproduz mal grandes diferenças entre canais.`);
      if (e.sibPct > 1) P('bad', tr`Sibilância vai distorcer`, tr`${f1(e.sibPct)}% do tempo com agudos muito fortes.`, tr`De-esser 5–10 kHz em vozes e pratos. O torno vai limitar os agudos de qualquer forma; melhor seres tu a fazê-lo.`);
      else if (e.sibPct > .2) P('warn', tr`Alguns picos de sibilância`, tr`${f1(e.sibPct, 2)}% do tempo.`, tr`De-esser leve nos sibilantes.`);
      if (e.hfBal > -12) P('warn', tr`Muito brilhante para vinil`, tr`Agudos 6–16 kHz a ${f1(e.hfBal)} dB do total.`, tr`Um shelf de −1 a −2 dB a 8 kHz poupa o corte e a agulha.`);
      if (e.sub > -25) P('warn', tr`Rumble e subgrave`, tr`${f1(e.sub)} dB da energia abaixo de 30 Hz.`, tr`High-pass a 25–30 Hz: o subgrave ocupa espaço no sulco.`);
      if (e.side != null) {
        const s = e.side;
        P(s > e.vf.max ? 'bad' : s > e.vf.ideal ? 'warn' : 'ok', tr`Tempo por lado`, tr`${mmss(s * 60)} por lado em ${e.vf.n}.`, s > e.vf.max ? tr`Não cabe bem: divide por mais lados ou muda de formato.` : s > e.vf.ideal ? tr`Cabe, mas o corte fica mais baixo e com menos graves. Considera tirar uma faixa.` : tr`Cabe com folga.`);
      }
      P('ok', tr`Alinhamento`, tr`O fim de cada lado tem mais distorção (inner groove).`, tr`Põe as faixas mais fortes e brilhantes no início de cada lado, as mais calmas no fim.`);
    },
    chain: () => [[tr`High-pass 25–30 Hz`, tr`rumble e subgrave`], [tr`Mono abaixo de 150 Hz`, tr`elliptical EQ`], [tr`De-esser 5–10 kHz`, tr`vozes e pratos`], [tr`Sem limiter final`, tr`compressão suave se precisares`], [tr`Picos a −3/−6 dBFS, WAV 24-bit sem dither`, tr`um ficheiro por lado ou faixas com tempos`], [tr`Faixas fortes no início de cada lado`, tr`inner groove`]],
    def: (r, e) => ({ hpf: true, hpfF: 25, mono: r.st, monoF: 150, lpf: false, lpfF: 18000, shelf: e.sibPct > .2 || e.hfBal > -12, shelfG: e.sibPct > 1 ? -2 : -1, tgt: Math.min(-14, Math.round(r.I * 2) / 2), ceil: -3 }),
    get exp() { return { label: tr`Exportar WAV 24-bit`, suf: 'vinil', bits: 24 }; },
  },
};

export const mediumName = m => MED[m].n;
export const mediumExport = m => MED[m].exp;

function common(r, P) {
  if (r.clips > 0) P('bad', tr`Há clipping digital`, tr`${r.clips} zonas com 3 ou mais amostras no máximo.`, tr`Volta à cadeia antes do limiter final e deixa margem.`);
  if (r.dc > .001) P('warn', tr`DC offset`, tr`Desvio médio de ${f1(r.dc * 100, 2)}%.`, tr`Um high-pass a 20–30 Hz remove-o.`);
}

function toneSug(t, m, label, P) {
  const soft = m == 'cassete' || m == 'vinil';
  const vs = t.ref == 'ref' ? tr`Face à referência carregada.` : tr`Face à curva de referência para ${label}.`;
  if (!t.M.length) { P('ok', tr`Equilíbrio tonal dentro da referência`, tr`Nenhuma zona se afasta mais de ${t.tol} dB. ${vs}`, ''); return; }
  for (const x of t.M) {
    const g = Math.max(1, Math.min(6, Math.round(Math.abs(x.dev) - 2))), q = x.oct > 1 ? tr`Q largo (~0,7)` : tr`Q ~1,5`;
    if (x.dev > 0) P(x.dev > 7 ? 'warn' : 'ok', tr`Excesso de ${f1(x.dev, 0)} dB por volta de ${fF(x.f)}`, vs, tr`Experimenta −${g} dB a ${fF(x.f)}, ${q}, e confirma de ouvido.`);
    else P(x.dev < -7 ? 'warn' : 'ok', tr`Falta de ${f1(-x.dev, 0)} dB por volta de ${fF(x.f)}`, vs, soft && x.f > 6000 ? tr`Neste suporte é normal e até desejável. Não compenses com EQ.` : x.f < 40 ? tr`Abaixo de 40 Hz é uma escolha, não um defeito.` : tr`Se soar fino nessa zona, +${Math.min(g, 3)} dB a ${fF(x.f)}, ${q}.`);
  }
}

// Avaliação completa de um suporte. stage: 'mix' | 'master'. refCurve: curva da referência (opcional).
export function evaluate(r0, m, opts, stage = 'master', refCurve = null) {
  const M = MED[m], o = { ...DEFAULT_OPTS, ...opts };
  const pj = stage == 'mix' ? project(r0, m, o) : null;
  const r = pj ? pj.r : r0;
  o.proj = !!pj;
  const e = base(r);
  M.setup(r, e, o);
  const rg = m == 'cassete' ? [40, e.tp.cut * .85] : m == 'vinil' ? [40, 15000] : [35, 16000];
  const fam = FAMILIES[o.family] || FAMILIES['pop-rock'];
  e.tone = tone(r, rg[0], rg[1], { slope: fam.slope, refCurve });
  const s = [], P = (l, t, d, fix) => s.push({ l, t, d, fix });
  const name = M.n, hint = M.hint;
  if (pj) projSug(pj, name, P);
  common(r, P);
  toneSug(e.tone, m, fam.label, P);
  M.sug(r, e, P, o);
  const ord = { bad: 0, warn: 1, info: 2, ok: 3 };
  s.sort((a, b) => ord[a.l] - ord[b.l]);
  const figs = [
    [tr`Loudness integrado`, `${f1(r.I)} LUFS`, pj ? tr`Projetado. A mistura está a ${f1(r0.I)} LUFS.` : hint.I],
    [tr`True peak`, `${sg(r.tp)} dBTP`, pj ? (pj.limiter ? tr`Projetado, depois do limiter. Na mistura: ${sg(r0.tp)} dBTP.` : tr`Projetado, sem limiter. Na mistura: ${sg(r0.tp)} dBTP.`) : hint.tp],
    [tr`PLR (pico − loudness)`, `${f1(r.plr)} dB`, hint.plr],
    [tr`Loudness range`, `${f1(r.lra)} LU`, tr`Diferença entre partes calmas e fortes.`],
    [tr`Correlação estéreo`, r.st ? f1(r.corr, 2) : tr`mono`, r.st ? tr`Graves (< 150 Hz): ${f1(r.corrLow, 2)}` : tr`Ficheiro mono.`],
    M.fig(r, e, o),
  ];
  return { m, name, r, e, pj, figs, sug: s, chain: M.chain(r, e, o), def: M.def(r, e, o), tl: M.tl(r, e, o), zones: e.zones, exp: M.exp };
}
