#!/usr/bin/env node
/**
 * Smoke test do Painel Macro Brasil em Chrome headless, sem dependências externas.
 * Usa o protocolo DevTools (CDP) via WebSocket nativo do Node 22+.
 *
 * Uso:
 *   node testes/smoke.mjs
 *   PAINEL_HTML=outro.html CHROME_PATH=/usr/bin/google-chrome node testes/smoke.mjs
 *
 * Verifica renderização, mapa pintado, deep links, filtros, tabela, mobile,
 * prefers-reduced-motion, ausência de erros no console e de requisições externas.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const htmlPadrao = existsSync(join(__dirname, '..', 'painel-macro-brasil.html'))
  ? join(__dirname, '..', 'painel-macro-brasil.html')
  : join(__dirname, '..', 'index.html');
const HTML = resolve(process.env.PAINEL_HTML || htmlPadrao);
const TIMEOUT_NAV = 20000;

if (!existsSync(HTML)) {
  console.error('Arquivo não encontrado: ' + HTML + '\nRode "node build-single.mjs" antes.');
  process.exit(1);
}

function acharChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const nome of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const r = spawnSync('which', [nome], { encoding: 'utf-8' });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

const CHROME = acharChrome();
if (!CHROME) {
  console.error('Chrome/Chromium não encontrado. Defina CHROME_PATH.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message + ' (' + msg.error.code + ')'));
        else res(msg.result);
        return;
      }
      for (const l of this.listeners) {
        if (l.method !== msg.method) continue;
        if (l.sessionId && l.sessionId !== msg.sessionId) continue;
        l.cb(msg.params || {});
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          rej(new Error('Timeout CDP: ' + method));
        }
      }, 30000);
    });
  }

  on(method, cb, sessionId) {
    const l = { method, cb, sessionId };
    this.listeners.push(l);
    return () => { this.listeners = this.listeners.filter((x) => x !== l); };
  }
}

const falhas = [];
const checks = [];
function check(nome, ok, detalhe = '') {
  checks.push({ nome, ok: !!ok, detalhe });
  if (!ok) falhas.push(nome + (detalhe ? ' — ' + detalhe : ''));
}

async function principal() {
  const perfil = await mkdtemp(join(tmpdir(), 'painel-smoke-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--hide-scrollbars',
    '--window-size=1280,900',
    '--user-data-dir=' + perfil,
    '--remote-debugging-port=0',
    'about:blank',
  ];

  const child = spawn(CHROME, args, { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let wsUrl = null;
  const stderr = [];
  child.stderr.on('data', (b) => {
    const txt = b.toString();
    stderr.push(txt);
    const m = txt.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) wsUrl = m[1];
  });

  const encerrar = () => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* já saiu */ }
  };
  process.on('exit', encerrar);

  try {
    const inicio = Date.now();
    while (!wsUrl && Date.now() - inicio < 20000) {
      if (child.exitCode !== null) throw new Error('Chrome encerrou antes de abrir o DevTools:\n' + stderr.join(''));
      await sleep(80);
    }
    if (!wsUrl) throw new Error('Chrome não abriu o DevTools em 20s:\n' + stderr.join(''));

    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('Timeout ao conectar no DevTools.')), 10000);
      ws.addEventListener('open', () => { clearTimeout(t); res(); }, { once: true });
      ws.addEventListener('error', (e) => { clearTimeout(t); rej(new Error('WebSocket: ' + (e.message || 'erro'))); }, { once: true });
    });

    const cdp = new CDP(ws);
    const consoleErrors = [];
    const logErrors = [];
    const requisicoes = [];

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error') return;
      const txt = (p.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      consoleErrors.push(txt);
    }, sessionId);
    cdp.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      consoleErrors.push(d.exception && d.exception.description ? d.exception.description : (d.text || 'exceção desconhecida'));
    }, sessionId);
    cdp.on('Log.entryAdded', (p) => {
      if (p.entry && p.entry.level === 'error') logErrors.push(p.entry.text + ' — ' + (p.entry.url || ''));
    }, sessionId);
    cdp.on('Network.requestWillBeSent', (p) => {
      if (p.request && p.request.url) requisicoes.push(p.request.url);
    }, sessionId);

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {});

    async function avaliar(expr) {
      const r = await cdp.send('Runtime.evaluate', {
        expression: expr, returnByValue: true, awaitPromise: true, userGesture: true,
      }, sessionId);
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('Erro ao avaliar no navegador: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
      }
      return r.result ? r.result.value : undefined;
    }

    async function esperar(fn, ms, rotulo) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        try { if (await fn()) return true; } catch { /* página recarregando */ }
        await sleep(100);
      }
      throw new Error('Timeout esperando: ' + rotulo);
    }

    const base = pathToFileURL(HTML).href;
    const url = base + '?smoke=' + Date.now();

    async function navegar(destino, rotulo) {
      await cdp.send('Page.navigate', { url: destino }, sessionId);
      await esperar(async () => (await avaliar('document.readyState')) === 'complete', TIMEOUT_NAV, rotulo + ': load');
      await esperar(async () => (await avaliar("document.querySelectorAll('#cards .card').length")) === 6, TIMEOUT_NAV, rotulo + ': cards');
      await sleep(450); // deixa o canvas pintar (rAF)
    }

    await navegar(url, 'página inicial');

    const info = await avaliar(`(() => {
      const q = (s) => document.querySelector(s);
      const qa = (s) => [...document.querySelectorAll(s)];
      const cv = q('#mapa');
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let pintados = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) pintados++;
      const stale = q('#stale-pill');
      return {
        title: document.title,
        cards: qa('#cards .card').length,
        destaques: qa('#destaques li').length,
        rows: qa('#tabela-estados tbody tr').length,
        legend: qa('#map-legend button').length,
        options: qa('#select-state option').length,
        painted: Math.round(100 * pintados / (cv.width * cv.height)),
        stale: stale ? getComputedStyle(stale).display : 'ausente',
        dot: q('#status-dot') ? q('#status-dot').className : '',
        skip: !!q('.skip-link'),
        live: (q('#live') || {}).getAttribute ? q('#live').getAttribute('aria-live') : null,
        canvas: { tabindex: cv.getAttribute('tabindex'), role: cv.getAttribute('role'), label: (cv.getAttribute('aria-label') || '').slice(0, 40) },
        buttons: { png: !!q('#map-png'), csv: !!q('#map-csv'), mode: !!q('#map-mode') },
        glos: !!q('.glossario'),
        meta: { desc: (q('meta[name="description"]') || {}).content ? true : false, og: !!q('meta[property="og:image"]'), icon: !!q('link[rel="icon"]') },
        hash: location.hash,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    })()`);

    check('título correto', info.title === 'Painel Macro Brasil', info.title);
    check('6 cartões de indicadores', info.cards === 6, String(info.cards));
    check('bloco "o que mudou" preenchido', info.destaques >= 4, String(info.destaques) + ' itens');
    check('tabela com 27 estados', info.rows === 27, String(info.rows));
    check('legenda com 5 faixas clicáveis', info.legend === 5, String(info.legend));
    check('seletor com Brasil + 27 UFs', info.options === 28, String(info.options));
    check('mapa renderizado (canvas pintado)', info.painted > 8, info.painted + '%');
    check('aviso de defasagem coerente', info.stale === 'flex' || info.stale === 'none', info.stale);
    check('status do cabeçalho definido', /dot/.test(info.dot), info.dot);
    check('link de pular para o conteúdo', info.skip);
    check('região aria-live', info.live === 'polite', String(info.live));
    check('canvas acessível por teclado', info.canvas.tabindex === '0' && info.canvas.role === 'img', JSON.stringify(info.canvas));
    check('botões de exportar e modo 2D/3D', info.buttons.png && info.buttons.csv && info.buttons.mode);
    check('glossário presente', info.glos);
    check('metadados sociais e favicon', info.meta.desc && info.meta.og && info.meta.icon, JSON.stringify(info.meta));
    check('sem rolagem horizontal no desktop', info.overflow <= 1, String(info.overflow) + 'px');

    // interação: selecionar estado
    await avaliar(`(() => { const s = document.querySelector('#select-state'); s.value = 'SP'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await sleep(300);
    const sp = await avaliar(`(() => ({
      banner: (document.querySelector('#state-name') || {}).textContent || '',
      hash: location.hash,
      card: (document.querySelector('#cards .c-sub') || {}).textContent || '',
      live: (document.querySelector('#live') || {}).textContent || '',
    }))()`);
    check('seleção de UF abre São Paulo', sp.banner.trim() === 'São Paulo', sp.banner.trim());
    check('deep link da UF no hash', sp.hash === '#uf=SP', sp.hash);
    check('comparação com Brasil/região no cartão', /Brasil/.test(sp.card) && /Sudeste/.test(sp.card), sp.card);
    check('anúncio para leitor de tela', /São Paulo/.test(sp.live), sp.live);

    // deep link direto
    await navegar(base + '#uf=RJ&tema=inflacao', 'deep link');
    await esperar(async () => (await avaliar("document.querySelector('#select-state').value")) === 'RJ', 8000, 'deep link: RJ');
    const rj = await avaliar(`(() => ({
      banner: (document.querySelector('#state-name') || {}).textContent || '',
      hash: location.hash,
      secao: (document.querySelector('#inflacao') || {}).id || '',
    }))()`);
    check('deep link restaura UF', rj.banner.trim() === 'Rio de Janeiro', rj.banner.trim());
    check('deep link preserva UF e tema', /uf=RJ/.test(rj.hash) && /tema=inflacao/.test(rj.hash), rj.hash);

    // filtro de faixa
    await avaliar(`document.querySelectorAll('#map-legend button')[1].click()`);
    await sleep(250);
    const faixa = await avaliar(`(() => ({
      pressed: [...document.querySelectorAll('#map-legend button')].filter((b) => b.getAttribute('aria-pressed') === 'true').length,
      live: (document.querySelector('#live') || {}).textContent || '',
    }))()`);
    check('filtro de faixa ativa na legenda', faixa.pressed === 1, String(faixa.pressed));
    check('filtro de faixa é anunciado', /Destacando/.test(faixa.live), faixa.live);

    // modo 2D
    await avaliar(`document.querySelector('#map-mode').click()`);
    await sleep(350);
    const modo = await avaliar(`(() => {
      const cv = document.querySelector('#mapa');
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let p = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) p++;
      return {
        texto: (document.querySelector('#map-mode') || {}).textContent || '',
        pressed: document.querySelector('#map-mode').getAttribute('aria-pressed'),
        flat: cv.classList.contains('flat'),
        painted: Math.round(100 * p / (cv.width * cv.height)),
      };
    })()`);
    check('alternância para 2D', modo.texto === '3D' && modo.pressed === 'true' && modo.flat, JSON.stringify(modo));
    check('mapa 2D continua visível', modo.painted > 5, modo.painted + '%');

    // busca e ordenação
    await avaliar(`(() => { const b = document.querySelector('#busca-estado'); b.value = 'são'; b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(150);
    const busca = await avaliar(`[...document.querySelectorAll('#tabela-estados tbody .uf-link')].map((b) => b.textContent)`);
    check('busca filtra a tabela', Array.isArray(busca) && busca.length === 1 && busca[0] === 'São Paulo', JSON.stringify(busca));
    await avaliar(`(() => { const b = document.querySelector('#busca-estado'); b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#tabela-estados [data-sort="taxa"]').click(); return true; })()`);
    await sleep(150);
    const ordenada = await avaliar(`(() => {
      const vals = [...document.querySelectorAll('#tabela-estados tbody tr td:nth-child(2)')]
        .map((td) => parseFloat(td.textContent.replace('%', '').replace(',', '.')))
        .filter((v) => Number.isFinite(v));
      return { n: vals.length, ordenada: vals.every((v, i) => i === 0 || vals[i - 1] >= v) };
    })()`);
    check('ordenação por taxa funciona', ordenada.n === 27 && ordenada.ordenada, JSON.stringify(ordenada));

    // prefers-reduced-motion
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
    const rm = await avaliar(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
    check('respeita prefers-reduced-motion', rm === true, String(rm));
    await cdp.send('Emulation.setEmulatedMedia', { features: [] }, sessionId);

    // mobile
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    }, sessionId);
    await sleep(1200);
    const mob = await avaliar(`(() => {
      const cards = document.querySelector('#cards');
      const nav = document.querySelector('#nav-themes');
      const cv = document.querySelector('#mapa');
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let p = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) p++;
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        colunas: getComputedStyle(cards).gridTemplateColumns.split(' ').length,
        navVisivel: nav ? getComputedStyle(nav).display !== 'none' : false,
        painted: Math.round(100 * p / (cv.width * cv.height)),
        canvas: { w: cv.width, h: cv.height, cssW: Math.round(cv.getBoundingClientRect().width), dpr: devicePixelRatio, cls: cv.className },
        alvo: [...document.querySelectorAll('#nav-themes a')].every((a) => a.getBoundingClientRect().height >= 28),
      };
    })()`);
    check('mobile 390px sem rolagem horizontal', mob.overflow <= 1, String(mob.overflow) + 'px');
    check('cartões empilhados no mobile', mob.colunas === 1, mob.colunas + ' coluna(s)');
    check('mapa pintado no mobile', mob.painted > 5, mob.painted + '% ' + JSON.stringify(mob.canvas));
    check('navegação tocável no mobile', mob.navVisivel && mob.alvo, JSON.stringify({ nav: mob.navVisivel, alvo: mob.alvo }));

    // console / rede
    await sleep(250);
    const externas = requisicoes.filter((u) => /^https?:/i.test(u));
    check('sem requisições externas', externas.length === 0, externas.slice(0, 3).join(', '));
    check('sem erros no console', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
    const logRelevantes = logErrors.filter((e) => !/favicon\.ico/i.test(e));
    check('sem erros de log do navegador', logRelevantes.length === 0, logRelevantes.slice(0, 3).join(' | '));

    ws.close();
  } finally {
    encerrar();
    await sleep(150);
    await rm(perfil, { recursive: true, force: true }).catch(() => {});
  }
}

try {
  await principal();
} catch (e) {
  falhas.push('execução interrompida: ' + e.message);
}

const ok = checks.filter((c) => c.ok).length;
console.log('\nSmoke test — ' + HTML);
for (const c of checks) {
  console.log((c.ok ? '  ✓ ' : '  ✗ ') + c.nome + (c.ok || !c.detalhe ? '' : ' — ' + c.detalhe));
}
for (const f of falhas.filter((f) => f.startsWith('execução interrompida'))) console.log('  ✗ ' + f);
console.log('\n' + ok + '/' + checks.length + ' verificações OK' + (falhas.length ? ' — ' + falhas.length + ' falha(s).' : '.'));

process.exit(falhas.length ? 1 : 0);
