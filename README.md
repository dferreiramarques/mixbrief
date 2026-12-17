# Mixbrief

Análise de misturas e masters no browser. Junta o **MAPP** (diagnóstico da mistura) e o **pre-master** (regras por suporte) numa só ferramenta: o que corrigir na mistura, o tom face a uma referência, e o que cassete, CD, streaming e vinil vão exigir do master.

Fases 1 e 2 da convergência descrita em `MASTERING-CONVERGENCIA.md`: fusão das duas ferramentas e direção artística do master, exportada num `brief.json` que o plugin para o DAW vai carregar. Formato em [docs/BRIEF.md](docs/BRIEF.md).

Tudo corre localmente: sem servidor, sem contas, sem uploads.

**Usar online:** https://dferreiramarques.github.io/mixbrief/

## Usar

```
npm install
npm run build
```

Abre `dist/index.html` no Chrome ou no Edge (duplo clique serve). Carrega a mistura ou o master; a referência e os stems são opcionais. Escolhe se o ficheiro é uma **mistura sem master** ou um **master**.

## O que faz

| Separador | Conteúdo | Origem |
|---|---|---|
| Resumo | Prioridades, medições (LUFS, true peak, PLR, LRA, crest, correlação) e estado por suporte | novo |
| Direção | Cinco eixos (brilho, densidade, largura, cor, loudness) em potenciómetros; alvos, conflitos, EQ do master, destinos; exporta e abre o `brief.json` | novo |
| Tom | Espectro face à referência ou à curva da família; desvio por banda; preset ZL Equalizer 2 (estático ou dinâmico) | MAPP + pre-master |
| No tempo | Blocos de 10 s, contraste entre blocos, excessos persistentes (análise fina 250/750 ms) | MAPP |
| Stems | Categoria por stem e experiências de EQ por instrumento | MAPP |
| Suportes | Cassete, CD, streaming/MP3 e vinil: regras, timeline, cadeia no DAW; num master, gera e exporta a versão para cada suporte | pre-master |
| Relatório | Texto, JSON (`mixbrief-report/1`) e PDF | MAPP + pre-master |

**Línguas:** português, inglês e francês (seletor no topo; por defeito, a língua do browser). Os números seguem a língua (vírgula decimal em pt e fr). O relatório, o PDF e o `brief.json` saem na língua escolhida; as chaves do JSON não mudam.

**Novidade da fusão:** numa *mistura sem master*, cada suporte avalia um **master projetado**: a mistura levada ao alvo do suporte (cassete −15, CD −12, streaming conforme a plataforma, vinil −16 LUFS sem limiter) com o teto do suporte. Mostra quanta limitação a mistura vai precisar e o que cada suporte vai sofrer, enquanto ainda se pode mudar a mistura. O MAPP passa também a medir loudness e true peak.

## Estrutura

```
src/core/      análise sem DOM (corre no browser e no Node)
  audio.js       WAV ler/escrever, sinal de exemplo
  dsp.js         biquads, FFT, quantis
  loudness.js    BS.1770, LRA, true peak 4×
  measure.js     medição técnica do ficheiro inteiro
  tonal.js       balanço por 9 bandas, comparação com referência/modelo
  timeline.js    blocos de 10 s e contrastes
  fine.js        análise fina e excessos persistentes
  zl.js          preset ZL Equalizer 2 (formato 1.4.1)
  media.js       regras por suporte e projeção do master
  advice.js      recomendações para a mistura e stems
  direction.js   eixos de direção, proposta a partir da referência, alvos e conflitos
  brief.js       brief.json (mastering-brief/1): gerar e ler
  report.js      relatório JSON e texto
  i18n.js        tr`…` / T(): o texto português é a chave; língua ativa e separador decimal
src/i18n/      dicionários en.js e fr.js
src/ui/        interface, gráficos SVG, PDF; i18n-dom.js traduz o HTML estático
scripts/i18n-keys.mjs  extrai as chaves e lista as que faltam em en/fr
scripts/build.mjs  junta tudo em dist/index.html (um só ficheiro)
vendor/lame.min.js  codificador MP3 (lamejs, LGPL-3.0)
vendor/valve-console.*  design system Valve Console (do PodcastStudio)
test/          testes do núcleo
```

## Testes

```
npm test
```

Comparam loudness, LRA e true peak com o filtro `ebur128` do ffmpeg (tolerâncias: 0,1 LU, 0,3 LU, 0,3 dB) e correm o pipeline completo nas duas fases e nos quatro suportes. O teste de traduções falha se faltar uma chave em en ou fr, se sobrar alguma ou se os marcadores `{n}` não baterem; `node scripts/i18n-keys.mjs` mostra quais. Sem ffmpeg no PATH, os testes de comparação são saltados.

## Limites

Recomendações heurísticas para orientar experiências, não correções automáticas. As versões por suporte aplicam só filtros e ganho, sem limiter. O preset dinâmico do ZL usa um threshold absoluto aproximado; confirma-o ao mesmo ganho de entrada. Confirma sempre de ouvido.

Fontes do formato ZL: [manual](https://zl-audio.github.io/plugins/zlequalizer2/manual/), [JSON 1.4.1](https://github.com/ZL-Audio/ZLEqualizer/blob/1.4.1/source/panel/preset_browser/preset_json.cpp), [parâmetros 1.4.1](https://github.com/ZL-Audio/ZLEqualizer/blob/1.4.1/source/zlp/zlp_definitions.hpp).

## Licença

MIT. O codificador MP3 incluído (`vendor/lame.min.js`, lamejs) é LGPL-3.0.
