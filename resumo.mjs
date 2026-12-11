#!/usr/bin/env node
/**
 * Imprime o resumo markdown da execução no stdout (usado no GitHub Step Summary).
 * Lê dados.json e mostra a situação de cada fonte.
 */
import { readFile } from 'node:fs/promises';

const dados = JSON.parse(await readFile(new URL('./dados.json', import.meta.url), 'utf-8'));
const erros = dados.erros || [];
const falhas = new Set(erros.map((e) => String(e).split(':')[0].trim()));

const grupos = {
  pib: ['pib'], ibcbr: ['ibcbr'],
  desemprego: ['desemprego', 'desempregoEstados'],
  ipca: ['ipca', 'ipcaAreas'],
  selic: ['selic'], dolar: ['dolar'],
  primario: ['primario'], divida: ['divida'],
  transCorrentes: ['transCorrentes'], reservas: ['reservas'],
  pibEstadual: ['pibEstadual'],
};

console.log('Atualizado em **' + (dados.atualizadoEmDisplay || dados.atualizadoEm) + '**.');
console.log('');
console.log('| Fonte | Situação |');
console.log('| --- | --- |');
for (const [k, f] of Object.entries(dados.fontes || {})) {
  const chaves = grupos[k] || [k];
  const falhou = chaves.some((c) => falhas.has(c));
  console.log('| ' + f.nome + ' — ' + f.tabela + ' | ' + (falhou ? '⚠️ falha (último dado bom)' : '✅ ok') + ' |');
}
if (erros.length) {
  console.log('');
  console.log('Falhas: ' + erros.length + '.');
}
