# Painel Macro Brasil

Painel interativo de dados macroeconômicos do Brasil (IBGE e Banco Central), autocontido e atualizado na nuvem.

**Link:** https://lloupp.github.io/painel-macro-brasil/

## Como a atualização funciona

A página se atualiza sozinha pelo **GitHub Actions**, sem depender de nenhum computador ligado:

- **Dias úteis às 9h30 e 15h** (America/Sao_Paulo), com tentativas extras em 10h, 10h30, 15h30 e 16h: a rotina busca IBGE e Banco Central, valida os dados, regenera o `index.html` e o GitHub Pages publica no mesmo link.
- **Manual:** aba *Actions* → *Atualizar Painel Macro Brasil* → *Run workflow*.
- Uma rodada é ignorada quando a última coleta tem menos de **2,5 h** e nenhuma falha, para não sobrecarregar as APIs.
- Se alguma fonte falhar, o painel continua no ar com o **último dado bom** daquela fonte e uma *issue* de aviso é aberta (fechada automaticamente quando a coleta normaliza).
- Se a **validação** reprovar os dados (27 UFs, faixas plausíveis, variações máximas), nada é publicado, o último dado bom é restaurado e uma *issue* é aberta. Um **smoke test no Chrome headless** roda antes da publicação.
- O agendamento pode atrasar alguns minutos em horários de pico do GitHub; o link não muda. Quando uma rodada atrasa, o painel exibe um aviso de **defasagem** no cabeçalho.

## Recursos da página

- Mapa **3D** interativo por estado, com alternância **2D**, filtro por faixa de desemprego, hover e clique.
- Deep links `#uf=SP` e `#tema=inflacao` (combináveis), busca e ordenação da tabela dos 27 estados.
- Bloco **“O que mudou”**, comparação do estado com o Brasil e a região, tendências e glossário.
- Exportação do mapa em **PNG** e dos dados em **CSV**.
- Acessibilidade: navegação por teclado no mapa, `aria-live`, link para pular ao conteúdo e respeito a `prefers-reduced-motion`.
- Cartão social `preview.png` (1200×630) e favicon embutido.

## Verificação e rollback

```bash
node validar.mjs                         # valida dados.json
node --test testes/validacao.test.mjs    # testes do validador
PAINEL_HTML=index.html node testes/smoke.mjs  # smoke test no Chrome
```

Para reverter uma publicação, use `git revert` do commit desejado no repositório e envie para `main`. O histórico do Git é a fonte de verdade; não é necessário manter snapshots dos dados.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `index.html` | Página publicada (gerada; não editar à mão). |
| `painel.src.html` | Fonte da página (layout, gráficos, mapa, JS). |
| `validar.mjs` | Validação de esquema, faixas, UFs e consistência. |
| `resumo.mjs` | Resumo markdown por fonte no GitHub Step Summary. |
| `testes/` | Testes do validador e smoke test via Chrome DevTools Protocol. |
| `preview.png` | Cartão social Open Graph/Twitter (1200×630). |
| `pipeline.js` | Coleta nas APIs oficiais (Node e navegador). |
| `atualizar.mjs` | Coleta, mescla com o último dado bom e grava `dados.json`. |
| `build-single.mjs` | Gera o HTML único, embutindo fontes, pipeline, dados e mapa. |
| `fonts-embedded.css` | Fontes Inter e Space Grotesk em base64. |
| `dados.json` | Último conjunto consolidado. |
| `mapa-br.json` | Malha dos estados (IBGE GeoJSON). |
| `.github/workflows/atualizar.yml` | Agendamento, validação, smoke test e publicação. |
| `.github/dependabot.yml` | Atualização semanal das actions. |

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
