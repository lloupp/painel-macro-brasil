#!/usr/bin/env node
/**
 * Gera o arquivo único e autocontido do Painel Macro Brasil.
 * Embute: fontes (base64), pipeline.js, dados.json e mapa-br.json.
 * Saídas locais: painel-macro-brasil.html (entrega) e deploy/index.html (GitHub Pages).
 * Na nuvem: PAINEL_SRC=painel.src.html PAINEL_OUT=index.html (GitHub Actions).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.PAINEL_SRC || 'index.html';
const OUT = process.env.PAINEL_OUT || 'painel-macro-brasil.html';

const html = await readFile(join(__dirname, SRC), 'utf-8');
const pipeline = await readFile(join(__dirname, 'pipeline.js'), 'utf-8');
const dados = await readFile(join(__dirname, 'dados.json'), 'utf-8');
const mapa = await readFile(join(__dirname, 'mapa-br.json'), 'utf-8');
const fonts = await readFile(join(__dirname, 'fonts-embedded.css'), 'utf-8');

const esc = (json) => json.replace(/<\//g, '<\\/');

if (!html.includes('<!-- FONTS:EMBED -->')) throw new Error('marcador de fontes ausente no index.html');
if (!html.includes('<script src="pipeline.js"></script>')) throw new Error('tag do pipeline ausente no index.html');

const inlinePipeline = '<script>\n' + pipeline + '\n</script>';
const inlineData = '<script>\nwindow.__PAINEL_DADOS__ = ' + esc(dados) + ';\nwindow.__PAINEL_MAPA__ = ' + esc(mapa) + ';\n</script>';

let out = html.replace('<!-- FONTS:EMBED -->', '<style>\n' + fonts + '\n</style>');
out = out.replace('<script src="pipeline.js"></script>', inlinePipeline + '\n' + inlineData);

// garantias de autocontenção
if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(out)) throw new Error('referência externa de fonte sobrou');
if (/<script\s+src=/i.test(out)) throw new Error('script externo sobrou');
if (!out.includes('window.__PAINEL_DADOS__')) throw new Error('dados não foram embutidos');

await writeFile(join(__dirname, OUT), out, 'utf-8');

const deployDir = join(__dirname, 'deploy');
if (existsSync(deployDir) && OUT !== 'index.html') {
  await writeFile(join(deployDir, 'index.html'), out, 'utf-8');
  console.log('deploy/index.html atualizado');
}

console.log('Gerado ' + OUT + ' (' + Math.round(Buffer.byteLength(out) / 1024) + ' KB)');
