import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validar } from '../validar.mjs';

const dados = JSON.parse(await readFile(new URL('../dados.json', import.meta.url), 'utf-8'));
const agora = Date.parse(dados.atualizadoEm);
const clone = () => structuredClone(dados);
const val = (d, opcoes = {}) => validar(d, { agora, ...opcoes });

test('dados reais passam na validação', () => {
  const r = val(dados);
  assert.deepEqual(r.erros, []);
  assert.equal(r.ok, true);
});

test('exige as 27 UFs', () => {
  const d = clone();
  delete d.estados.AC;
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('UFs ausentes') && e.includes('AC')));
});

test('rejeita UF desconhecida', () => {
  const d = clone();
  d.estados.XX = { ...d.estados.SP, uf: 'XX' };
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('UFs desconhecidas')));
});

test('card divergente do último ponto da série falha', () => {
  const d = clone();
  d.cards.selic.valor = d.series.selic.at(-1).valor + 1;
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('Card selic') && e.includes('diverge')));
});

test('variação absurda em série falha', () => {
  const d = clone();
  d.series.ipca.at(-1).valor = d.series.ipca.at(-2).valor + 30;
  d.cards.ipca.valor = d.series.ipca.at(-1).valor;
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('variação brusca')));
});

test('período fora de ordem falha', () => {
  const d = clone();
  const s = d.series.desemprego;
  [s[0], s[1]] = [s[1], s[0]];
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('fora de ordem')));
});

test('data no futuro falha', () => {
  const d = clone();
  d.atualizadoEm = new Date(agora + 3 * 86400000).toISOString();
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('futuro')));
});

test('dados antigos geram aviso, não erro', () => {
  const d = clone();
  const r = validar(d, { agora: agora + 10 * 86400000, maxIdadeDias: 7 });
  assert.equal(r.ok, true);
  assert.ok(r.avisos.some((a) => a.includes('dias')));
});

test('estado sem código de 2 dígitos falha', () => {
  const d = clone();
  d.estados.SP.codigo = '35a';
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('codigo')));
});

test('IPCA de área com valor implausível falha', () => {
  const d = clone();
  const area = Object.keys(d.ipcaAreas)[0];
  d.ipcaAreas[area][0].valor = 999;
  const r = val(d);
  assert.equal(r.ok, false);
  assert.ok(r.erros.some((e) => e.includes('IPCA da área ' + area)));
});

test('root inválido não quebra o validador', () => {
  const r = validar(null, { agora });
  assert.equal(r.ok, false);
  assert.ok(r.erros.length >= 1);
});
