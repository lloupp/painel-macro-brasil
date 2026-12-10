/**
 * pipeline.js — Coleta dos dados macro do Brasil nas APIs oficiais.
 * Isomórfico: roda no Node (atualizar.mjs) e no navegador (index.html).
 * Expõe coletarDados() e mergeDados().
 */
(function (root) {
  const TZ = 'America/Sao_Paulo';

  // ---------------- helpers ----------------
  // Serializa chamadas ao BCB: rajadas simultâneas fazem o WAF devolver XML.
  const hostQueues = new Map();
  function throttleHost(url, fn) {
    let host = '';
    try { host = new URL(url).host; } catch { return fn(); }
    if (!/bcb\.gov\.br$/i.test(host)) return fn();
    let q = hostQueues.get(host);
    if (!q) { q = { tail: Promise.resolve(), last: 0 }; hostQueues.set(host, q); }
    const run = q.tail.then(async () => {
      const wait = Math.max(0, 300 - (Date.now() - q.last));
      if (wait) await new Promise((r) => setTimeout(r, wait));
      try { return await fn(); } finally { q.last = Date.now(); }
    });
    q.tail = run.catch(() => {});
    return run;
  }

  async function getJSON(url, { headers = {}, timeoutMs = 30000, retries = 3 } = {}) {
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      try {
        return await throttleHost(url, async () => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), timeoutMs);
          try {
            const res = await fetch(url, {
              headers: { 'Accept': 'application/json', ...headers },
              signal: ctrl.signal,
            });
            const text = await res.text();
            if (!res.ok) throw new Error('HTTP ' + res.status + ' para ' + url);
            let json;
            try {
              json = JSON.parse(text);
            } catch {
              throw new Error('resposta não-JSON (HTTP ' + res.status + ') em ' + url + ': ' + text.slice(0, 80).replace(/\s+/g, ' '));
            }
            return json;
          } finally {
            clearTimeout(t);
          }
        });
      } catch (e) {
        lastErr = e;
        if (i < retries) {
          const delay = 1500 * Math.pow(2, i) + Math.floor(Math.random() * 600);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }
    throw lastErr;
  }

  function num(v) {
    if (v === null || v === undefined) return null;
    const n = parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  function parseSidra(json) {
    const out = [];
    for (const r of (json || []).slice(1)) {
      const valor = num(r.V);
      if (valor === null) continue;
      out.push(Object.assign({}, r, { valor }));
    }
    return out;
  }

  const sidraUrl = (p) => 'https://apisidra.ibge.gov.br/values/' + p;
  const sgsUrl = (c, i, f) =>
    'https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + c + '/dados?formato=json&dataInicial=' + i + '&dataFinal=' + f;

  const round = (n, d = 2) => (n === null || n === undefined || !Number.isFinite(n)) ? null : Math.round(n * 10 ** d) / 10 ** d;

  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  function splitDate(s) {
    if (s.includes('/')) { const [d, m, y] = s.split('/').map(Number); return { d, m, y }; }
    const [y, m, d] = s.split('-').map(Number); return { d, m, y };
  }
  const labelMes = (s) => { const { m, y } = splitDate(s); return MESES[m - 1] + '/' + String(y).slice(2); };
  const labelDia = (s) => { const { d, m } = splitDate(s); return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0'); };
  const labelDiaAno = (s) => { const { d, m, y } = splitDate(s); return String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + String(y).slice(2); };
  const iso = (s) => { const { d, m, y } = splitDate(s); return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); };

  function fmtWeekday(d) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'short' }).format(d).replace('.', '');
  }
  function fmtTime(d) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', 'h');
  }
  function fmtDateShort(d) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(d);
  }
  function parseBRDateTime(s) {
    const [dd, mm, yyyy] = s.split(' ')[0].split('/').map(Number);
    const [hh, mi, ss] = (s.split(' ')[1] || '00:00:00').split(':').map(Number);
    return new Date(Date.UTC(yyyy, mm - 1, dd, hh, mi, ss));
  }

  // ---------------- metadados ----------------
  const UF_CODES = {
    '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
    '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
    '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
    '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
  };

  const UF_NOME = {
    RO: 'Rondônia', AC: 'Acre', AM: 'Amazonas', RR: 'Roraima', PA: 'Pará', AP: 'Amapá', TO: 'Tocantins',
    MA: 'Maranhão', PI: 'Piauí', CE: 'Ceará', RN: 'Rio Grande do Norte', PB: 'Paraíba', PE: 'Pernambuco',
    AL: 'Alagoas', SE: 'Sergipe', BA: 'Bahia', MG: 'Minas Gerais', ES: 'Espírito Santo', RJ: 'Rio de Janeiro',
    SP: 'São Paulo', PR: 'Paraná', SC: 'Santa Catarina', RS: 'Rio Grande do Sul', MS: 'Mato Grosso do Sul',
    MT: 'Mato Grosso', GO: 'Goiás', DF: 'Distrito Federal',
  };

  const FONTES = {
    pib: { nome: 'IBGE · SIDRA', tabela: 'Contas Nacionais Trimestrais (t. 5932)' },
    ibcbr: { nome: 'Banco Central · SGS', tabela: 'IBC-Br (s. 24364)' },
    desemprego: { nome: 'IBGE · SIDRA', tabela: 'PNAD Contínua (t. 6381/4099)' },
    ipca: { nome: 'IBGE · SIDRA', tabela: 'IPCA (t. 1737/7060)' },
    selic: { nome: 'Banco Central · SGS', tabela: 'Selic meta (s. 432)' },
    dolar: { nome: 'Banco Central · SGS', tabela: 'Dólar PTAX venda (s. 1)' },
    primario: { nome: 'Banco Central · SGS', tabela: 'Resultado primário 12m (s. 5793)' },
    divida: { nome: 'Banco Central · SGS', tabela: 'Dívida bruta GG (s. 13762)' },
    transCorrentes: { nome: 'Banco Central · SGS', tabela: 'Transações correntes 12m (s. 23079)' },
    reservas: { nome: 'Banco Central · SGS', tabela: 'Reservas internacionais (s. 13621)' },
    pibEstadual: { nome: 'IBGE · SIDRA', tabela: 'Contas Regionais (t. 5938)' },
  };

  const COPOMM_2027 = [
    '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-16',
    '2027-08-04', '2027-09-22', '2027-10-27', '2027-12-08',
  ];

  // ---------------- fontes ----------------
  async function getPIB() {
    const rows = parseSidra(await getJSON(sidraUrl('t/5932/n1/all/v/6564/p/all/c11255/90707')));
    const sorted = rows.filter((r) => r.D4C === '90707').sort((a, b) => a.D3C.localeCompare(b.D3C));
    const serie = sorted.slice(-12).map((r) => ({ p: r.D3C, label: r.D3N, valor: r.valor }));
    const last = sorted[sorted.length - 1];
    return { serie, ultimo: { valor: last.valor, periodo: last.D3N, codigo: last.D3C } };
  }

  async function getIBCBr() {
    const data = await getJSON(sgsUrl('24364', '01/01/2024', '31/12/2030'));
    const serie = data.map((d) => ({ p: iso(d.data), dataRaw: d.data, label: labelMes(d.data), valor: num(d.valor) }));
    const mom = serie.map((d, i) => ({
      p: d.p, label: d.label,
      valor: i === 0 ? null : round(((d.valor / serie[i - 1].valor) - 1) * 100),
    })).filter((d) => d.valor !== null);
    const last = serie[serie.length - 1], prev = serie[serie.length - 2];
    const lastMom = prev ? ((last.valor / prev.valor) - 1) * 100 : null;
    return { serie: mom, ultimo: { valor: round(lastMom), periodo: last.label, codigo: last.p } };
  }

  async function getDesempregoBR() {
    const rows = parseSidra(await getJSON(sidraUrl('t/6381/n1/all/v/4099/p/all')));
    const sorted = rows.sort((a, b) => a.D3C.localeCompare(b.D3C));
    const serie = sorted.slice(-24).map((r) => ({ p: r.D3C, label: r.D3N, valor: r.valor }));
    const last = sorted[sorted.length - 1];
    return { serie, ultimo: { valor: last.valor, periodo: last.D3N, codigo: last.D3C } };
  }

  async function getDesempregoEstados() {
    const [estRows, brRows] = await Promise.all([
      parseSidra(await getJSON(sidraUrl('t/4099/n3/all/v/4099/p/all'))),
      parseSidra(await getJSON(sidraUrl('t/4099/n1/all/v/4099/p/all'))),
    ]);
    const byUf = {};
    for (const r of estRows) {
      const uf = UF_CODES[r.D1C];
      if (!uf) continue;
      (byUf[uf] = byUf[uf] || []).push({ p: r.D3C, label: r.D3N, valor: r.valor });
    }
    for (const uf of Object.keys(byUf)) byUf[uf].sort((a, b) => a.p.localeCompare(b.p));
    const brSorted = brRows.sort((a, b) => a.D3C.localeCompare(b.D3C));
    const brLast = brSorted[brSorted.length - 1];
    return {
      porUf: byUf,
      ultimoPorUf: Object.fromEntries(Object.entries(byUf).map(([uf, s]) => [uf, s[s.length - 1]])),
      brasilTrimestral: { valor: brLast.valor, periodo: brLast.D3N, codigo: brLast.D3C },
      serieBrasil: brSorted.slice(-12).map((r) => ({ p: r.D3C, label: r.D3N, valor: r.valor })),
    };
  }

  async function getIPCA() {
    const rows = parseSidra(await getJSON(sidraUrl('t/1737/n1/all/v/2265/p/all')));
    const sorted = rows.sort((a, b) => a.D3C.localeCompare(b.D3C));
    const serie = sorted.slice(-24).map((r) => ({ p: r.D3C, label: r.D3N, valor: r.valor }));
    const last = sorted[sorted.length - 1];
    return { serie, ultimo: { valor: last.valor, periodo: last.D3N, codigo: last.D3C } };
  }

  async function getIPCAAreas() {
    const [n7, n6] = await Promise.all([
      parseSidra(await getJSON(sidraUrl('t/7060/n7/all/v/2265/p/all/c315/7169'))),
      parseSidra(await getJSON(sidraUrl('t/7060/n6/all/v/2265/p/all/c315/7169'))),
    ]);
    const areas = {};
    for (const r of [...n7, ...n6]) {
      const raw = r.D1N || '';
      const m = raw.match(/^(.*?)\s*-\s*([A-Z]{2})$/);
      if (!m) continue;
      const nome = m[1].trim(), uf = m[2];
      if (!areas[nome]) areas[nome] = { uf, serie: [] };
      areas[nome].serie.push({ p: r.D3C, label: r.D3N, valor: r.valor });
    }
    const porArea = {}, latest = [], areaPorUf = {};
    for (const [nome, a] of Object.entries(areas)) {
      a.serie.sort((x, y) => x.p.localeCompare(y.p));
      porArea[nome] = a.serie.slice(-24);
      areaPorUf[a.uf] = nome;
      const l = a.serie[a.serie.length - 1];
      latest.push({ area: nome, uf: a.uf, valor: l.valor, periodo: l.label });
    }
    latest.sort((a, b) => b.valor - a.valor);
    return { porArea, areaPorUf, latest };
  }

  async function getPIBEstadual() {
    const [estRows, brRows] = await Promise.all([
      parseSidra(await getJSON(sidraUrl('t/5938/n3/all/v/37/p/last'))),
      parseSidra(await getJSON(sidraUrl('t/5938/n1/all/v/37/p/last'))),
    ]);
    const porUf = {};
    for (const r of estRows) {
      const uf = UF_CODES[r.D1C];
      if (!uf) continue;
      porUf[uf] = { valor: r.valor, ano: Number(r.D3C) };
    }
    const br = brRows[0];
    return { porUf, brasil: { valor: br.valor, ano: Number(br.D3C) } };
  }

  async function getSGS(codigo, inicio, fim, labelFn = labelMes) {
    const data = await getJSON(sgsUrl(codigo, inicio, fim));
    return data.map((d) => ({ p: iso(d.data), dataRaw: d.data, label: labelFn(d.data), valor: num(d.valor) }));
  }

  async function getSelic() {
    const serie = await getSGS('432', '01/01/2025', '31/12/2030', labelDiaAno);
    const steps = [];
    let prev = null;
    for (const d of serie) {
      if (d.valor === prev) continue;
      steps.push({ p: d.p, label: d.label, valor: d.valor });
      prev = d.valor;
    }
    const lastStep = steps[steps.length - 1];
    return { serie: steps, ultimo: { valor: lastStep.valor, periodo: lastStep.label, codigo: lastStep.p } };
  }

  async function getDolar() {
    const serie = await getSGS('1', '01/01/2024', '31/12/2030', labelDia);
    const corte = serie.slice(-130);
    const last = serie[serie.length - 1];
    return { serie: corte, ultimo: { valor: last.valor, periodo: last.dataRaw, codigo: last.p } };
  }

  // ---------------- calendário ----------------
  function mapIndicador(titulo) {
    const t = (titulo || '').toLowerCase();
    if (t.includes('ipca') && !t.includes('inpc')) return 'IPCA';
    if (t.includes('inpc')) return 'INPC';
    if (t.includes('pnad')) return 'PNAD Contínua (desemprego)';
    if (t.includes('contas nacionais trimestrais')) return 'PIB (trimestral)';
    if (t.includes('produção industrial') || t.includes('produção física')) return 'Produção Industrial (PIM-PF)';
    if (t.includes('comércio')) return 'Comércio (PMC)';
    if (t.includes('serviços')) return 'Serviços (PMS)';
    return null;
  }
  function mesRef(mes, ano) {
    if (!mes) return String(ano || '—');
    return MESES[mes - 1] + '/' + ano;
  }
  function proximasSegundas(n, now) {
    const out = [];
    const d = new Date(now.toLocaleString('en-US', { timeZone: TZ }));
    d.setDate(d.getDate() + ((1 - d.getDay() + 7) % 7 || 7));
    for (let i = 0; i < n; i++) {
      const c = new Date(d);
      c.setDate(c.getDate() + i * 7);
      out.push(c);
    }
    return out;
  }

  async function getProximas() {
    const now = new Date();
    const items = [];
    try {
      const cal = await getJSON('https://servicodados.ibge.gov.br/api/v3/calendario/');
      const hoje = new Date(now.toLocaleString('en-US', { timeZone: TZ }));
      hoje.setHours(0, 0, 0, 0);
      for (const it of cal.items || []) {
        const d = parseBRDateTime(it.data_divulgacao);
        if (d < hoje) continue;
        const ind = mapIndicador(it.titulo || '');
        if (!ind) continue;
        items.push({
          data: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
          dataDisplay: fmtDateShort(d),
          diaSemana: fmtWeekday(d),
          horario: fmtTime(d),
          indicador: ind,
          referencia: mesRef(it.mes_referencia_inicio || it.mes_referencia_fim, it.ano_referencia_inicio || it.ano_referencia_fim),
          fonte: 'IBGE',
        });
      }
    } catch (e) { /* tratado no coletarDados */ }
    for (const dd of COPOMM_2027) {
      const d = new Date(dd + 'T18:30:00-03:00');
      items.push({ data: dd, dataDisplay: fmtDateShort(d), diaSemana: fmtWeekday(d), horario: '18h30', indicador: 'Copom (Selic)', referencia: '—', fonte: 'Banco Central' });
    }
    for (const d of proximasSegundas(6, now)) {
      items.push({ data: d.toISOString().slice(0, 10), dataDisplay: fmtDateShort(d), diaSemana: fmtWeekday(d), horario: '08h30', indicador: 'Relatório Focus', referencia: '—', fonte: 'Banco Central' });
    }
    items.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    const hoje = now.toLocaleDateString('sv-SE', { timeZone: TZ });
    return items.slice(0, 8).map((it) => Object.assign({}, it, { hoje: it.data === hoje }));
  }

  // ---------------- consolidação ----------------
  async function coletarDados() {
    const jobs = {
      pib: getPIB,
      ibcbr: getIBCBr,
      desemprego: getDesempregoBR,
      desempregoEstados: getDesempregoEstados,
      ipca: getIPCA,
      ipcaAreas: getIPCAAreas,
      pibEstadual: getPIBEstadual,
      selic: getSelic,
      dolar: getDolar,
      primario: () => getSGS('5793', '01/01/2020', '31/12/2030'),
      divida: () => getSGS('13762', '01/01/2020', '31/12/2030'),
      transCorrentes: () => getSGS('23079', '01/01/2020', '31/12/2030'),
      reservas: () => getSGS('13621', '01/01/2020', '31/12/2030', labelDia),
      proximas: getProximas,
    };

    const entries = await Promise.all(Object.entries(jobs).map(async ([key, fn]) => {
      try {
        return [key, await fn(), null];
      } catch (e) {
        return [key, null, key + ': ' + e.message];
      }
    }));

    const results = {};
    const erros = [];
    for (const [key, val, err] of entries) {
      results[key] = val;
      if (err) erros.push(err);
    }

    const d = {
      atualizadoEm: new Date().toISOString(),
      atualizadoEmDisplay: new Intl.DateTimeFormat('pt-BR', {
        timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
      }).format(new Date()).replace(',', ' às'),
      erros,
      meta: { centro: 3.0, piso: 1.5, teto: 4.5 },
      fontes: FONTES,
    };

    d.cards = {
      pib: results.pib ? results.pib.ultimo : null,
      ibcbr: results.ibcbr ? results.ibcbr.ultimo : null,
      desemprego: results.desemprego ? results.desemprego.ultimo : null,
      ipca: results.ipca ? results.ipca.ultimo : null,
      selic: results.selic ? results.selic.ultimo : null,
      dolar: results.dolar ? results.dolar.ultimo : null,
    };

    d.series = {
      pib: results.pib ? results.pib.serie : [],
      ibcbr: results.ibcbr ? results.ibcbr.serie : [],
      desemprego: results.desemprego ? results.desemprego.serie : [],
      ipca: results.ipca ? results.ipca.serie : [],
      selic: results.selic ? results.selic.serie : [],
      dolar: results.dolar ? results.dolar.serie : [],
      primario: results.primario || [],
      divida: results.divida || [],
      transCorrentes: results.transCorrentes || [],
      reservas: results.reservas || [],
    };

    const desEst = results.desempregoEstados;
    const pibEst = results.pibEstadual;
    const ipcaAreas = results.ipcaAreas;
    const estados = {};
    for (const [codigo, uf] of Object.entries(UF_CODES)) {
      const desUlt = desEst ? desEst.ultimoPorUf[uf] : null;
      estados[uf] = {
        uf, nome: UF_NOME[uf], codigo,
        desemprego: desUlt ? desUlt.valor : null,
        desempregoPeriodo: desUlt ? desUlt.label : null,
        desempregoSerie: desEst ? (desEst.porUf[uf] || []).slice(-12) : [],
        pib: pibEst && pibEst.porUf[uf] ? pibEst.porUf[uf].valor : null,
        pibAno: pibEst && pibEst.porUf[uf] ? pibEst.porUf[uf].ano : null,
        ipcaArea: ipcaAreas ? (ipcaAreas.areaPorUf[uf] || null) : null,
      };
    }
    d.estados = estados;
    d.brasil = {
      desempregoTrimestral: desEst ? desEst.brasilTrimestral : null,
      desempregoSerie: desEst ? desEst.serieBrasil : [],
      pibTotal: pibEst ? pibEst.brasil.valor : null,
      pibTotalAno: pibEst ? pibEst.brasil.ano : null,
    };
    d.ipcaAreas = ipcaAreas ? ipcaAreas.porArea : {};
    d.ipcaAreasLatest = ipcaAreas ? ipcaAreas.latest : [];
    d.proximas = results.proximas || [];

    return d;
  }

  // mescla dados novos sobre os antigos, mantendo o último bom quando a fonte falhou
  function mergeDados(prev, fresh) {
    if (!prev) return fresh;
    const isEmpty = (v) => v === null || v === undefined ||
      (Array.isArray(v) && v.length === 0) ||
      (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
    const out = Object.assign({}, fresh);
    for (const key of ['series', 'ipcaAreas', 'proximas']) {
      if (isEmpty(fresh[key]) && prev[key]) out[key] = prev[key];
    }
    if (fresh.cards) {
      for (const k of Object.keys(fresh.cards)) {
        if (isEmpty(fresh.cards[k]) && prev.cards && prev.cards[k]) out.cards[k] = prev.cards[k];
      }
    }
    // estados: mantém por UF quando vazio
    if (fresh.estados) {
      for (const uf of Object.keys(fresh.estados)) {
        const e = fresh.estados[uf];
        const p = prev.estados && prev.estados[uf];
        if (!p) continue;
        if (e.desemprego === null) { e.desemprego = p.desemprego; e.desempregoPeriodo = p.desempregoPeriodo; }
        if (isEmpty(e.desempregoSerie)) e.desempregoSerie = p.desempregoSerie;
        if (e.pib === null) { e.pib = p.pib; e.pibAno = p.pibAno; }
        if (!e.ipcaArea) e.ipcaArea = p.ipcaArea;
      }
    }
    if (fresh.brasil) {
      const b = fresh.brasil, p = prev.brasil || {};
      if (isEmpty(b.desempregoTrimestral)) b.desempregoTrimestral = p.desempregoTrimestral;
      if (isEmpty(b.desempregoSerie)) b.desempregoSerie = p.desempregoSerie;
      if (b.pibTotal === null) { b.pibTotal = p.pibTotal; b.pibTotalAno = p.pibTotalAno; }
    }
    return out;
  }

  const api = { coletarDados, mergeDados, TZ };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PainelMacro = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
