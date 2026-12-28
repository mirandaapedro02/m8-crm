'use strict';
/* CRM da M8 · funil, clientes e pagamentos.
   Dados no Supabase (tabela registros, um JSON por linha). Cada aparelho guarda uma cópia e
   manda só o que mudou; a cada 20 s busca o que mudou nos outros (inclusive o que o Claude gravou). */

const NUVEM = { url: 'https://sjrmxuoibugfzjcsfpli.supabase.co', key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNqcm14dW9pYnVnZnpqY3NmcGxpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0ODE0OTgsImV4cCI6MjExNDA1NzQ5OH0.yIXgFIIkMTUWEVEzcMV366-BCb6OFYwF_-kgih6JtJQ' };   // preenchido depois do instalar.mjs (chave pública "anon": só entra com login)
const DOM = '@m8.crm';
const KEY = 'm8crm-v1';

const ETAPAS = [['contato', 'Contato'], ['conversa', 'Conversa'], ['proposta', 'Proposta'], ['cliente', 'Cliente'], ['pausado', 'Pausado'], ['perdido', 'Perdido']];
const NOME_ETAPA = Object.fromEntries(ETAPAS);
const FUNIL = ['contato', 'conversa', 'proposta'];
const SERVICOS = ['Tráfego pago', 'Site', 'Sistema', 'Atendimento no WhatsApp', 'Automação', 'Artes'];
const ORIGENS = ['Prospecção', 'Indicação', 'Contato próprio', 'Cliente antigo'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/* ---------- utilidades ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p2 = n => String(n).padStart(2, '0');
const isoDia = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
const hoje = () => isoDia(new Date());
const somaDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDia(d); };
const difDias = (a, b) => Math.round((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 864e5);
const refMes = iso => iso.slice(0, 7);
const nomeMes = ref => { const [a, m] = ref.split('-'); return MESES[+m - 1] + ' de ' + a; };
const mesMais = (ref, n) => { const [a, m] = ref.split('-').map(Number); const d = new Date(a, m - 1 + n, 1); return d.getFullYear() + '-' + p2(d.getMonth() + 1); };
const fd = iso => { if (!iso) return ''; const [a, m, d] = iso.split('-'); return d + '/' + m + (a !== hoje().slice(0, 4) ? '/' + a : ''); };
const quando = iso => { if (!iso) return ''; const n = difDias(iso, hoje()); if (n === 0) return 'hoje'; if (n === 1) return 'amanhã'; if (n === -1) return 'ontem'; if (n < 0) return 'há ' + (-n) + ' dias'; if (n < 7) return 'em ' + n + ' dias'; return fd(iso); };
const brl = v => (v == null || v === '' || isNaN(v)) ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: Number(v) % 1 ? 2 : 0 });
const num = s => { if (s == null || String(s).trim() === '') return null; const n = Number(String(s).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isNaN(n) ? null : n; };
const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const zap = t => { let d = String(t || '').replace(/\D/g, ''); if (!d) return ''; if (d.length <= 11) d = '55' + d; return 'https://wa.me/' + d; };
const fone = t => { const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7); if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6); return t || ''; };
const ler = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const grava = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
let tt;
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); };

/* ---------- estado ---------- */
const COLS = ['contas', 'pagtos', 'notas', 'movs'];
let S = ler(KEY + '-dados', null) || { contas: [], pagtos: [], notas: [], movs: [] };
for (const c of COLS) if (!Array.isArray(S[c])) S[c] = [];
let me = ler(KEY + '-me', null);
const salvaLocal = () => grava(KEY + '-dados', S);
const conta = id => S.contas.find(c => c.id === id);
const ativo = c => c.etapa !== 'perdido';
const pagtosDe = id => S.pagtos.filter(p => p.conta === id && !p.dispensado);
const notasDe = id => S.notas.filter(n => n.conta === id).sort((a, b) => (b.data + (b.hora || '')).localeCompare(a.data + (a.hora || '')));
const situacaoPg = p => p.pago ? 'pago' : p.dispensado ? 'dispensado' : (p.venc && p.venc < hoje()) ? 'atrasado' : 'aberto';

/* ---------- nuvem ---------- */
const SES = KEY + '-ses', BASE = KEY + '-base', DESDE = KEY + '-desde';
let ses = ler(SES, null), base = ler(BASE, {}), desde = ler(DESDE, '');
const nv = { rodando: false, deNovo: false, off: false, t: null, ok: false };
const cj = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, y) => (o[y] = x[y], o), {}) : x);
async function auth(tipo, corpo) {
  const r = await fetch(NUVEM.url + '/auth/v1/token?grant_type=' + tipo, { method: 'POST', headers: { apikey: NUVEM.key, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error_description || j.msg || 'auth'); e.status = r.status; throw e; }
  ses = { access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000, uid: j.user.id }; grava(SES, ses); return j;
}
let renovando = null;
async function tok() {
  if (!ses) throw new Error('sem sessão');
  if (Date.now() < ses.exp) return ses.access_token;
  if (!renovando) renovando = auth('refresh_token', { refresh_token: ses.refresh_token }).catch(e => { if (e.status >= 400 && e.status < 500) sessaoCaiu(); throw e; }).finally(() => { renovando = null; });
  await renovando; return ses.access_token;
}
async function sb(p, o = {}) {
  const t = await tok();
  const r = await fetch(NUVEM.url + p, { ...o, headers: { apikey: NUVEM.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...(o.headers || {}) } });
  if (!r.ok) { const tx = await r.text().catch(() => ''); const e = new Error(tx || r.statusText); e.status = r.status; throw e; }
  return r;
}
const plano = () => { const m = {}; for (const c of COLS) for (const x of S[c]) m[c + '/' + x.id] = cj(x); return m; };
const parte = k => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)]; };
function poe(c, d) { const a = S[c]; const i = a.findIndex(x => x.id === d.id); if (i < 0) a.push(d); else a[i] = d; }
function tira(c, id) { const i = S[c].findIndex(x => x.id === id); if (i >= 0) S[c].splice(i, 1); }
async function sobe() {
  const cur = plano(), rows = [];
  for (const [k, v] of Object.entries(cur)) if (base[k] !== v) { const [c, id] = parte(k); rows.push({ colecao: c, id, dados: JSON.parse(v), apagado: false }); }
  for (const k of Object.keys(base)) if (!(k in cur)) { const [c, id] = parte(k); rows.push({ colecao: c, id, dados: null, apagado: true }); }
  for (let i = 0; i < rows.length; i += 300) {
    const lote = rows.slice(i, i + 300);
    await sb('/rest/v1/registros?on_conflict=colecao,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(lote) });
    for (const r of lote) { const k = r.colecao + '/' + r.id; if (r.apagado) delete base[k]; else base[k] = cur[k]; }
    grava(BASE, base);
  }
}
async function desce() {
  let mudou = false;
  for (; ;) {
    const q = '/rest/v1/registros?select=colecao,id,dados,apagado,atualizado&colecao=neq.cfg&order=atualizado.asc&limit=1000' + (desde ? '&atualizado=gt.' + encodeURIComponent(desde) : '');
    const rows = await (await sb(q)).json();
    if (!rows.length) break;
    const cur = plano();
    for (const r of rows) {
      const k = r.colecao + '/' + r.id;
      if (!COLS.includes(r.colecao)) continue;
      const pendente = (k in cur || k in base) && cur[k] !== base[k];
      if (!pendente) {
        if (r.apagado) { tira(r.colecao, r.id); delete base[k]; }
        else { poe(r.colecao, r.dados); base[k] = cj(r.dados); }
        mudou = true;
      }
      desde = r.atualizado;
    }
    grava(BASE, base); grava(DESDE, desde);
    if (rows.length < 1000) break;
  }
  if (mudou) salvaLocal();
  return mudou;
}
async function sync() {
  if (!NUVEM.url || !ses) return;
  if (nv.rodando) { nv.deNovo = true; return; }
  nv.rodando = true;
  try {
    await sobe();
    const mudou = await desce();
    nv.off = false; nv.ok = true;
    if (geraMensalidades()) { salvaLocal(); await sobe(); }
    if (mudou && !editando()) render(); else marcaSync();
  } catch (e) {
    nv.off = true; marcaSync();
  } finally {
    nv.rodando = false;
    if (nv.deNovo) { nv.deNovo = false; sync(); }
  }
}
const agenda = () => { salvaLocal(); clearTimeout(nv.t); nv.t = setTimeout(sync, 400); };
const editando = () => { const a = document.activeElement; return !!a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && !a.classList.contains('busca') || !$('#modal').hidden; };
function marcaSync() { const el = $('#sync'); if (!el) return; el.textContent = nv.off ? 'Sem internet: guardado no aparelho' : 'Tudo salvo'; el.classList.toggle('off', nv.off); }
function sessaoCaiu() { ses = null; grava(SES, null); me = null; grava(KEY + '-me', null); render(); toast('Seu acesso saiu. Entre de novo.'); }
const limpaLocal = () => { S = { contas: [], pagtos: [], notas: [], movs: [] }; base = {}; desde = ''; grava(BASE, null); grava(DESDE, null); grava(KEY + '-dados', null); };

/* ---------- mensalidades do mês ---------- */
// Para cada cliente com valor e dia de pagamento, cria a cobrança do mês atual (uma só, id fixo).
function geraMensalidades() {
  const ref = refMes(hoje()); let criou = false;
  for (const c of S.contas) {
    if (c.etapa !== 'cliente' || !(c.mensal > 0) || !c.diaPag) continue;
    if (c.inicio && refMes(c.inicio) > ref) continue;
    const id = 'm-' + c.id + '-' + ref;
    if (S.pagtos.some(p => p.id === id)) continue;
    const [a, m] = ref.split('-').map(Number);
    const ult = new Date(a, m, 0).getDate();
    S.pagtos.push({ id, conta: c.id, tipo: 'Mensalidade', ref, valor: c.mensal, venc: ref + '-' + p2(Math.min(+c.diaPag, ult)), pago: null, criado: hoje() });
    criou = true;
  }
  return criou;
}

/* ---------- telas ---------- */
const ICON = {
  hoje: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  funil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 5h16l-6 8v5l-4 2v-7z"/></svg>',
  clientes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.6 2.5 3 5.2"/></svg>',
  pagamentos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2.5" y="6" width="19" height="13" rx="2"/><path d="M2.5 10.5h19M6.5 15h4"/></svg>',
  caixa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7.5h14a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 7.5 15.5 4v3.5M15.5 14h2"/></svg>'
};
const ROTAS = [['hoje', 'Hoje'], ['funil', 'Funil'], ['clientes', 'Clientes'], ['pagamentos', 'Pagamentos'], ['caixa', 'Caixa']];
let filtroFunil = 'funil', buscaTxt = '', mesVisto = null;

function rota() { const h = location.hash.replace(/^#/, '') || 'hoje'; const [r, id] = h.split('/'); return { r, id: id ? decodeURIComponent(id) : null }; }
function casca(atual, miolo) {
  const nav = ROTAS.map(([k, n]) => `<a href="#${k}"${atual === k ? ' aria-current="page"' : ''}>${n}</a>`).join('');
  const abas = ROTAS.map(([k, n]) => `<a href="#${k}"${atual === k ? ' aria-current="page"' : ''}>${ICON[k]}<span>${n}</span></a>`).join('');
  return `<header class="topo"><div class="topo-in"><a class="marca" href="#hoje" aria-label="Início"><img src="icones/m8-simbolo-creme.svg" alt=""><span>M8 Solutions</span></a>
    <nav class="nav" aria-label="Telas">${nav}</nav><span class="sync" id="sync"></span><button class="btn-topo" data-a="sair">Sair</button></div></header>
    <main>${miolo}</main><nav class="abas" aria-label="Telas">${abas}</nav>`;
}

function render() {
  const app = $('#app');
  if (!NUVEM.url && !ler(KEY + '-teste', false)) { app.innerHTML = telaSemNuvem(); return; }
  if (!me) { app.innerHTML = telaLogin(); setTimeout(() => { const i = $('#lg'); if (i) i.focus(); }, 30); return; }
  const { r, id } = rota();
  let html;
  if (r === 'conta' && id) html = telaConta(id);
  else if (r === 'nova') html = telaNova();
  else if (r === 'funil') html = telaFunil();
  else if (r === 'clientes') html = telaClientes();
  else if (r === 'pagamentos') html = telaPagamentos();
  else if (r === 'caixa') html = telaCaixa();
  else html = telaHoje();
  const y = window.scrollY, mesma = render.ult === location.hash;
  app.innerHTML = casca(r === 'conta' || r === 'nova' ? (conta(id) && FUNIL.includes(conta(id).etapa) ? 'funil' : 'clientes') : r, html);
  render.ult = location.hash;
  window.scrollTo(0, mesma ? y : 0);
  marcaSync();
  const b = $('.busca'); if (b && buscaTxt) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); }
}

function telaSemNuvem() {
  return `<div class="login"><div class="login-box"><img src="icones/m8-horizontal-marinho.svg" alt="M8 Solutions"><div class="bloco"><p>O banco de dados ainda não foi ligado. Assim que estiver pronto, esta tela vira o login.</p></div></div></div>`;
}
function telaLogin() {
  return `<div class="login"><div class="login-box"><img src="icones/m8-horizontal-marinho.svg" alt="M8 Solutions">
   <div class="bloco"><h1 class="tit">Entrar</h1><p class="mut">Funil, clientes e pagamentos da M8.</p>
   <div class="campos"><label class="c">Usuário<input id="lg" autocomplete="username" autocapitalize="none" spellcheck="false" data-enter="entrar"></label>
   <label class="c">Senha<input id="sn" type="password" autocomplete="current-password" data-enter="entrar"></label></div>
   <p class="erro" id="erro"></p><button class="btn" data-a="entrar" type="button">Entrar</button></div></div></div>`;
}

/* Hoje: o que precisa de atenção agora */
function telaHoje() {
  const h = hoje(), ref = refMes(h), em7 = somaDias(h, 7);
  const vivos = S.contas.filter(c => ativo(c) && c.etapa !== 'pausado');
  const clientes = S.contas.filter(c => c.etapa === 'cliente');
  const porMes = clientes.reduce((s, c) => s + (c.mensal || 0), 0);
  const doMes = S.pagtos.filter(p => !p.dispensado && (p.ref === ref || (p.pago && refMes(p.pago) === ref)));
  const recebido = doMes.filter(p => p.pago && refMes(p.pago) === ref).reduce((s, p) => s + (p.valor || 0), 0);
  const aReceber = S.pagtos.filter(p => !p.pago && !p.dispensado && p.venc && p.venc <= ref + '-31').reduce((s, p) => s + (p.valor || 0), 0);
  const atrasoPg = S.pagtos.filter(p => situacaoPg(p) === 'atrasado');
  const passosVenc = S.contas.filter(c => ativo(c) && c.prox && c.proxData && c.proxData <= h).sort((a, b) => a.proxData.localeCompare(b.proxData));
  const passos7 = S.contas.filter(c => ativo(c) && c.prox && c.proxData && c.proxData > h && c.proxData <= em7).sort((a, b) => a.proxData.localeCompare(b.proxData));
  const venc7 = S.pagtos.filter(p => !p.pago && !p.dispensado && p.venc && p.venc >= h && p.venc <= em7);
  const semPasso = vivos.filter(c => !c.prox);
  const semDia = clientes.filter(c => !c.mensal || !c.diaPag);
  const hora = new Date().getHours();
  const saud = (hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite') + ', ' + esc(me.nome);
  const dataLonga = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  const linhaPasso = c => `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(c.id)}"><b>${esc(c.nome)}</b><span>${esc(c.prox)}</span></a><span class="${c.proxData < h ? 'atraso' : 'mut'}">${quando(c.proxData)}</span></li>`;
  const linhaPg = p => { const c = conta(p.conta) || { nome: '?' }; return `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(p.conta)}"><b>${esc(c.nome)}</b><span>${esc(p.tipo || 'Cobrança')} · ${brl(p.valor)} · vence ${fd(p.venc)}</span></a><button class="btn g s" data-a="recebi" data-id="${esc(p.id)}">Recebi</button></li>`; };

  const urgentes = atrasoPg.length + passosVenc.length;
  return `<div class="cab"><div><p class="eyebrow">${esc(dataLonga)}</p><h1 class="tit">${saud}</h1></div><a class="btn" href="#nova">Novo contato</a></div>
  <div class="kpis">
    <div class="kpi"><small>Mensalidades dos clientes</small><b>${brl(porMes) || 'R$ 0'}</b><small>${clientes.length} ${clientes.length === 1 ? 'cliente' : 'clientes'}</small></div>
    <div class="kpi"><small>Recebido em ${MESES[+ref.slice(5) - 1]}</small><b>${brl(recebido) || 'R$ 0'}</b></div>
    <div class="kpi"><small>A receber até o fim do mês</small><b>${brl(aReceber) || 'R$ 0'}</b>${atrasoPg.length ? `<small class="atraso">${atrasoPg.length} em atraso</small>` : ''}</div>
  </div>
  <div class="grade2"><div>
   <section class="bloco"><h2>Precisa de você <small>${urgentes || ''}</small></h2>
    ${urgentes ? `<ul class="lista">${atrasoPg.map(linhaPg).join('')}${passosVenc.map(linhaPasso).join('')}</ul>` : '<p class="vazio">Nada atrasado. Tudo em dia.</p>'}</section>
   <section class="bloco"><h2>Próximos 7 dias</h2>
    ${passos7.length + venc7.length ? `<ul class="lista">${venc7.map(linhaPg).join('')}${passos7.map(linhaPasso).join('')}</ul>` : '<p class="vazio">Nada marcado para a semana.</p>'}</section>
  </div><div>
   <section class="bloco"><h2>Sem próximo passo <small>ninguém pode ficar esquecido</small></h2>
    ${semPasso.length ? `<ul class="lista">${semPasso.map(c => `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(c.id)}"><b>${esc(c.nome)}</b><span>${NOME_ETAPA[c.etapa]}${c.segmento ? ' · ' + esc(c.segmento) : ''}</span></a><span class="tag ruim">definir</span></li>`).join('')}</ul>` : '<p class="vazio">Todo mundo tem um próximo passo.</p>'}</section>
   ${semDia.length ? `<section class="bloco"><h2>Cliente sem valor ou dia de pagamento</h2><ul class="lista">${semDia.map(c => `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(c.id)}"><b>${esc(c.nome)}</b><span>${c.mensal ? brl(c.mensal) + ' por mês, falta o dia' : 'falta o valor da mensalidade'}</span></a><span class="tag">completar</span></li>`).join('')}</ul></section>` : ''}
  </div></div>`;
}

/* Funil */
function filtraBusca(l) { const q = buscaTxt.trim().toLowerCase(); if (!q) return l; return l.filter(c => [c.nome, c.pessoa, c.cidade, c.segmento].join(' ').toLowerCase().includes(q)); }
function cartao(c) {
  const h = hoje();
  const prox = c.prox ? `<div class="prox">${esc(c.prox)}${c.proxData ? ` · <span class="${c.proxData < h ? 'atraso' : 'mut'}">${quando(c.proxData)}</span>` : ''}</div>` : '<div class="prox sem">Sem próximo passo</div>';
  return `<a class="card" href="#conta/${encodeURIComponent(c.id)}"><b>${esc(c.nome)}</b><span class="seg">${esc([c.segmento, c.cidade].filter(Boolean).join(' · '))}</span>${prox}</a>`;
}
const ordemProx = (a, b) => (a.proxData || '9999').localeCompare(b.proxData || '9999') || a.nome.localeCompare(b.nome);
function telaFunil() {
  const chips = [['funil', 'Em andamento'], ['pausado', 'Pausados'], ['perdido', 'Perdidos']].map(([k, n]) => `<button class="chip" data-a="filtro" data-id="${k}" aria-pressed="${filtroFunil === k}">${n} <span class="mut">${S.contas.filter(c => k === 'funil' ? FUNIL.includes(c.etapa) : c.etapa === k).length}</span></button>`).join('');
  let miolo;
  if (filtroFunil === 'funil') {
    miolo = `<div class="colunas">${FUNIL.map(e => { const l = filtraBusca(S.contas.filter(c => c.etapa === e)).sort(ordemProx); return `<section class="coluna"><h2>${NOME_ETAPA[e]} <span>${l.length}</span></h2>${l.map(cartao).join('') || '<p class="vazio">Ninguém aqui.</p>'}</section>`; }).join('')}</div>`;
  } else {
    const l = filtraBusca(S.contas.filter(c => c.etapa === filtroFunil)).sort((a, b) => a.nome.localeCompare(b.nome));
    miolo = `<section class="bloco">${l.length ? `<ul class="lista">${l.map(c => `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(c.id)}"><b>${esc(c.nome)}</b><span>${esc([c.segmento, c.cidade].filter(Boolean).join(' · '))}${c.prox ? ' · ' + esc(c.prox) : ''}</span></a>${c.proxData ? `<span class="mut">${quando(c.proxData)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="vazio">Ninguém aqui.</p>'}</section>`;
  }
  return `<div class="cab"><div><p class="eyebrow">Quem pode virar cliente</p><h1 class="tit">Funil</h1></div><a class="btn" href="#nova">Novo contato</a></div>
   <div class="filtros">${chips}<input class="busca" type="search" placeholder="Buscar nome, cidade ou ramo" aria-label="Buscar" value="${esc(buscaTxt)}" data-in="busca"></div>${miolo}`;
}

/* Clientes */
function situacaoMes(c) {
  const ref = refMes(hoje());
  const p = S.pagtos.find(x => x.conta === c.id && x.ref === ref && x.tipo === 'Mensalidade' && !x.dispensado);
  const atr = S.pagtos.filter(x => x.conta === c.id && situacaoPg(x) === 'atrasado');
  if (atr.length) return { tag: '<span class="tag ruim">atrasado</span>', p: atr[0] };
  if (!p) return { tag: c.mensal && c.diaPag ? '<span class="tag neutra">sem cobrança</span>' : '<span class="tag">completar</span>', p: null };
  if (p.pago) return { tag: '<span class="tag bom">pago</span>', p: null };
  return { tag: `<span class="tag neutra">vence ${fd(p.venc)}</span>`, p };
}
function telaClientes() {
  const linha = c => {
    const s = situacaoMes(c);
    return `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(c.id)}"><b>${esc(c.nome)}</b><span>${esc((c.servicos || []).join(', ') || 'serviço a definir')} · ${c.mensal ? brl(c.mensal) + '/mês' : 'valor a definir'}${c.diaPag ? ' · dia ' + esc(c.diaPag) : ''}</span></a>${c.etapa === 'cliente' ? s.tag : ''}${s.p ? `<button class="btn g s" data-a="recebi" data-id="${esc(s.p.id)}">Recebi</button>` : ''}</li>`;
  };
  const ativos = filtraBusca(S.contas.filter(c => c.etapa === 'cliente')).sort((a, b) => a.nome.localeCompare(b.nome));
  const pausados = filtraBusca(S.contas.filter(c => c.etapa === 'pausado')).sort((a, b) => a.nome.localeCompare(b.nome));
  return `<div class="cab"><div><p class="eyebrow">Quem paga a M8</p><h1 class="tit">Clientes</h1></div><input class="busca" type="search" placeholder="Buscar" aria-label="Buscar" value="${esc(buscaTxt)}" data-in="busca"></div>
   <section class="bloco"><h2>Ativos <small>${ativos.length}</small></h2>${ativos.length ? `<ul class="lista">${ativos.map(linha).join('')}</ul>` : '<p class="vazio">Nenhum cliente ativo ainda.</p>'}</section>
   <section class="bloco"><h2>Pausados <small>${pausados.length}</small></h2>${pausados.length ? `<ul class="lista">${pausados.map(linha).join('')}</ul>` : '<p class="vazio">Ninguém pausado.</p>'}</section>`;
}

/* Pagamentos */
function telaPagamentos() {
  const ref = mesVisto || refMes(hoje());
  const l = S.pagtos.filter(p => p.ref === ref || (!p.ref && p.venc && refMes(p.venc) === ref)).sort((a, b) => (a.venc || '').localeCompare(b.venc || ''));
  const prev = l.filter(p => !p.dispensado).reduce((s, p) => s + (p.valor || 0), 0);
  const rec = l.filter(p => p.pago).reduce((s, p) => s + (p.valor || 0), 0);
  const tag = p => { const s = situacaoPg(p); return s === 'pago' ? `<span class="tag bom">pago ${fd(p.pago)}</span>` : s === 'atrasado' ? '<span class="tag ruim">atrasado</span>' : s === 'dispensado' ? '<span class="tag neutra">dispensado</span>' : `<span class="tag neutra">vence ${fd(p.venc)}</span>`; };
  return `<div class="cab"><div><p class="eyebrow">Cobranças</p><h1 class="tit">Pagamentos</h1></div>
    <div class="mes"><button class="btn g s" data-a="mes" data-id="-1" aria-label="Mês anterior">‹</button><b>${nomeMes(ref)}</b><button class="btn g s" data-a="mes" data-id="1" aria-label="Próximo mês">›</button></div></div>
   <div class="kpis"><div class="kpi"><small>Previsto</small><b>${brl(prev) || 'R$ 0'}</b></div><div class="kpi"><small>Recebido</small><b>${brl(rec) || 'R$ 0'}</b></div><div class="kpi"><small>Falta</small><b>${brl(prev - rec) || 'R$ 0'}</b></div></div>
   <section class="bloco"><h2>Cobranças do mês <button class="btn g s" data-a="novaCobranca">Nova cobrança</button></h2>
   ${l.length ? `<ul class="lista">${l.map(p => { const c = conta(p.conta) || { nome: '?' }; return `<li class="item"><a class="item-txt card-link" href="#conta/${encodeURIComponent(p.conta)}"><b>${esc(c.nome)}</b><span>${esc(p.tipo || 'Cobrança')} · <span class="valor">${brl(p.valor)}</span>${p.obs ? ' · ' + esc(p.obs) : ''}</span></a>${tag(p)}<button class="btn g s" data-a="editaPg" data-id="${esc(p.id)}">${p.pago || p.dispensado ? 'Ver' : 'Recebi'}</button></li>`; }).join('')}</ul>` : '<p class="vazio">Nenhuma cobrança neste mês. As mensalidades aparecem sozinhas no começo do mês para quem tem valor e dia de pagamento.</p>'}</section>`;
}

/* Caixa: saldo e movimentações da conta da M8.
   O saldo parte da última conferência (o saldo que o banco mostrava naquele dia).
   Entram depois dela: recebimentos marcados nos Pagamentos e os lançamentos feitos aqui. */
let mesCaixa = null;
function ancora() { return S.movs.filter(m => m.tipo === 'saldo').sort((a, b) => (b.data + (b.criado || '')).localeCompare(a.data + (a.criado || '')))[0] || null; }
function linhasCaixa() {
  const a = ancora();
  const l = S.movs.filter(m => m.tipo !== 'saldo').map(m => ({ id: m.id, data: m.data, valor: m.tipo === 'saida' ? -m.valor : m.valor, desc: m.desc, cat: m.cat, conta: m.conta, mov: m }));
  for (const p of S.pagtos) if (p.pago && !p.dispensado && !p.foraDoCaixa) {
    const c = conta(p.conta);
    l.push({ id: 'pg-' + p.id, data: p.pago, valor: p.valor || 0, desc: (c ? c.nome : 'Cliente') + ' · ' + (p.tipo || 'Cobrança') + (p.ref && p.tipo === 'Mensalidade' ? ' de ' + MESES[+p.ref.slice(5) - 1] : ''), cat: 'Cliente', conta: p.conta, pg: p });
  }
  l.sort((x, y) => x.data.localeCompare(y.data) || String(x.id).localeCompare(String(y.id)));
  // sem conferência: o saldo sai só dos lançamentos, a partir de zero
  let sd = a ? a.valor : 0; for (const x of l) { if (!a || x.data > a.data) { sd += x.valor; x.saldo = sd; } }
  return { a, l };
}
function telaCaixa() {
  const ref = mesCaixa || refMes(hoje());
  const { a, l } = linhasCaixa();
  const doMes = l.filter(x => refMes(x.data) === ref);
  const ent = doMes.filter(x => x.valor > 0).reduce((s, x) => s + x.valor, 0);
  const sai = doMes.filter(x => x.valor < 0).reduce((s, x) => s - x.valor, 0);
  const saldo = (a ? a.valor : 0) + l.filter(x => !a || x.data > a.data).reduce((s, x) => s + x.valor, 0);
  const sinal = v => (v < 0 ? '− ' : '+ ') + brl(Math.abs(v));
  const linha = x => `<li class="item"><button class="item-txt card-link linha-btn" data-a="${x.pg ? 'editaPg' : 'editaMov'}" data-id="${esc(x.pg ? x.pg.id : x.id)}"><b>${esc(x.desc || 'Sem motivo')}</b><span>${fd(x.data)} · ${x.pg ? 'Recebimento de cliente' : x.valor < 0 ? 'Saída' : 'Entrada'}${a && x.data <= a.data ? ' · antes da conferência' : ''}</span></button><span class="valor ${x.valor < 0 ? 'saida' : 'entrada'}">${sinal(x.valor)}</span>${x.saldo != null ? `<span class="mut saldo-linha">${brl(x.saldo)}</span>` : ''}</li>`;
  const conf = S.movs.filter(m => m.tipo === 'saldo' && refMes(m.data) === ref);
  return `<div class="cab"><div><p class="eyebrow">Conta da M8</p><h1 class="tit">Caixa</h1></div>
</div>
   <div class="kpis">
    <div class="kpi"><small>Saldo agora</small><b>${brl(saldo) || 'R$ 0'}</b>${a ? `<small>conferido com o banco em ${fd(a.data)} · <button class="link" data-a="conferir">conferir de novo</button></small>` : `<small>pela soma dos lançamentos · <button class="link" data-a="conferir">acertar com o banco</button></small>`}</div>
    <div class="kpi"><small>Entrou em ${MESES[+ref.slice(5) - 1]}</small><b>${brl(ent) || 'R$ 0'}</b></div>
    <div class="kpi"><small>Saiu em ${MESES[+ref.slice(5) - 1]}</small><b>${brl(sai) || 'R$ 0'}</b></div>
   </div>
   <section class="bloco"><h2>Lançamentos</h2>
    <div class="campos" id="lform">
     <div class="c full"><span class="mut">Entrada ou saída?</span><div class="seg" role="radiogroup" aria-label="Entrada ou saída">
      <label class="seg-ent"><input type="radio" name="ltipo" value="entrada">Entrada</label><label class="seg-sai"><input type="radio" name="ltipo" value="saida">Saída</label></div></div>
     <label class="c">Valor (R$)<input name="lvalor" inputmode="decimal" placeholder="0,00" data-enter="lancar"></label>
     <label class="c">Dia<input name="ldata" type="date" value="${hoje()}"></label>
     <label class="c full">Motivo<input name="lmotivo" placeholder="Ex.: DAS do MEI, assinatura do Claude, reembolso da Meta" data-enter="lancar"></label>
    </div><div class="acoes"><button class="btn" data-a="lancar" type="button">Lançar</button></div><p></p></section>
   <section class="bloco"><h2><span class="mes"><button class="btn g s" data-a="mesCx" data-id="-1" aria-label="Mês anterior">‹</button><span class="mes-nome">${nomeMes(ref)}</span><button class="btn g s" data-a="mesCx" data-id="1" aria-label="Próximo mês">›</button></span><small>saldo depois de cada um</small></h2>
    ${doMes.length || conf.length ? `<ul class="lista">${[...doMes].reverse().map(linha).join('')}${conf.map(m => `<li class="item"><button class="item-txt card-link linha-btn" data-a="editaMov" data-id="${esc(m.id)}"><b>Saldo conferido com o banco</b><span>${fd(m.data)}</span></button><span class="valor">${brl(m.valor)}</span></li>`).join('')}</ul>` : '<p class="vazio">Nada lançado neste mês. Os recebimentos marcados em Pagamentos aparecem aqui sozinhos.</p>'}</section>`;
}
function janelaMov(m) {
  const novo = !S.movs.includes(m);
  const saldo = m.tipo === 'saldo';
  const corpo = saldo
    ? `<label class="c">Saldo no banco (R$)<input name="valor" inputmode="decimal" value="${m.valor != null ? esc(String(m.valor).replace('.', ',')) : ''}" data-enter="jok"></label><label class="c">Dia<input name="data" type="date" value="${esc(m.data || hoje())}"></label>`
    : `<label class="c">Entrada ou saída<select name="tipo"><option value="entrada"${m.tipo === 'entrada' ? ' selected' : ''}>Entrada</option><option value="saida"${m.tipo === 'saida' ? ' selected' : ''}>Saída</option></select></label>
       <label class="c">Valor (R$)<input name="valor" inputmode="decimal" value="${m.valor != null ? esc(String(m.valor).replace('.', ',')) : ''}" data-enter="jok"></label>
       <label class="c full">Motivo<input name="desc" value="${esc(m.desc)}" data-enter="jok"></label>
       <label class="c">Dia<input name="data" type="date" value="${esc(m.data || hoje())}"></label>`;
  janela.ok = () => {
    const v = num(valJ('valor'));
    if (v == null || (!saldo && v <= 0)) { toast(saldo ? 'Falta o saldo' : 'Falta o valor'); return; }
    m.valor = Math.abs(v) * (saldo && v < 0 ? -1 : 1); m.data = valJ('data') || hoje();
    if (!saldo) { m.desc = valJ('desc'); m.tipo = valJ('tipo') === 'saida' ? 'saida' : 'entrada'; }
    m.por = me ? me.nome : '';
    if (novo) S.movs.push(m);
    agenda(); fecha(); render(); toast(saldo ? 'Saldo conferido' : 'Lançamento salvo');
  };
  janela(saldo ? 'Conferir saldo' : 'Lançamento',
    saldo ? 'Abra o app do banco e digite o saldo de hoje. A conta do app recomeça daqui.' : '',
    corpo, `${novo ? '' : `<button class="btn g perigo" data-a="apagaMov" data-id="${esc(m.id)}" type="button">Apagar</button>`}<button class="btn g" data-a="fechar" type="button">Cancelar</button><button class="btn" data-a="jok" type="button">Salvar</button>`);
}

/* Ficha */
function campos(c) {
  const chk = SERVICOS.map(s => `<label><input type="checkbox" name="servicos" value="${esc(s)}"${(c.servicos || []).includes(s) ? ' checked' : ''}>${esc(s)}</label>`).join('');
  const orig = ['', ...ORIGENS].map(o => `<option${(c.origem || '') === o ? ' selected' : ''}>${esc(o)}</option>`).join('');
  return `<div class="campos" id="form">
   <label class="c full">Nome do negócio<input name="nome" value="${esc(c.nome)}" data-enter="salvar"></label>
   <label class="c">Pessoa<input name="pessoa" value="${esc(c.pessoa)}" data-enter="salvar"></label>
   <label class="c">WhatsApp<input name="tel" inputmode="tel" value="${esc(fone(c.tel))}" data-enter="salvar"></label>
   <label class="c">Cidade<input name="cidade" value="${esc(c.cidade)}" data-enter="salvar"></label>
   <label class="c">Ramo<input name="segmento" value="${esc(c.segmento)}" data-enter="salvar"></label>
   <label class="c">Como chegou<select name="origem">${orig}</select></label>
   <label class="c">Instagram<input name="instagram" value="${esc(c.instagram)}" autocapitalize="none" data-enter="salvar"></label>
   <div class="c full"><span class="mut">Serviços</span><div class="checks">${chk}</div></div>
   <label class="c">Mensalidade (R$)<input name="mensal" inputmode="decimal" value="${c.mensal != null ? esc(String(c.mensal).replace('.', ',')) : ''}" placeholder="a definir" data-enter="salvar"></label>
   <label class="c">Dia do pagamento<input name="diaPag" inputmode="numeric" value="${esc(c.diaPag)}" placeholder="1 a 31" data-enter="salvar"></label>
   <label class="c">Início<input name="inicio" type="date" value="${esc(c.inicio)}"></label>
   <label class="c">Fim da fidelidade<input name="fimFid" type="date" value="${esc(c.fimFid)}"></label>
   <label class="c full">Observações<textarea name="obs" rows="3">${esc(c.obs)}</textarea></label>
  </div><div class="acoes"><button class="btn" data-a="salvar" type="button">Salvar dados</button>${c.id ? '<button class="btn g perigo" data-a="apagar" type="button">Apagar</button>' : ''}</div><p></p>`;
}
function telaConta(id) {
  const c = conta(id);
  if (!c) return `<a class="voltar" href="#funil">‹ Voltar</a><section class="bloco"><p class="vazio">Não achei esse contato. Pode ter sido apagado em outro aparelho.</p></section>`;
  const volta = FUNIL.includes(c.etapa) || c.etapa === 'perdido' ? '#funil' : '#clientes';
  const etapas = ETAPAS.map(([k, n]) => `<button data-a="etapa" data-id="${k}" aria-pressed="${c.etapa === k}">${n}</button>`).join('');
  const pg = S.pagtos.filter(p => p.conta === id).sort((a, b) => (b.venc || '').localeCompare(a.venc || ''));
  const notas = notasDe(id);
  const h = hoje();
  const z = zap(c.tel);
  return `<a class="voltar" href="${volta}">‹ Voltar</a>
  <div class="ficha-cab"><div><p class="eyebrow">${esc([c.segmento, c.cidade].filter(Boolean).join(' · ') || NOME_ETAPA[c.etapa])}</p><h1 class="tit">${esc(c.nome)}</h1>
   ${c.pessoa ? `<p class="mut">${esc(c.pessoa)}${c.tel ? ' · ' + esc(fone(c.tel)) : ''}</p>` : c.tel ? `<p class="mut">${esc(fone(c.tel))}</p>` : ''}
   <div class="etapas" role="group" aria-label="Etapa">${etapas}</div></div>
   <div class="acoes">${z ? `<a class="btn g" href="${esc(z)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${c.instagram ? `<a class="btn g" href="https://instagram.com/${esc(String(c.instagram).replace(/^@|https?:\/\/(www\.)?instagram\.com\//g, '').replace(/\/$/, ''))}" target="_blank" rel="noopener">Instagram</a>` : ''}</div></div>
  <div class="prox-box"><p class="eyebrow">Próximo passo${c.proxData ? ' · ' + (c.proxData < h ? 'atrasado, era ' : '') + quando(c.proxData) : ''}</p>
   <p>${c.prox ? esc(c.prox) : 'Nenhum definido. Quem não tem próximo passo fica esquecido.'}</p>
   <div class="acoes">${c.prox ? '<button class="btn bronze" data-a="feito">Feito</button>' : ''}<button class="btn g" data-a="proximo">${c.prox ? 'Mudar' : 'Definir próximo passo'}</button></div></div>
  <div class="grade2"><div>
   <section class="bloco"><h2>Histórico</h2>
    <div class="nota-nova"><textarea id="notaTxt" rows="1" placeholder="O que aconteceu?" aria-label="Nova anotação"></textarea><button class="btn s" data-a="anotar" type="button">Anotar</button></div>
    ${notas.length ? notas.map(n => `<div class="nota">${esc(n.texto)}<small>${fd(n.data)}${n.autor ? ' · ' + esc(n.autor) : ''}</small></div>`).join('') : '<p class="vazio">Nada anotado ainda.</p>'}</section>
   <section class="bloco"><h2>Pagamentos <button class="btn g s" data-a="novaCobranca" data-id="${esc(id)}">Nova cobrança</button></h2>
    ${pg.length ? `<ul class="lista">${pg.map(p => { const s = situacaoPg(p); return `<li class="item"><div class="item-txt"><b>${esc(p.tipo || 'Cobrança')}${p.ref ? ' · ' + esc(nomeMes(p.ref)) : ''}</b><span>${brl(p.valor)}${p.venc ? ' · vence ' + fd(p.venc) : ''}${p.obs ? ' · ' + esc(p.obs) : ''}</span></div>${s === 'pago' ? `<span class="tag bom">pago ${fd(p.pago)}</span>` : s === 'atrasado' ? '<span class="tag ruim">atrasado</span>' : s === 'dispensado' ? '<span class="tag neutra">dispensado</span>' : ''}<button class="btn g s" data-a="editaPg" data-id="${esc(p.id)}">${p.pago || p.dispensado ? 'Ver' : 'Recebi'}</button></li>`; }).join('')}</ul>` : '<p class="vazio">Nenhuma cobrança.</p>'}</section>
  </div><div>
   <section class="bloco"><h2>Dados</h2>${campos(c)}</section>
  </div></div>`;
}
function telaNova() {
  return `<a class="voltar" href="#funil">‹ Voltar</a><div class="cab"><div><p class="eyebrow">Funil</p><h1 class="tit">Novo contato</h1></div></div>
   <section class="bloco">${campos({ etapa: 'contato' })}</section>`;
}

/* ---------- janelas (modal) ---------- */
function janela(titulo, texto, corpo, botoes) {
  const m = $('#modal');
  m.innerHTML = `<div class="janela" role="dialog" aria-modal="true" aria-labelledby="jt"><h2 id="jt">${esc(titulo)}</h2>${texto ? `<p>${esc(texto)}</p>` : ''}<div class="campos" id="jform">${corpo || ''}</div><div class="acoes">${botoes}</div></div>`;
  m.hidden = false;
  setTimeout(() => { const i = m.querySelector('input,textarea,select'); if (i) i.focus(); }, 30);
}
const fecha = () => { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; janela.ok = null; };
const valJ = n => { const el = $('#jform [name="' + n + '"]'); return el ? el.value.trim() : ''; };
function pede(titulo, texto, corpo, rotulo, ok) { janela.ok = ok; janela(titulo, texto, corpo, `<button class="btn g" data-a="fechar" type="button">Cancelar</button><button class="btn" data-a="jok" type="button">${esc(rotulo)}</button>`); janela.ok = ok; }

function janelaProximo(c, depoisDeFeito) {
  pede(depoisDeFeito ? 'E agora?' : 'Próximo passo', depoisDeFeito ? 'Qual é o próximo passo com ' + c.nome + '?' : '',
    `<label class="c full">O que fazer<input name="prox" value="${depoisDeFeito ? '' : esc(c.prox)}" placeholder="Ex.: ligar para marcar a call" data-enter="jok"></label>
     <label class="c full">Quando<input name="proxData" type="date" value="${depoisDeFeito ? somaDias(hoje(), 3) : esc(c.proxData || somaDias(hoje(), 1))}"></label>`,
    'Salvar', () => {
      const t = valJ('prox');
      c.prox = t; c.proxData = t ? (valJ('proxData') || null) : null; c.atualizado = hoje();
      agenda(); fecha(); render(); toast(t ? 'Próximo passo salvo' : 'Sem próximo passo');
    });
}
function janelaPg(p) {
  const c = conta(p.conta) || { nome: '' };
  const ehNovo = !S.pagtos.includes(p);
  const opcoesConta = S.contas.filter(x => ativo(x)).sort((a, b) => a.nome.localeCompare(b.nome)).map(x => `<option value="${esc(x.id)}"${x.id === p.conta ? ' selected' : ''}>${esc(x.nome)}</option>`).join('');
  const corpo = `${ehNovo && !p.conta ? `<label class="c full">Cliente<select name="conta">${opcoesConta}</select></label>` : ''}
    <label class="c">Tipo<select name="tipo">${['Mensalidade', 'Implantação', 'Outro'].map(t => `<option${(p.tipo || 'Outro') === t ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="c">Valor (R$)<input name="valor" inputmode="decimal" value="${p.valor != null ? esc(String(p.valor).replace('.', ',')) : ''}"></label>
    <label class="c">Vencimento<input name="venc" type="date" value="${esc(p.venc || hoje())}"></label>
    <label class="c">Pago em<input name="pago" type="date" value="${esc(p.pago || (ehNovo ? '' : hoje()))}"></label>
    <label class="c full">Observação<input name="obs" value="${esc(p.obs)}" placeholder="Ex.: Pix no CNPJ" data-enter="jok"></label>`;
  janela.ok = () => {
    const valor = num(valJ('valor'));
    if (valor == null) { toast('Falta o valor'); return; }
    if (ehNovo && !p.conta) p.conta = valJ('conta');
    if (!p.conta) { toast('Escolha o cliente'); return; }
    p.tipo = valJ('tipo'); p.valor = valor; p.venc = valJ('venc') || null; p.pago = valJ('pago') || null; p.obs = valJ('obs');
    if (!p.ref && p.venc) p.ref = refMes(p.venc);
    if (p.pago) p.dispensado = false;
    if (ehNovo) S.pagtos.push(p);
    agenda(); fecha(); render(); toast(p.pago ? 'Pagamento registrado' : 'Cobrança salva');
  };
  janela(ehNovo ? 'Nova cobrança' : (c.nome || 'Cobrança'), ehNovo ? '' : (p.tipo || 'Cobrança') + (p.ref ? ' de ' + nomeMes(p.ref) : ''), corpo,
    `${!ehNovo && !p.pago ? `<button class="btn g perigo" data-a="dispensa" data-id="${esc(p.id)}" type="button">${p.dispensado ? 'Voltar a cobrar' : 'Dispensar'}</button>` : ''}<button class="btn g" data-a="fechar" type="button">Cancelar</button><button class="btn" data-a="jok" type="button">Salvar</button>`);
}

/* ---------- ações ---------- */
function lerForm() {
  const f = $('#form'); const v = n => { const el = f.querySelector('[name="' + n + '"]'); return el ? el.value.trim() : ''; };
  return {
    nome: v('nome'), pessoa: v('pessoa'), tel: v('tel').replace(/\D/g, ''), cidade: v('cidade'), segmento: v('segmento'), origem: v('origem'), instagram: v('instagram'),
    servicos: [...f.querySelectorAll('[name=servicos]:checked')].map(x => x.value), mensal: num(v('mensal')), diaPag: v('diaPag').replace(/\D/g, '').slice(0, 2),
    inicio: v('inicio') || null, fimFid: v('fimFid') || null, obs: v('obs')
  };
}
function nota(contaId, texto) { S.notas.push({ id: novoId(), conta: contaId, data: hoje(), hora: new Date().toTimeString().slice(0, 5), texto, autor: me ? me.nome : '' }); }

const ACOES = {
  async entrar() {
    const login = ($('#lg').value || '').trim().toLowerCase(), senha = $('#sn').value;
    const er = $('#erro'); er.textContent = '';
    if (!login || !senha) { er.textContent = 'Preencha usuário e senha.'; return; }
    try {
      const j = await auth('password', { email: login + DOM, password: senha });
      const r = await fetch(NUVEM.url + '/rest/v1/perfis?select=nome,papel,login,ativo&id=eq.' + j.user.id, { headers: { apikey: NUVEM.key, Authorization: 'Bearer ' + j.access_token } });
      const p = (await r.json())[0];
      if (!p || !p.ativo) { er.textContent = 'Este acesso está bloqueado.'; ses = null; grava(SES, null); return; }
      if (ler(KEY + '-uid', '') !== j.user.id) limpaLocal();
      grava(KEY + '-uid', j.user.id);
      me = { nome: p.nome, papel: p.papel, login: p.login }; grava(KEY + '-me', me);
      location.hash = '#hoje'; render(); sync();
    } catch (e) { er.textContent = e.status === 400 ? 'Usuário ou senha errados.' : 'Sem conexão. Tente de novo.'; }
  },
  async sair() {
    try { await sync(); } catch (e) { }
    const t = ses && ses.access_token;
    if (t) fetch(NUVEM.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: NUVEM.key, Authorization: 'Bearer ' + t } }).catch(() => { });
    ses = null; grava(SES, null); me = null; grava(KEY + '-me', null); limpaLocal(); render();
  },
  filtro(id) { filtroFunil = id; render(); },
  mes(n) { mesVisto = mesMais(mesVisto || refMes(hoje()), +n); render(); },
  salvar() {
    const d = lerForm();
    if (!d.nome) { toast('Falta o nome do negócio'); return; }
    if (d.diaPag && (+d.diaPag < 1 || +d.diaPag > 31)) { toast('Dia do pagamento vai de 1 a 31'); return; }
    const { r, id } = rota();
    if (r === 'nova') {
      const c = { id: novoId(), etapa: 'contato', criado: hoje(), ...d, prox: '', proxData: null };
      S.contas.push(c); nota(c.id, 'Contato criado.'); agenda(); location.hash = '#conta/' + encodeURIComponent(c.id); toast('Contato criado. Defina o próximo passo.');
      return;
    }
    const c = conta(id); if (!c) return;
    Object.assign(c, d, { atualizado: hoje() });
    if (geraMensalidades()) { }
    agenda(); render(); toast('Dados salvos');
  },
  apagar() {
    const c = conta(rota().id); if (!c) return;
    pede('Apagar ' + c.nome + '?', 'Some do funil, dos clientes e dos pagamentos, em todos os aparelhos. Se só não deu certo, prefira marcar como Perdido.', '', 'Apagar', () => {
      S.contas = S.contas.filter(x => x.id !== c.id); S.notas = S.notas.filter(x => x.conta !== c.id); S.pagtos = S.pagtos.filter(x => x.conta !== c.id);
      agenda(); fecha(); location.hash = '#funil'; toast('Apagado');
    });
  },
  etapa(e) {
    const c = conta(rota().id); if (!c || c.etapa === e) return;
    const antes = c.etapa;
    const aplica = motivo => {
      c.etapa = e; c.atualizado = hoje();
      if (e === 'cliente' && !c.inicio) c.inicio = hoje();
      nota(c.id, 'Etapa: ' + NOME_ETAPA[antes] + ' → ' + NOME_ETAPA[e] + (motivo ? '. ' + motivo : '.'));
      if (e === 'perdido') { c.prox = ''; c.proxData = null; }
      geraMensalidades(); agenda(); fecha(); render();
      toast(e === 'cliente' ? (c.mensal && c.diaPag ? 'Cliente! A mensalidade entra sozinha todo mês.' : 'Cliente! Preencha a mensalidade e o dia do pagamento.') : 'Agora em ' + NOME_ETAPA[e]);
    };
    if (e === 'perdido' || e === 'pausado') pede(e === 'perdido' ? 'Por que não deu certo?' : 'Por que pausou?', 'Fica no histórico, ajuda a aprender.', `<label class="c full">Motivo<input name="motivo" placeholder="${e === 'perdido' ? 'Ex.: já tem agência' : 'Ex.: pediu para retomar em fevereiro'}" data-enter="jok"></label>`, 'Salvar', () => aplica(valJ('motivo')));
    else aplica('');
  },
  feito() {
    const c = conta(rota().id); if (!c || !c.prox) return;
    nota(c.id, 'Feito: ' + c.prox);
    c.prox = ''; c.proxData = null; agenda(); render(); janelaProximo(c, true);
  },
  proximo() { const c = conta(rota().id); if (c) janelaProximo(c, false); },
  anotar() {
    const t = ($('#notaTxt').value || '').trim(); if (!t) return;
    nota(rota().id, t); agenda(); render(); toast('Anotado');
  },
  recebi(id) { const p = S.pagtos.find(x => x.id === id); if (p) janelaPg(p); },
  editaPg(id) { const p = S.pagtos.find(x => x.id === id); if (p) janelaPg(p); },
  novaCobranca(id) { const ref = mesVisto || refMes(hoje()); janelaPg({ id: novoId(), conta: id || '', tipo: id ? 'Implantação' : 'Outro', valor: null, venc: rota().r === 'pagamentos' && ref !== refMes(hoje()) ? ref + '-10' : hoje(), pago: null, criado: hoje() }); },
  dispensa(id) { const p = S.pagtos.find(x => x.id === id); if (!p) return; p.dispensado = !p.dispensado; agenda(); fecha(); render(); toast(p.dispensado ? 'Cobrança dispensada' : 'Voltou a cobrar'); },
  mesCx(n) { mesCaixa = mesMais(mesCaixa || refMes(hoje()), +n); render(); },
  lancar() {
    const f = $('#lform'); const t = f.querySelector('[name=ltipo]:checked');
    const v = num(f.querySelector('[name=lvalor]').value), motivo = f.querySelector('[name=lmotivo]').value.trim();
    if (!t) { toast('Escolha se é entrada ou saída'); return; }
    if (v == null || v <= 0) { toast('Falta o valor'); f.querySelector('[name=lvalor]').focus(); return; }
    if (!motivo) { toast('Falta o motivo'); f.querySelector('[name=lmotivo]').focus(); return; }
    const data = f.querySelector('[name=ldata]').value || hoje();
    S.movs.push({ id: novoId(), tipo: t.value, valor: Math.abs(v), desc: motivo, data, por: me ? me.nome : '', criado: new Date().toISOString() });
    mesCaixa = refMes(data); agenda(); render(); toast((t.value === 'saida' ? 'Saída' : 'Entrada') + ' lançada');
  },
  conferir() { janelaMov({ id: novoId(), tipo: 'saldo', valor: null, data: hoje(), criado: new Date().toISOString() }); },
  editaMov(id) { const m = S.movs.find(x => x.id === id); if (m) janelaMov(m); },
  apagaMov(id) { S.movs = S.movs.filter(x => x.id !== id); agenda(); fecha(); render(); toast('Apagado'); },
  fechar() { fecha(); },
  jok() { if (janela.ok) janela.ok(); }
};

/* ---------- eventos ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b) { if (e.target.id === 'modal') fecha(); return; }
  const f = ACOES[b.dataset.a]; if (!f) return;
  e.preventDefault(); f(b.dataset.id);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#modal').hidden) { fecha(); return; }
  if (e.key !== 'Enter' || e.shiftKey) return;
  const t = e.target;
  if (t.id === 'notaTxt' && !e.isComposing) { e.preventDefault(); ACOES.anotar(); return; }
  const a = t.dataset && t.dataset.enter; if (a && ACOES[a]) { e.preventDefault(); ACOES[a](); }
});
document.addEventListener('input', e => {
  if (e.target.dataset.in === 'busca') { buscaTxt = e.target.value; render(); }
});
window.addEventListener('hashchange', () => { fecha(); render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
window.addEventListener('online', () => sync());
setInterval(() => { if (!document.hidden) sync(); }, 20000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
render();
if (me && ses) sync();
