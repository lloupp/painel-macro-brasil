# Painel Macro Brasil

Painel interativo de dados macroeconômicos do Brasil (IBGE e Banco Central), autocontido e atualizado na nuvem.

**Link:** https://lloupp.github.io/painel-macro-brasil/

## Como a atualização funciona

A página se atualiza sozinha pelo **GitHub Actions**, sem depender de nenhum computador ligado:

- **Dias úteis às 9h30 e 15h** (America/Sao_Paulo): a rotina busca IBGE e Banco Central, regenera o `index.html` e o GitHub Pages publica no mesmo link.
- **Manual:** aba *Actions* → *Atualizar Painel Macro Brasil* → *Run workflow*.
- Se alguma fonte falhar, o painel continua no ar com o **último dado bom** daquela fonte e uma *issue* de aviso é aberta (fechada automaticamente quando a coleta normaliza).
- O agendamento pode atrasar alguns minutos em horários de pico do GitHub; o link não muda.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `index.html` | Página publicada (gerada; não editar à mão). |
| `painel.src.html` | Fonte da página (layout, gráficos, mapa, JS). |
| `pipeline.js` | Coleta nas APIs oficiais (Node e navegador). |
| `atualizar.mjs` | Coleta, mescla com o último dado bom e grava `dados.json`. |
| `build-single.mjs` | Gera o HTML único, embutindo fontes, pipeline, dados e mapa. |
| `fonts-embedded.css` | Fontes Inter e Space Grotesk em base64. |
| `dados.json` | Último conjunto consolidado. |
| `mapa-br.json` | Malha dos estados (IBGE GeoJSON). |
| `.github/workflows/atualizar.yml` | Agendamento e publicação na nuvem. |

## Fontes

- **IBGE SIDRA** — PIB (t. 5932), desemprego/PNAD (t. 6381 e 4099), IPCA (t. 1737 e 7060), PIB estadual (t. 5938).
- **IBGE Serviço de Dados** — calendário de divulgações e malha dos estados.
- **Banco Central SGS** — Selic (432), dólar PTAX (1), IBC-Br (24364), primário (5793), dívida bruta (13762), transações correntes (23079), reservas (13621).
- **Banco Central** — calendário do Copom e Relatório Focus.

## Observações

- "Dias úteis" = segunda a sexta; feriados nacionais não são pulados pelo cron.
- As reuniões do Copom de 2027 estão fixas no código (a API de calendário do BCB bloqueia o ambiente).
- O IBGE não mede IPCA em 11 estados; nesses casos o painel mostra o valor nacional com a etiqueta "Nacional" e uma nota.
- Editar `index.html` diretamente não adianta: ele é sobrescrito a cada atualização. Alterações de layout vão em `painel.src.html`.
