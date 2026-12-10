#!/usr/bin/env node
/**
 * Atualiza dados.json para o Painel Macro Brasil.
 * Usa pipeline.js (coleta compartilhada com o navegador), mantém o último dado bom
 * quando alguma fonte falha e sai com 1 se houver falhas (para avisar).
 */
import { createRequire } from 'node:module';
import { writeFile, rename, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { coletarDados, mergeDados } = require('./pipeline.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, 'dados.json');
const TMP = join(__dirname, 'dados.json.tmp');
const LOG = join(__dirname, 'atualizacao.log');

function log(m) { console.log(`[${new Date().toISOString()}] ${m}`); }

try {
  const anterior = existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf-8')) : null;
  const fresh = await coletarDados();
  const dados = mergeDados(anterior, fresh);

  await writeFile(TMP, JSON.stringify(dados), 'utf-8');
  await rename(TMP, OUT);

  await writeFile(LOG, `[${new Date().toISOString()}] ${dados.erros.length ? 'atualizado com ' + dados.erros.length + ' falha(s)' : 'atualizado com sucesso'}\n${dados.erros.map((e) => '  - ' + e).join('\n')}\n`, 'utf-8');

  if (dados.erros.length) {
    console.error('FALHAS (mantido último dado bom):\n' + dados.erros.map((e) => '  - ' + e).join('\n'));
    process.exitCode = 1;
  } else {
    log('dados.json atualizado com sucesso');
  }
} catch (e) {
  console.error('Erro fatal na atualização: ' + e.message);
  process.exitCode = 1;
}
