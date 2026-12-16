// Regras por suporte (vindas do pre-master): cassete, CD, streaming/MP3, vinil.
// Num master, avalia o ficheiro tal como está. Numa mistura, projeta o master:
// leva a mistura ao alvo do suporte (com limiter onde ele existe) e avalia o resultado.
import { pct } from './dsp.js';
import { bandPower, curveAt } from './measure.js';
import { f1, sg, mmss, fF } from './format.js';

export const MEDIA = ['cassete', 'cd', 'mp3', 'vinil'];
export const TAPE = { I: { n: 'Type I', mol: 4, sol: -6, cut: 14000 }, II: { n: 'Type II', mol: 4, sol: -2, cut: 16000 }, IV: { n: 'Type IV', mol: 7, sol: 2, cut: 17000 } };
export const VF = { '12_33': { n: '12" 33⅓', ideal: 18, max: 22 }, '12_45': { n: '12" 45', ideal: 12, max: 15 }, '7_45': { n: '7" 45', ideal: 4.5, max: 5.5 } };
export const FAMILIES = {
  'pop-rock': { label: 'Pop e rock', slope: -4.5 },
  electronica: { label: 'Eletrónica e hip-hop', slope: -3.5 },
  acustico: { label: 'Acústico e jazz', slope: -5.5 },
};
export const DEFAULT_OPTS = { tape: 'II', vu: -10, plat: -14, vfmt: '12_33', vscope: 'album', family: 'pop-rock' };

// Distribuição de energia por zonas, relativa ao total (dB).
export function base(r) {
  const pt = r.pm.map((v, i) => v + r.ps[i]), tot = bandPower(pt, r, 20, 20000) + 1e-20, e = {};
  const rel = (lo, hi) => 10 * Math.log10(bandPower(pt, r, lo, hi) / tot + 1e-12);
  const B = [['< 30 Hz', 5, 30], ['30–120 Hz', 30, 120], ['120–500 Hz', 120, 500], ['0,5–2 kHz', 500, 2000], ['2–6 kHz', 2000, 6000], ['6–12 kHz', 6000, 12000], ['12–16 kHz', 12000, 16000], ['> 16 kHz', 16000, 24000]];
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
  return { P, tol, M, ref: refCurve ? 'referência' : 'inclinação' };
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
  P('info', `Projeção do master para ${name}`, `A mistura está a ${f1(pj.r.I - pj.shift)} LUFS. Para ${name}, o master ficaria a ${f1(pj.r.I)} LUFS (${sg(pj.shift)} dB de ganho).`, 'Os valores abaixo descrevem esse master projetado, não a mistura.');
  if (pj.limiter) {
    const L = pj.lim;
    if (L > 6) P('bad', 'A mistura vai precisar de muita limitação', `Cerca de ${f1(L)} dB de redução nos picos para chegar a ${pj.T} LUFS com teto a ${pj.ceil} ${pj.unit}.`, 'Controla os picos na mistura (bateria, transientes isolados, ressonâncias) ou aceita um master mais baixo. Tanta limitação achata o impacto.');
    else if (L > 3) P('warn', 'Limitação moderada no master', `Cerca de ${f1(L)} dB de redução nos picos para chegar a ${pj.T} LUFS.`, 'Aceitável. Se a bateria perder impacto, controla os picos mais isolados na mistura.');
    else P('ok', 'Pouca limitação necessária', `${L > .05 ? `Cerca de ${f1(L)} dB` : 'Nenhuma'} de redução nos picos para chegar a ${pj.T} LUFS.`, '');
  } else if (pj.r.I < pj.T - .5) {
    P('ok', 'Os picos definem o nível do corte', `Sem limiter e com picos a ${pj.ceil} dBFS, o master fica a ${f1(pj.r.I)} LUFS.`, 'É normal no vinil: o engenheiro de corte decide o nível. Não compenses com limiter.');
  }
}

