// Recomendações para a mistura (vindas do MAPP), agora com loudness e true peak medidos.
// Formato comum: { l: 'bad'|'warn'|'info'|'ok', t: título, d: descrição, fix: experiência }.
import { BANDS, bandLabel } from './tonal.js';
import { f1, sg } from './format.js';
import { tr, T } from './i18n.js';

// Identificadores internos (em português); mostrar com T(categoria).
export const STEM_CATEGORIES = ['Bateria', 'Baixo', 'Guitarra limpa', 'Guitarra distorcida', 'Voz', 'Sintetizador', 'Outros'];

export function suggestCategory(name) {
  const s = name.toLowerCase();
  if (/drum|bater|kick|snare|tom|overhead|hat|batterie|caisse/.test(s)) return 'Bateria';
  if (/bass|baixo|basse/.test(s)) return 'Baixo';
  if (/vox|voice|vocal|voz|sing|voix|chant/.test(s)) return 'Voz';
  if (/synth|key|pad|organ|clavier/.test(s)) return 'Sintetizador';
  if (/dist|overdrive|od|fuzz|dirty/.test(s)) return 'Guitarra distorcida';
  if (/guitar|guit|clean/.test(s)) return 'Guitarra limpa';
  return 'Outros';
}

export function stemGuidance(cat, band) {
  const [lo, hi] = BANDS[band], center = Math.round(Math.sqrt(lo * hi)), q = Math.max(.5, Math.min(1.4, +(center / (hi - lo)).toFixed(1)));
  const advice = {
    Bateria: () => band < 3 ? tr`Verifica o kick, o corpo da tarola e as ressonâncias dos timbalões.` : tr`Verifica overheads, hi-hat e ataque da tarola.`,
    Baixo: () => band < 4 ? tr`Verifica a fundamental, os harmónicos e a relação com o kick.` : tr`Verifica a saturação e a presença do baixo.`,
    'Guitarra limpa': () => band < 4 ? tr`Verifica o corpo da guitarra e o passa-alto.` : tr`Verifica o ataque, a palhetada e o brilho.`,
    'Guitarra distorcida': () => band < 4 ? tr`Verifica a acumulação de corpo e a proximidade com o baixo.` : tr`Verifica a agressividade e as ressonâncias da distorção.`,
    Voz: () => band < 4 ? tr`Verifica a proximidade e a ressonância vocal.` : tr`Verifica a presença e a sibilância.`,
    Sintetizador: () => band < 4 ? tr`Verifica camadas que ocupam o espaço do baixo e das guitarras.` : tr`Verifica ressonâncias e o brilho dos osciladores.`,
    Outros: () => tr`Ouve esta pista isolada e no contexto da mistura.`,
  };
  return { center, q, advice: (advice[cat] || advice.Outros)() };
}

export function eqTrials(rows, master) {
  return rows.filter(z => z.valid && z.state !== 'ok').sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)).slice(0, 4).map(z => {
    const g = stemGuidance('Outros', z.i), gain = z.state === 'high' ? tr`−0,5 a −1,5` : tr`+0,5 a +1`, [lo, hi] = BANDS[z.i];
    const how = z.state === 'high' ? tr`Prefere um corte largo e pequeno; EQ dinâmica se o excesso for intermitente.` : tr`Confirma que a falta não vem do arranjo ou da referência antes de reforçar.`;
    return {
      band: z.i, delta: z.delta, title: `${lo}–${hi} Hz`,
      text: master
        ? tr`EQ corretiva: ${g.center} Hz, Q ~${f1(g.q)}, ganho inicial ${gain} dB. ${how} Compara em bypass ao mesmo volume.`
        : tr`Revê as pistas que ocupam ${lo}–${hi} Hz: primeiro volumes, depois EQ localizada. Não copies o desvio como ganho de EQ.`,
    };
  });
}

