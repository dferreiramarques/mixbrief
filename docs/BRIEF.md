# brief.json — `mastering-brief/1`

O ficheiro que o Mixbrief exporta no separador **Direção** e que o plugin de master vai carregar. JSON em UTF-8; números em dB, LUFS, Hz e segundos. Gerado por [`src/core/brief.js`](../src/core/brief.js); as regras dos eixos estão em [`src/core/direction.js`](../src/core/direction.js).

## Princípios

- **`direction` é a intenção; `targets` e `destinations` são os números.** Um plugin pode usar só os números.
- **O som é igual em todos os destinos.** `targets` descreve o master criativo; `destinations` só muda o estágio final (alvo, teto, limiter, dither).
- **`chain` é sugestão, não ordem.** Ponto de partida para os parâmetros do plugin.
- Campos desconhecidos ignoram-se. Uma versão `mastering-brief/2` só sai se algum campo mudar de significado.

## Campos

| Campo | Tipo | Significado |
|---|---|---|
| `schema` | `"mastering-brief/1"` | Obrigatório. |
| `generator` | `{name, version}` | Quem gerou. |
| `created` | ISO 8601 | Data. |
| `source` | objeto | A mistura analisada: `file`, `stage` (`mix` ou `master`), `sample_rate`, `channels`, `duration_s`, `lufs_i`, `tp`, `peak`, `plr`, `lra`. |
| `reference` | objeto ou `null` | `file`, `lufs_i`, `tp`, `plr`. |
| `context` | objeto | `family` (`pop-rock`, `electronica`, `acustico`), `profile`, `direction_source` (`neutral`, `reference`, `manual`, `brief`). |
| `direction` | objeto | Cinco eixos de −1 a +1, passos de 0,05; 0 = o habitual da família. |
| `targets` | objeto | Alvos do master criativo (abaixo). |
| `destinations` | objeto | Estágio final por destino (abaixo). |
| `mix_fixes` | lista | O que corrigir na mistura antes do master: `issue`, `fix`, opcionais `detail`, `t` [início, fim] s, `hz` [baixo, alto]. |
| `chain` | objeto | Sugestão de parâmetros (abaixo). |
| `notes` | lista de texto | Conflitos e avisos da direção. |

### `direction`

| Eixo | −1 | +1 | Efeito nos alvos |
|---|---|---|---|
| `brightness` | escuro | brilhante | inclinação = família + 1,5 dB/oct × eixo |
| `density` | dinâmico | denso | PLR alvo = PLR da família − 3 × eixo (±1,5); LRA − 2 × eixo |
| `width` | íntimo | largo | lados face ao centro = −11 + 3 × eixo dB; mono abaixo de 150 − 40 × eixo Hz |
| `colour` | limpo | vintage | drive de fita = 3 + 3 × eixo dB (mín. 0); acima de 0, shelf de −1,5 × eixo dB a 12 kHz |
| `loudness` | natural | alto | CD −12 + 3 × eixo, vinil −16 + 2 × eixo, cassete −15 + 2 × eixo LUFS; streaming fica na plataforma |

PLR e LRA habituais por família: pop e rock 9,5 dB / 5–9 LU; eletrónica 8 dB / 4–7 LU; acústico 13 dB / 7–13 LU.

### `targets`

| Campo | Significado |
|---|---|
| `tilt_db_per_oct` | Inclinação espectral alvo, 100 Hz–10 kHz. |
| `tone` | `[{hz, db}]` em 40, 80, 160, 315, 630, 1250, 2500, 5000, 10000, 14000 Hz: o EQ do master, metade da diferença entre alvo e mistura, limitado a ±3 dB, em passos de 0,5. |
| `plr_db` | [mín, máx] do PLR do master. |
| `lra_lu` | [mín, máx] do LRA. |
| `side_db` | Energia lateral alvo face à central (150 Hz–10 kHz). |
| `low_mono_hz` | Graves em mono abaixo desta frequência. |
| `preserve_block_contrast` | O master não deve achatar o contraste entre blocos de 10 s. |

### `destinations`

| Destino | Campos |
|---|---|
| `streaming` | `platform_lufs`, `lufs`, `tp` (−1, ou −2 se a plataforma for mais alta do que −14), `limiter: true` |
| `cd` | `lufs`, `tp` −1, `limiter: true`, `sample_rate` 44100, `bits` 16, `dither` `"tpdf"` |
| `vinyl` | `lufs`, `peak_dbfs` −4, `limiter: false`, `low_mono_hz` (≥ 150), `format` (`12_33`, `12_45`, `7_45`) |
| `cassette` | `lufs`, `peak_dbfs` −3, `limiter: true`, `tape` (`I`, `II`, `IV`), `vu_ref_dbfs` |

### `chain`

`hpf_hz`, `eq` [`{hz, db, q}`] (os pontos de `tone` diferentes de 0), `hf_shelf` `{hz, db}` ou `null`, `tape_drive_db`, `comp` `{ratio, attack_ms, release_ms, gr_db}`, `side_gain_db`, `low_mono_hz`.

## Leitura

O Mixbrief lê um brief em **Direção → Abrir brief**: repõe os eixos, a família e o perfil. Rejeita JSON inválido, outro `schema` ou uma versão maior diferente de 1.