// Cada suporte: setup (campos próprios e zonas), fig, tl (timeline), sug, chain, def, exp.
// o.proj = true quando os valores são de um master projetado a partir de uma mistura.
const MED = {
  cassete: {
    n: 'cassete',
    hint: { I: 'Para cassete: −14 a −16 LUFS.', tp: 'Ideal: −3 dBFS ou abaixo.', plr: 'Mais de 11 dB deixa espaço à fita.' },
    setup(r, e, o) {
      const tp = TAPE[o.tape], off = o.vu - 3.01;
      e.tp = tp; e.off = off;
      const hre = [], fre = [];
      for (let j = 0; j < r.hf.length; j++) { if (r.fb[j] < -60) continue; hre.push(r.hf[j] - off - tp.sol); fre.push(r.fb[j] - off - tp.mol); }
      if (!hre.length) { hre.push(-99); fre.push(-99); }
      e.hfPct = 100 * hre.filter(x => x > 0).length / hre.length; e.hfOver = pct(hre, .995);
      e.molPct = 100 * fre.filter(x => x > 0).length / fre.length; e.molOver = pct(fre, .999);
      e.above = e.rel(tp.cut, 24000);
      e.zones = [[20, 30, 'var(--amb)', 'sub'], [6000, Math.min(tp.cut, 12000), 'var(--red)', 'satura'], [tp.cut, 24000, 'var(--mut)', 'fora da fita']];
    },
    fig: (r, e, o) => ['Agudos acima do limite', `${f1(e.hfPct)}%`, `${e.tp.n}, 0 VU = ${o.vu} dBFS (1 kHz).`],
    tl(r, e, o) {
      const v = new Float32Array(r.hf.length);
      for (let j = 0; j < v.length; j++) v[j] = r.fb[j] < -60 ? -99 : r.hf[j] - e.off - e.tp.sol;
      return { v, dt: .01, thr: 0, lo: -30, hi: 12, lab: `limite ${e.tp.n}`, title: e.hfPct > .3 ? `Os agudos passam o limite da fita em ${f1(e.hfPct)}% do tempo` : 'Os agudos ficam abaixo do limite da fita', cap: `Agudos acima de 6 kHz (janelas de 10 ms, canal mais alto) face ao limite aproximado da ${e.tp.n}, com 0 VU = ${o.vu} dBFS. A vermelho, o que satura.` };
    },
    sug(r, e, P, o) {
      if (r.plr < 8) P('bad', 'Master demasiado espremido', `PLR de ${f1(r.plr)} dB.`, 'Alivia o limiter até o PLR passar dos 11 dB (≈ −14 a −16 LUFS com picos a −3 dBFS). A fita comprime à sua maneira, e um master já esmagado fica mole e embaciado.');
      else if (r.plr < 11) P('warn', 'Compressão no limite', `PLR de ${f1(r.plr)} dB.`, 'Tira 2–3 dB de redução no limiter para deixar a fita fazer a compressão.');
      else P('ok', 'Dinâmica com margem', `PLR de ${f1(r.plr)} dB.`, '');
      if (r.tp > -1) P('warn', 'Picos entre amostras', `True peak a ${sg(r.tp)} dBTP.`, 'Teto do limiter a −1 dBTP, melhor −3 dBFS. A saída de auscultadores pode distorcer com estes picos.');
      if (e.hfPct > 2) P('bad', 'Os agudos vão saturar a fita', `${f1(e.hfPct)}% do tempo acima de 6 kHz passa o limite da ${e.tp.n}, com picos ${f1(e.hfOver)} dB acima.`, `De-esser ou EQ dinâmico 6–10 kHz com ~${Math.ceil(e.hfOver)} dB de redução nos picos. Ou grava ${Math.ceil(e.hfOver)} dB mais baixo (mais hiss), ou usa fita com mais margem nos agudos.`);
      else if (e.hfPct > .3) P('warn', 'Picos de agudos no limite', `${f1(e.hfPct, 2)}% do tempo acima do limite da ${e.tp.n}, até ${f1(e.hfOver)} dB por cima.`, 'Um de-esser leve (2–4 dB) nos sibilantes e pratos resolve.');
      else P('ok', 'Agudos dentro do que a fita aguenta', `Com a ${e.tp.n} e 0 VU a ${o.vu} dBFS.`, '');
      if (e.molPct > 1) P('warn', 'Nível geral acima do MOL', `${f1(e.molPct)}% do tempo acima do nível máximo da ${e.tp.n} (picos ${f1(e.molOver)} dB).`, `Baixa o nível de gravação ~${Math.ceil(e.molOver)} dB.`);
      if (e.sub > -25) P('warn', 'Subgrave a ocupar headroom', `${f1(e.sub)} dB da energia está abaixo dos 30 Hz.`, 'High-pass a 25–30 Hz, 24 dB/oitava.');
      if (r.st && (r.corrLow < .9 || r.sideLow > -15)) P('warn', 'Graves com estéreo', `Correlação abaixo de 150 Hz: ${f1(r.corrLow, 2)}.`, 'Graves em mono abaixo de ~120 Hz. Com erro de azimute, graves com fase diferente cancelam-se.');
      if (r.st && (r.corr < .3 || r.monoLoss < -2)) P('warn', 'Estéreo muito largo', `Correlação ${f1(r.corr, 2)}. Em mono perde ${f1(-r.monoLoss)} dB.`, 'Reduz wideners. O que desaparece em mono desaparece num deck desalinhado.');
      if (r.st && e.hfSide > -6) P('warn', 'Agudos muito laterais', `Lateral/médio acima de 8 kHz: ${f1(e.hfSide)} dB.`, 'O azimute afeta sobretudo os agudos laterais: estreita a imagem acima dos 8 kHz.');
      if (e.above > -30) P('warn', 'Conteúdo acima do que a fita grava', `${f1(e.above)} dB da energia acima de ${e.tp.cut / 1000} kHz.`, `Low-pass suave a ~${e.tp.cut / 1000} kHz.`);
      if (r.lra > 14) P('warn', 'Partes calmas perto do hiss', `LRA de ${f1(r.lra)} LU.`, 'Compressão suave (2:1, ataque lento) ou Dolby B ligado.');
      const m = r.dur / 60, c = [['C46', 23], ['C60', 30], ['C90', 45]], a = c.find(([, x]) => m <= x), b = c.find(([, x]) => m / 2 <= x - .5);
      P('ok', 'Duração', `${mmss(r.dur)} no total.`, a ? `Cabe num só lado de uma ${a[0]}.` : b ? `Em dois lados, uma ${b[0]} chega (${mmss(r.dur / 2)} por lado).` : 'Não cabe numa C90.');
    },
    chain(r, e) {
      const L = [];
      if (e.sub > -25 || r.dc > .001) L.push(['High-pass 25–30 Hz, 24 dB/oitava', 'subgrave e DC']);
      if (r.st && r.corrLow < .9) L.push(['Bass mono abaixo de 120 Hz', 'EQ M/S']);
      if (e.hfPct > .3) L.push([`De-esser / EQ dinâmico 6–10 kHz, ~${Math.max(2, Math.ceil(e.hfOver))} dB nos picos`, 'sibilantes e pratos']);
      if (e.above > -30) L.push([`Low-pass ~${e.tp.cut / 1000} kHz`, 'o que a fita não grava']);
      L.push(['Limiter suave, teto −3 dBFS', '−14 a −16 LUFS, PLR acima de 11 dB']);
      L.push(['Um ficheiro contínuo por lado', '3–4 s entre faixas']);
      return L;
    },
    def: (r, e) => ({ hpf: true, hpfF: 30, mono: r.st, monoF: 120, lpf: true, lpfF: e.tp.cut, shelf: e.hfPct > .3, shelfG: e.hfPct > .3 ? -Math.min(6, Math.max(1, Math.round(e.hfOver * 2) / 2)) : -2, tgt: -15, ceil: -3 }),
    exp: { label: 'Exportar WAV 24-bit', suf: 'cassete', bits: 24 },
  },

  cd: {
    n: 'CD',
    hint: { I: 'CD não normaliza: −9 a −14 LUFS é a faixa habitual.', tp: 'Teto −1 dBTP (mínimo −0,3).', plr: 'Acima de 9 dB soa aberto.' },
    setup(r, e) { e.zones = [[5, 20, 'var(--amb)', 'subsónico']]; },
    fig: r => ['Formato de saída', '16/44,1', r.sr === 44100 ? 'Já está a 44,1 kHz. Falta só o dither para 16-bit.' : `Original a ${f1(r.sr / 1000, 1)} kHz: converte para 44,1 kHz e só depois faz dither.`],
    tl(r, e, o) {
      const t = o.tgt ?? -12;
      return { v: r.stL, dt: .1, thr: t, lo: t - 20, hi: t + 8, lab: `alvo ${f1(t)} LUFS`, title: 'Loudness de curto prazo ao longo do disco', cap: 'Loudness de curto prazo (janela de 3 s). Em CD não há normalização: as partes calmas e fortes ficam exatamente como as entregas.' };
    },
    sug(r, e, P, o) {
      if (!o.proj) {
        if (r.I > -8) P('bad', 'Master demasiado alto', `${f1(r.I)} LUFS.`, 'Mesmo em CD, acima de −8 LUFS ouvem-se distorção e fadiga. Recua para −10 a −12.');
        else if (r.I > -9.5) P('warn', 'Master muito alto', `${f1(r.I)} LUFS, no limite do que soa limpo.`, 'Confirma no A/B que os transientes (tarola, bombo) não estão achatados.');
        else if (r.I >= -14.5) P('ok', 'Loudness dentro do habitual em CD', `${f1(r.I)} LUFS.`, r.I < -12.5 ? 'Fica 2–4 dB abaixo de um CD comercial típico. É uma escolha válida e mais dinâmica; quem ouve sobe o volume.' : '');
        else P('warn', 'Mais baixo do que outros CDs', `${f1(r.I)} LUFS.`, 'Em CD não há normalização. Se o queres ao nível de outros discos, sobe 2–4 dB com um limiter suave.');
      }
      if (r.plr < 7) P('bad', 'Dinâmica esmagada', `PLR de ${f1(r.plr)} dB.`, 'Alivia o limiter: PLR acima de 8–9 dB.');
      else if (r.plr < 9) P('warn', 'Pouca dinâmica', `PLR de ${f1(r.plr)} dB.`, 'Tira 1–2 dB de redução no limiter.');
      if (r.tp > 0) P('bad', 'True peak acima de 0 dBTP', `${sg(r.tp)} dBTP.`, 'Os leitores de CD baratos distorcem com overs entre amostras. Teto do limiter a −1 dBTP.');
      else if (r.tp > -1) P('warn', 'True peak quase no topo', `${sg(r.tp)} dBTP.`, 'Teto a −1 dBTP (−0,3 no mínimo).');
      else P('ok', 'Picos com margem', `${sg(r.tp)} dBTP.`, '');
      if (r.sr !== 44100) P('warn', 'Taxa de amostragem diferente de 44,1 kHz', `O ficheiro está a ${r.sr} Hz.`, 'A exportação converte para 44,1 kHz e só depois faz dither para 16-bit. No DAW, faz o mesmo: SRC primeiro, dither em último.');
      P('ok', 'Dither para 16-bit', 'Obrigatório ao passar de 24 para 16-bit.', 'Último passo da cadeia, depois do limiter.');
      if (e.sub20 > -30) P('warn', 'Subsónico', `${f1(e.sub20)} dB da energia abaixo de 20 Hz.`, 'High-pass a 20 Hz: não se ouve e ocupa headroom.');
      if (r.st && r.monoLoss < -3) P('warn', 'Mono fraco', `Em mono perde ${f1(-r.monoLoss)} dB.`, 'Confirma em mono; aparelhagens portáteis somam os canais.');
      const m = r.dur / 60;
      P(m > 79.9 ? 'bad' : 'ok', 'Duração', `${mmss(r.dur)}.`, m > 79.9 ? 'Não cabe num CD (máximo 79:57). Divide por dois discos.' : m > 74 ? 'Cabe em CD-R de 80 min. Alguns leitores antigos preferem até 74 min.' : 'Cabe num CD. Conta com 2 s de pausa entre faixas.');
    },
    chain(r, e) {
      const L = [];
      if (e.sub20 > -30) L.push(['High-pass 20 Hz', 'subsónico']);
      L.push(['Limiter, teto −1 dBTP', 'alvo −10 a −14 LUFS, PLR acima de 9 dB']);
      if (r.sr !== 44100) L.push(['Conversão para 44,1 kHz', 'SRC de alta qualidade']);
      L.push(['Dither para 16-bit', 'sempre o último passo']);
      L.push(['Alinhar faixas e pausas (DDP ou CD-Text)', '2 s de pausa por defeito']);
      return L;
    },
    def: (r, e) => ({ hpf: e.sub20 > -30, hpfF: 20, mono: false, monoF: 120, lpf: false, lpfF: 20000, shelf: false, shelfG: -2, tgt: Math.min(-10, Math.max(-14, Math.round(r.I * 2) / 2)), ceil: -1 }),
    exp: { label: 'Exportar WAV 16-bit 44,1 kHz', suf: 'CD', bits: 16, sr: 44100, dither: true },
  },

  mp3: {
    n: 'streaming',
    hint: { I: 'Plataformas normalizam: −14 (Spotify, YouTube), −16 (Apple).', tp: '−1 dBTP; −2 se o master passar −14 LUFS.', plr: 'Mais de 9 dB soa melhor depois de normalizado.' },
    setup(r, e, o) {
      e.t = o.plat; e.tpMax = r.I > -14 ? -2 : -1; e.above = e.rel(16000, 24000);
      e.zones = [[5, 20, 'var(--amb)', 'subsónico'], [16000, 24000, 'var(--mut)', 'cortado a 128 kbps']];
    },
    fig: (r, e) => ['Ajuste na plataforma', `${sg(Math.min(0, e.t - r.I))} dB`, r.I > e.t ? 'A plataforma baixa o volume ao tocar.' : 'Não baixa. Só o Spotify sobe masters mais baixos, se houver margem de pico.'],
    tl(r, e) {
      return { v: r.stL, dt: .1, thr: e.t, lo: e.t - 20, hi: e.t + 8, lab: `alvo ${e.t} LUFS`, title: r.smax > e.t + 3 ? 'Partes do disco ficam acima do alvo da plataforma' : 'Loudness de curto prazo face ao alvo da plataforma', cap: 'Loudness de curto prazo (janela de 3 s). A normalização usa o valor integrado: o que importa é a média, não cada pico.' };
    },
    sug(r, e, P, o) {
      const d = r.I - e.t;
      if (!o.proj) {
        if (d > 3) P('warn', 'Master mais alto do que a plataforma toca', `${f1(r.I)} LUFS: a plataforma baixa ~${f1(d)} dB.`, 'O limiter extra não te dá volume, só tira dinâmica. Um master a −14 LUFS com mais PLR vai soar mais aberto depois de normalizado.');
        else if (d >= -2) P('ok', 'Loudness no ponto', `${f1(r.I)} LUFS para um alvo de ${e.t}.`, e.t == -14 && Math.abs(d) < .6 ? 'É o cenário ideal para streaming.' : '');
        else P('warn', 'Master mais baixo do que o alvo', `${f1(r.I)} LUFS.`, 'O Spotify sobe até o pico chegar a −1 dBTP; YouTube e outras não sobem. Vai soar mais baixo nessas.');
      }
      if (r.tp > e.tpMax) P(r.tp > 0 ? 'bad' : 'warn', 'True peak alto para codificação', `${sg(r.tp)} dBTP; o recomendado aqui é ${e.tpMax} dBTP.`, 'Os codecs (MP3, AAC, Ogg) criam overshoots. Baixa o teto do limiter.');
      else P('ok', 'Picos seguros para codecs', `${sg(r.tp)} dBTP.`, '');
      if (r.plr < 8) P('warn', 'Pouca dinâmica', `PLR de ${f1(r.plr)} dB.`, 'Depois da normalização, masters esmagados soam mais pequenos do que masters abertos ao mesmo loudness.');
      if (e.above > -25) P('warn', 'Muito conteúdo acima de 16 kHz', `${f1(e.above)} dB da energia.`, 'Em MP3 de bitrate baixo isto gera artefactos ("chilrear"). A 320 kbps não há problema; se vais usar 128 kbps, um low-pass a 16 kHz ajuda.');
      if (r.st && e.hfSide > -6) P('warn', 'Agudos muito laterais', `Lateral/médio acima de 8 kHz: ${f1(e.hfSide)} dB.`, 'Gasta bits em joint stereo e gera artefactos em bitrates baixos.');
      if (e.sub20 > -30) P('warn', 'Subsónico', `${f1(e.sub20)} dB abaixo de 20 Hz.`, 'High-pass a 20 Hz.');
      P('ok', 'O que entregar', 'Distribuidoras pedem WAV, não MP3.', 'WAV 16 ou 24-bit, 44,1 kHz ou mais. O MP3 320 kbps fica para venda direta (Bandcamp, site).');
    },
    chain(r, e) {
      const L = [];
      if (e.sub20 > -30) L.push(['High-pass 20 Hz', 'subsónico']);
      L.push([`Limiter, teto ${e.tpMax} dBTP`, `alvo ${e.t} LUFS, PLR acima de 9 dB`]);
      L.push(['WAV 24-bit para a distribuidora', 'sem dither se ficar em 24-bit']);
      L.push(['MP3 320 kbps CBR (ou V0)', 'para venda direta']);
      return L;
    },
    def: (r, e) => ({ hpf: e.sub20 > -30, hpfF: 20, mono: false, monoF: 120, lpf: false, lpfF: 16000, shelf: false, shelfG: -2, tgt: e.t, ceil: e.t > -14 ? -2 : -1 }),
    exp: { label: 'Exportar WAV 24-bit + MP3 320', suf: 'streaming', bits: 24, mp3: true },
  },

  vinil: {
    n: 'vinil',
    hint: { I: 'O corte define o nível: −14 a −18 LUFS sem limiter.', tp: 'Picos a −3/−6 dBFS.', plr: 'Mais de 12 dB: o corte gosta de transientes intactos.' },
    setup(r, e, o) {
      const f = VF[o.vfmt];
      e.vf = f;
      e.side = o.vscope == 'album' ? r.dur / 120 : o.vscope == 'side' ? r.dur / 60 : null;
      let c = 0, t = 0;
      for (let j = 0; j < r.hf.length; j++) { if (r.fb[j] < -60) continue; t++; if (r.hf[j] - r.I > -9) c++; }
      e.sibPct = t ? 100 * c / t : 0;
      e.zones = [[5, 30, 'var(--amb)', 'rumble'], [30, 150, 'var(--blue)', 'mono'], [5000, 10000, 'var(--red)', 'sibilância']];
    },
    fig: (r, e) => ['Duração por lado', e.side == null ? '—' : mmss(e.side * 60), e.side == null ? 'Uma faixa: a duração do lado não se aplica.' : `${e.vf.n}: ideal até ${mmss(e.vf.ideal * 60)}, máximo ~${mmss(e.vf.max * 60)}.`],
    tl(r, e) {
      const v = new Float32Array(r.hf.length);
      for (let j = 0; j < v.length; j++) v[j] = r.fb[j] < -60 ? -99 : r.hf[j] - r.I + 9;
      return { v, dt: .01, thr: 0, lo: -30, hi: 12, lab: 'limiar de sibilância', title: e.sibPct > .2 ? `Sibilância perigosa em ${f1(e.sibPct, 1)}% do tempo` : 'Sem sibilância perigosa para o corte', cap: 'Agudos acima de 6 kHz (janelas de 10 ms) face ao loudness integrado. A vermelho, picos que costumam distorcer no corte e na reprodução, sobretudo no fim de cada lado.' };
    },
    sug(r, e, P, o) {
      if (r.plr < 9) P('bad', 'Master limitado demais para corte', `PLR de ${f1(r.plr)} dB.`, 'Entrega uma versão sem o limiter final. O engenheiro de corte define o nível; um master esmagado só traz distorção.');
      else if (r.plr < 12) P('warn', 'Compressão a mais para vinil', `PLR de ${f1(r.plr)} dB.`, 'Tira o limiter final ou alivia-o. O vinil vive dos transientes.');
      else P('ok', 'Dinâmica boa para corte', `PLR de ${f1(r.plr)} dB.`, '');
      if (!o.proj) {
        if (r.peak > -3) P('warn', 'Picos sem margem', `Pico a ${sg(r.peak)} dBFS.`, 'Entrega com picos entre −3 e −6 dBFS, 24-bit, sem dither.');
        if (r.I > -12) P('warn', 'Master alto', `${f1(r.I)} LUFS.`, 'O corte baixa-o na mesma para caber no sulco. Prefere −14 a −18 LUFS sem limiter.');
      }
      if (r.st && (r.corrLow < .95 || r.sideLow > -20)) P(r.corrLow < .7 ? 'bad' : 'warn', 'Graves com estéreo', `Correlação abaixo de 150 Hz: ${f1(r.corrLow, 2)}. Lateral/médio: ${f1(r.sideLow)} dB.`, 'Graves em mono abaixo de 150 Hz (elliptical EQ). Graves estéreo ou fora de fase viram modulação vertical do sulco: a agulha salta ou o corte fica mais baixo.');
      if (r.st && r.corr < 0) P('bad', 'Conteúdo fora de fase', `Correlação global ${f1(r.corr, 2)}.`, 'Fase invertida entre canais é proibida no corte. Verifica pistas estéreo e plugins de largura.');
      else if (r.st && r.monoLoss < -3) P('warn', 'Estéreo muito largo', `Em mono perde ${f1(-r.monoLoss)} dB.`, 'Estreita a imagem; o vinil reproduz mal grandes diferenças entre canais.');
      if (e.sibPct > 1) P('bad', 'Sibilância vai distorcer', `${f1(e.sibPct)}% do tempo com agudos muito fortes.`, 'De-esser 5–10 kHz em vozes e pratos. O torno vai limitar os agudos de qualquer forma; melhor seres tu a fazê-lo.');
      else if (e.sibPct > .2) P('warn', 'Alguns picos de sibilância', `${f1(e.sibPct, 2)}% do tempo.`, 'De-esser leve nos sibilantes.');
      if (e.hfBal > -12) P('warn', 'Muito brilhante para vinil', `Agudos 6–16 kHz a ${f1(e.hfBal)} dB do total.`, 'Um shelf de −1 a −2 dB a 8 kHz poupa o corte e a agulha.');
      if (e.sub > -25) P('warn', 'Rumble e subgrave', `${f1(e.sub)} dB da energia abaixo de 30 Hz.`, 'High-pass a 25–30 Hz: o subgrave ocupa espaço no sulco.');
      if (e.side != null) {
        const s = e.side;
        P(s > e.vf.max ? 'bad' : s > e.vf.ideal ? 'warn' : 'ok', 'Tempo por lado', `${mmss(s * 60)} por lado em ${e.vf.n}.`, s > e.vf.max ? 'Não cabe bem: divide por mais lados ou muda de formato.' : s > e.vf.ideal ? 'Cabe, mas o corte fica mais baixo e com menos graves. Considera tirar uma faixa.' : 'Cabe com folga.');
      }
      P('ok', 'Alinhamento', 'O fim de cada lado tem mais distorção (inner groove).', 'Põe as faixas mais fortes e brilhantes no início de cada lado, as mais calmas no fim.');
    },
    chain: () => [['High-pass 25–30 Hz', 'rumble e subgrave'], ['Mono abaixo de 150 Hz', 'elliptical EQ'], ['De-esser 5–10 kHz', 'vozes e pratos'], ['Sem limiter final', 'compressão suave se precisares'], ['Picos a −3/−6 dBFS, WAV 24-bit sem dither', 'um ficheiro por lado ou faixas com tempos'], ['Faixas fortes no início de cada lado', 'inner groove']],
    def: (r, e) => ({ hpf: true, hpfF: 25, mono: r.st, monoF: 150, lpf: false, lpfF: 18000, shelf: e.sibPct > .2 || e.hfBal > -12, shelfG: e.sibPct > 1 ? -2 : -1, tgt: Math.min(-14, Math.round(r.I * 2) / 2), ceil: -3 }),
    exp: { label: 'Exportar WAV 24-bit', suf: 'vinil', bits: 24 },
  },
};