// a: bandAnalysis da mistura (com .dynamics); r: measure(); rows: comparison(); cfg: definições de dinâmica.
export function stageGuidance(a, r, rows, cfg, master) {
  const out = [], P = (l, t, d, fix = '') => out.push({ l, t, d, fix });
  const d = a.dynamics, trials = eqTrials(rows, master);
  if (r.clips > 0) P('bad', tr`Há clipping digital`, tr`${r.clips} zonas com 3 ou mais amostras seguidas no máximo.`, tr`Encontra o bus ou plugin que satura e deixa margem antes do master.`);
  if (master) {
    P(trials.length ? 'warn' : 'ok', tr`Master: prioridade à EQ corretiva`, trials.length ? tr`Os desvios tonais abaixo são ensaios pequenos, por ordem de prioridade, não correções automáticas.` : tr`Sem desvios fora dos limites configurados. Não apliques EQ só para mudar a curva.`, tr`Se tiveres acesso à mistura, corrige nas pistas em vez de no master.`);
    for (const t of trials) P('warn', tr`${t.title} · desvio ${sg(t.delta)} dB`, t.text, tr`Confirma em várias secções e ao mesmo volume percebido.`);
    P('info', tr`Loudness e entrega`, tr`${f1(r.I)} LUFS, true peak ${sg(r.tp)} dBTP, PLR ${f1(r.plr)} dB.`, tr`Vê o separador Suportes para as exigências de cada destino.`);
  } else {
    const tpRoom = -r.tp;
    P(tpRoom < 3 ? 'warn' : 'ok', tr`Margem para o master`, tr`True peak ${sg(r.tp)} dBTP; sample peak ${sg(r.peak)} dBFS.`, tpRoom < 3 ? tr`Deixa os picos abaixo de cerca de −3 dBTP: baixa o master bus. Isso não recupera transientes já limitados.` : tr`Há margem para o master trabalhar. Mantém-na.`);
    if (r.I > -12) P('warn', tr`A mistura já está muito alta`, tr`${f1(r.I)} LUFS com PLR de ${f1(r.plr)} dB.`, tr`Provavelmente há limiter ou clipper no master bus. Exporta uma versão sem eles para o master; a loudness final decide-se no fim, por suporte.`);
    else P('ok', tr`Loudness da mistura`, tr`${f1(r.I)} LUFS, PLR ${f1(r.plr)} dB, LRA ${f1(r.lra)} LU.`, tr`Não há alvo de loudness para uma mistura. O que conta é a margem e a dinâmica que deixas ao master.`);
    if (d && d.medianCrest !== null && d.medianCrest < cfg.crestLow) P('warn', tr`Revê o controlo de transientes`, tr`Crest mediano de ${f1(d.medianCrest)} dB, abaixo do limiar escolhido (${f1(cfg.crestLow)} dB).`, tr`Revê threshold, ratio, ataque e release dos compressores que achatam transientes. Baixar o fader não recupera dinâmica.`);
    for (const t of trials) P('warn', tr`${t.title} · desvio ${sg(t.delta)} dB`, t.text, tr`Confirma de ouvido; o arranjo pode justificar o desvio.`);
  }
  if (r.st && r.corr < .1) P('warn', tr`Possível problema em mono`, tr`Correlação global de ${f1(r.corr, 2)}; em mono perde ${f1(-r.monoLoss)} dB.`, tr`Ouve a soma mono; verifica efeitos estéreo, delays e polaridade.`);
  if (r.st && r.corrLow < .9) P('warn', tr`Graves com estéreo`, tr`Correlação abaixo de 150 Hz: ${f1(r.corrLow, 2)}.`, tr`Põe kick, baixo e sub no centro; evita wideners e reverbs estéreo nos graves.`);
  return out;
}

export function stemFindings(stems, mix, rows, master) {
  const out = [];
  for (const st of stems) {
    if (Math.abs(st.duration - mix.duration) > .12) out.push({ l: 'warn', t: tr`${st.name}: duração diferente`, d: tr`${f1(st.duration, 1)} s contra ${f1(mix.duration, 1)} s da mistura.`, fix: tr`Exporta os stems com o mesmo início e a mesma duração.` });
    if (st.sr !== mix.sr) out.push({ l: 'warn', t: tr`${st.name}: taxa de amostragem diferente`, d: tr`${st.sr} Hz contra ${mix.sr} Hz.`, fix: '' });
  }
  const dev = rows.filter(z => z.valid && z.state === 'high').sort((a, b) => b.delta - a.delta).slice(0, 4);
  for (const z of dev) {
    const ranked = stems.map(st => ({ st, level: st.absolute[z.i] })).sort((a, b) => b.level - a.level).slice(0, 3), [lo, hi] = BANDS[z.i];
    const list = ranked.map(x => `${x.st.name} (${f1(x.level)} dB)`).join(' · ');
    out.push({
      l: 'warn', t: tr`${bandLabel(z.i)} (${lo}–${hi} Hz) · ${sg(z.delta)} dB face ao alvo`,
      d: tr`Stems com mais energia nesta banda: ${list}. O stem com mais energia não é necessariamente a causa.`,
      fix: ranked.map(({ st }) => {
        const g = stemGuidance(st.category, z.i), pre = master ? tr`se tiveres a mistura, atua nesta pista.` + ' ' : '';
        return `${T(st.category)} — ${st.name}: ${pre}${g.advice} ` + tr`Ensaia ${g.center} Hz, Q ~${f1(g.q)}, −1 a −2 dB.`;
      }).join(' '),
    });
  }
  if (!dev.length) out.push({ l: 'ok', t: tr`Nenhuma banda acima do limite`, d: tr`A mistura não excede os limites superiores configurados.`, fix: tr`Não significa que a mistura esteja terminada.` });
  return out;
}
