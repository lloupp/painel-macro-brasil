#!/usr/bin/env node
/**
 * Valida dados.json do Painel Macro Brasil antes de publicar.
 *
 * Uso:
 *   node validar.mjs                 # valida ./dados.json
 *   node validar.mjs outro.json      # valida outro arquivo
 *   node validar.mjs --json          # saída JSON (para scripts)
 *   node validar.mjs --max-idade-dias=7
 *
 * Sai com código 1 quando encontra erro. Avisos não interrompem a publicação.
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const CARDS = ['pib', 'ibcbr', 'desemprego', 'ipca', 'selic', 'dolar'];

// faixas plausíveis por série (min, max, variação máxima entre pontos consecutivos)
const SERIES_REGRAS = {
  pib: { min: -20, max: 20, delta: 8, nome: 'PIB (t/t-1)' },
  ibcbr: { min: -30, max: 30, delta: 8, nome: 'IBC-Br' },
  desemprego: { min: 0, max: 40, delta: 3, nome: 'Desemprego' },
  ipca: { min: -10, max: 60, delta: 5, nome: 'IPCA 12m' },
  selic: { min: 0, max: 60, delta: 5, nome: 'Selic' },
  dolar: { min: 0.5, max: 20, delta: 2, nome: 'Dólar PTAX' },
  primario: { min: -30, max: 30, delta: 6, nome: 'Resultado primário' },
  divida: { min: 0, max: 200, delta: 6, nome: 'Dívida bruta' },
  transCorrentes: { min: -30, max: 30, delta: 6, nome: 'Transações correntes' },
  reservas: { min: 1000, max: 2000000, delta: 150000, nome: 'Reservas internacionais' },
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;

function fmtPct(v) {
  return isNum(v) ? String(v).replace('.', ',') : String(v);
}

export function validar(dados, opcoes = {}) {
  const erros = [];
  const avisos = [];
  const maxIdadeDias = Number.isFinite(opcoes.maxIdadeDias) ? opcoes.maxIdadeDias : 7;
  const agora = Number.isFinite(opcoes.agora) ? opcoes.agora : Date.now();

  const erro = (m) => erros.push(m);
  const aviso = (m) => avisos.push(m);

  if (!isObj(dados)) {
    return { ok: false, erros: ['dados.json não é um objeto JSON.'], avisos: [] };
  }

  // ---------- campos de topo ----------
  for (const campo of ['atualizadoEm', 'atualizadoEmDisplay', 'erros', 'fontes', 'cards', 'series', 'estados', 'brasil']) {
    if (!(campo in dados)) erro('Campo obrigatório ausente: ' + campo + '.');
  }
  if (!Array.isArray(dados.erros)) erro('"erros" deve ser uma lista.');
  else if (dados.erros.some((e) => typeof e !== 'string')) erro('"erros" deve conter apenas textos.');

  const tAtual = Date.parse(dados.atualizadoEm);
  if (!Number.isFinite(tAtual)) {
    erro('"atualizadoEm" não é uma data válida: ' + JSON.stringify(dados.atualizadoEm) + '.');
  } else {
    const idadeDias = (agora - tAtual) / 86400000;
    if (idadeDias > maxIdadeDias) {
      aviso('Dados com ' + idadeDias.toFixed(1) + ' dias (limite de ' + maxIdadeDias + ').');
    }
    if (idadeDias < -0.25) erro('"atualizadoEm" está no futuro: ' + dados.atualizadoEm + '.');
  }
  if (!isStr(dados.atualizadoEmDisplay)) erro('"atualizadoEmDisplay" ausente ou vazio.');

  // ---------- fontes ----------
  if (!isObj(dados.fontes)) erro('"fontes" deve ser um objeto.');
  else {
    for (const k of ['pib', 'desemprego', 'ipca', 'selic', 'dolar']) {
      if (!isObj(dados.fontes[k])) { erro('Fonte ausente: ' + k + '.'); continue; }
      if (!isStr(dados.fontes[k].nome)) erro('Fonte ' + k + ' sem "nome".');
      if (!isStr(dados.fontes[k].tabela)) erro('Fonte ' + k + ' sem "tabela".');
    }
  }

  // ---------- séries ----------
  const ultimos = {};
  if (!isObj(dados.series)) erro('"series" deve ser um objeto.');
  else {
    for (const [k, serie] of Object.entries(dados.series)) {
      if (!Array.isArray(serie) || serie.length === 0) {
        erro('Série "' + k + '" vazia ou inválida.');
        continue;
      }
      const regra = SERIES_REGRAS[k];
      if (!regra) aviso('Série desconhecida: "' + k + '" (validada apenas a estrutura).');

      let anterior = null;
      for (let i = 0; i < serie.length; i++) {
        const p = serie[i];
        const onde = 'série "' + k + '" posição ' + i;
        if (!isObj(p)) { erro(onde + ': ponto inválido.'); continue; }
        if (!isStr(String(p.p || ''))) erro(onde + ': "p" ausente.');
        if (!isStr(p.label)) erro(onde + ': "label" ausente.');
        if (!isNum(p.valor)) { erro(onde + ': "valor" não numérico (' + JSON.stringify(p.valor) + ').'); continue; }
        if (regra) {
          if (p.valor < regra.min || p.valor > regra.max) {
            erro(onde + ': ' + regra.nome + ' fora da faixa plausível (' + regra.min + ' a ' + regra.max + '): ' + p.valor + '.');
          }
          if (anterior !== null && Math.abs(p.valor - anterior) > regra.delta) {
            erro(onde + ': variação brusca de ' + fmtPct(anterior) + ' para ' + fmtPct(p.valor) + ' (' + regra.nome + ').');
          }
        }
        anterior = p.valor;
        if (i > 0 && String(serie[i - 1].p) >= String(p.p)) {
          erro(onde + ': período fora de ordem (' + serie[i - 1].p + ' → ' + p.p + ').');
        }
      }
      ultimos[k] = serie[serie.length - 1];
    }
  }

  // ---------- cards ----------
  if (!isObj(dados.cards)) erro('"cards" deve ser um objeto.');
  else {
    for (const k of CARDS) {
      const c = dados.cards[k];
      if (!isObj(c)) { erro('Card ausente: ' + k + '.'); continue; }
      if (!isNum(c.valor)) erro('Card ' + k + ' com "valor" não numérico.');
      if (!isStr(c.periodo)) erro('Card ' + k + ' sem "periodo".');
      const regra = SERIES_REGRAS[k];
      if (regra && isNum(c.valor) && (c.valor < regra.min || c.valor > regra.max)) {
        erro('Card ' + k + ' fora da faixa plausível: ' + c.valor + '.');
      }
      const u = ultimos[k];
      if (u && isNum(c.valor) && isNum(u.valor) && Math.abs(c.valor - u.valor) > 1e-6) {
        erro('Card ' + k + ' (' + c.valor + ') diverge do último ponto da série (' + u.valor + ').');
      }
    }
  }

  // ---------- estados ----------
  if (!isObj(dados.estados)) erro('"estados" deve ser um objeto.');
  else {
    const chaves = Object.keys(dados.estados);
    const faltando = UFS.filter((uf) => !chaves.includes(uf));
    const sobrando = chaves.filter((uf) => UFS.indexOf(uf) < 0);
    if (faltando.length) erro('UFs ausentes: ' + faltando.join(', ') + '.');
    if (sobrando.length) erro('UFs desconhecidas: ' + sobrando.join(', ') + '.');
    if (chaves.length !== 27) erro('Esperadas 27 UFs, encontradas ' + chaves.length + '.');

    for (const uf of chaves) {
      const e = dados.estados[uf];
      const onde = 'estado ' + uf;
      if (!isObj(e)) { erro(onde + ': objeto inválido.'); continue; }
      if (e.uf !== uf) erro(onde + ': campo "uf" (' + e.uf + ') não coincide com a chave.');
      if (!isStr(e.nome)) erro(onde + ': "nome" ausente.');
      if (!/^\d{2}$/.test(String(e.codigo || ''))) erro(onde + ': "codigo" deve ter 2 dígitos.');
      if (e.desemprego !== null && !isNum(e.desemprego)) erro(onde + ': "desemprego" não numérico.');
      if (isNum(e.desemprego) && (e.desemprego < 0 || e.desemprego > 40)) erro(onde + ': desemprego fora da faixa: ' + e.desemprego + '.');
      if (isNum(e.desemprego) && !isStr(e.desempregoPeriodo)) erro(onde + ': desemprego sem período.');
      if (e.pib !== null && !isNum(e.pib)) erro(onde + ': "pib" não numérico.');
      if (isNum(e.pib) && e.pib <= 0) erro(onde + ': PIB deve ser positivo.');
      if (e.desempregoSerie !== undefined && e.desempregoSerie !== null) {
        if (!Array.isArray(e.desempregoSerie) || e.desempregoSerie.length < 4) {
          erro(onde + ': série de desemprego curta demais.');
        } else {
          let ant = null;
          for (let i = 0; i < e.desempregoSerie.length; i++) {
            const p = e.desempregoSerie[i];
            if (!isObj(p) || !isNum(p.valor)) { erro(onde + ': ponto inválido na série de desemprego (posição ' + i + ').'); continue; }
            if (p.valor < 0 || p.valor > 40) erro(onde + ': desemprego fora da faixa na série (' + p.valor + ').');
            // séries estaduais da PNAD têm oscilações maiores que a nacional
            if (ant !== null && Math.abs(p.valor - ant) > 6) erro(onde + ': variação brusca na série de desemprego (' + ant + ' → ' + p.valor + ').');
            if (i > 0 && String(e.desempregoSerie[i - 1].p) >= String(p.p)) erro(onde + ': série de desemprego fora de ordem.');
            ant = p.valor;
          }
        }
      }
    }
  }

  // ---------- brasil ----------
  if (!isObj(dados.brasil)) erro('"brasil" deve ser um objeto.');
  else {
    const b = dados.brasil;
    if (b.desempregoTrimestral !== undefined && b.desempregoTrimestral !== null) {
      if (!isObj(b.desempregoTrimestral) || !isNum(b.desempregoTrimestral.valor)) {
        erro('"brasil.desempregoTrimestral" inválido.');
      } else if (b.desempregoTrimestral.valor < 0 || b.desempregoTrimestral.valor > 40) {
        erro('"brasil.desempregoTrimestral" fora da faixa.');
      }
    }
    if (b.pibTotal !== null && !isNum(b.pibTotal)) erro('"brasil.pibTotal" não numérico.');
    if (isNum(b.pibTotal) && b.pibTotal <= 0) erro('"brasil.pibTotal" deve ser positivo.');
  }

  // ---------- IPCA por área ----------
  if (dados.ipcaAreas !== undefined) {
    if (!isObj(dados.ipcaAreas)) erro('"ipcaAreas" deve ser um objeto.');
    else {
      for (const [area, serie] of Object.entries(dados.ipcaAreas)) {
        if (!Array.isArray(serie) || serie.length < 4) { erro('IPCA da área ' + area + ': série curta ou inválida.'); continue; }
        for (let i = 0; i < serie.length; i++) {
          const p = serie[i];
          if (!isObj(p) || !isNum(p.valor)) { erro('IPCA da área ' + area + ': ponto inválido (posição ' + i + ').'); continue; }
          if (p.valor < -10 || p.valor > 60) erro('IPCA da área ' + area + ': valor fora da faixa (' + p.valor + ').');
          if (i > 0 && String(serie[i - 1].p) >= String(p.p)) erro('IPCA da área ' + area + ': série fora de ordem.');
        }
      }
    }
  }

  // ---------- próximos eventos ----------
  if (dados.proximas !== undefined) {
    if (!Array.isArray(dados.proximas)) erro('"proximas" deve ser uma lista.');
    else {
      for (let i = 0; i < dados.proximas.length; i++) {
        const ev = dados.proximas[i];
        if (!isObj(ev) || !/^\d{4}-\d{2}-\d{2}$/.test(String(ev.data || '')) || !isStr(ev.indicador)) {
          erro('Evento futuro inválido na posição ' + i + '.');
        }
      }
    }
  }

  return { ok: erros.length === 0, erros, avisos };
}

async function executarCLI() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const maxArg = args.find((a) => a.startsWith('--max-idade-dias='));
  const maxIdadeDias = maxArg ? Number(maxArg.split('=')[1]) : 7;
  const arquivoArg = args.find((a) => !a.startsWith('--'));
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const arquivo = resolve(arquivoArg || join(__dirname, 'dados.json'));

  if (!existsSync(arquivo)) {
    console.error('Arquivo não encontrado: ' + arquivo);
    process.exit(1);
  }

  let dados;
  try {
    dados = JSON.parse(await readFile(arquivo, 'utf-8'));
  } catch (e) {
    console.error('JSON inválido em ' + arquivo + ': ' + e.message);
    process.exit(1);
  }

  const r = validar(dados, { maxIdadeDias });

  if (json) {
    console.log(JSON.stringify({ arquivo, ...r }, null, 2));
  } else {
    console.log('Validando ' + arquivo + '…');
    r.avisos.forEach((a) => console.log('  aviso: ' + a));
    if (r.ok) {
      console.log('OK — dados consistentes (' + (dados.atualizadoEmDisplay || dados.atualizadoEm) + ').');
      if (r.avisos.length) console.log(r.avisos.length + ' aviso(s), nenhum erro.');
    } else {
      r.erros.forEach((e) => console.error('  ERRO: ' + e));
      console.error('Falha na validação: ' + r.erros.length + ' erro(s).');
    }
  }

  process.exit(r.ok ? 0 : 1);
}

const executadoDireto = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (executadoDireto) await executarCLI();