export const mediumName = m => MED[m].n;
export const mediumExport = m => MED[m].exp;

function common(r, P) {
  if (r.clips > 0) P('bad', 'Há clipping digital', `${r.clips} zonas com 3 ou mais amostras no máximo.`, 'Volta à cadeia antes do limiter final e deixa margem.');
  if (r.dc > .001) P('warn', 'DC offset', `Desvio médio de ${f1(r.dc * 100, 2)}%.`, 'Um high-pass a 20–30 Hz remove-o.');
}

function toneSug(t, m, label, P) {
  const soft = m == 'cassete' || m == 'vinil';
  const vs = t.ref == 'referência' ? 'Face à referência carregada.' : `Face à curva de referência para ${label}.`;
  if (!t.M.length) { P('ok', 'Equilíbrio tonal dentro da referência', `Nenhuma zona se afasta mais de ${t.tol} dB. ${vs}`, ''); return; }
  for (const x of t.M) {
    const g = Math.max(1, Math.min(6, Math.round(Math.abs(x.dev) - 2))), q = x.oct > 1 ? 'Q largo (~0,7)' : 'Q ~1,5';
    if (x.dev > 0) P(x.dev > 7 ? 'warn' : 'ok', `Excesso de ${f1(x.dev, 0)} dB por volta de ${fF(x.f)}`, vs, `Experimenta −${g} dB a ${fF(x.f)}, ${q}, e confirma de ouvido.`);
    else P(x.dev < -7 ? 'warn' : 'ok', `Falta de ${f1(-x.dev, 0)} dB por volta de ${fF(x.f)}`, vs, soft && x.f > 6000 ? 'Neste suporte é normal e até desejável. Não compenses com EQ.' : x.f < 40 ? 'Abaixo de 40 Hz é uma escolha, não um defeito.' : `Se soar fino nessa zona, +${Math.min(g, 3)} dB a ${fF(x.f)}, ${q}.`);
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
  if (pj) projSug(pj, M.n, P);
  common(r, P);
  toneSug(e.tone, m, fam.label, P);
  M.sug(r, e, P, o);
  const ord = { bad: 0, warn: 1, info: 2, ok: 3 };
  s.sort((a, b) => ord[a.l] - ord[b.l]);
  const figs = [
    ['Loudness integrado', `${f1(r.I)} LUFS`, pj ? `Projetado. A mistura está a ${f1(r0.I)} LUFS.` : M.hint.I],
    ['True peak', `${sg(r.tp)} dBTP`, pj ? `Projetado, ${pj.limiter ? 'depois do limiter' : 'sem limiter'}. Na mistura: ${sg(r0.tp)} dBTP.` : M.hint.tp],
    ['PLR (pico − loudness)', `${f1(r.plr)} dB`, M.hint.plr],
    ['Loudness range', `${f1(r.lra)} LU`, 'Diferença entre partes calmas e fortes.'],
    ['Correlação estéreo', r.st ? f1(r.corr, 2) : 'mono', r.st ? `Graves (< 150 Hz): ${f1(r.corrLow, 2)}` : 'Ficheiro mono.'],
    M.fig(r, e, o),
  ];
  return { m, name: M.n, r, e, pj, figs, sug: s, chain: M.chain(r, e, o), def: M.def(r, e, o), tl: M.tl(r, e, o), zones: e.zones, exp: M.exp };
}
