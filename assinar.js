// Assinatura eletrônica dos contratos da M8. O link é assinar.html#CODIGO
// (o código fica depois do #, que o navegador não manda para servidor nenhum).
// Sem login: a página só consegue ver e assinar o contrato daquele código (funções do banco).
'use strict';
const NUVEM = { url: 'https://sjrmxuoibugfzjcsfpli.supabase.co', key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNqcm14dW9pYnVnZnpqY3NmcGxpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0ODE0OTgsImV4cCI6MjExNDA1NzQ5OH0.yIXgFIIkMTUWEVEzcMV366-BCb6OFYwF_-kgih6JtJQ' };
const tela = document.getElementById('tela');
window.addEventListener('hashchange', () => location.reload());   // outro link aberto na mesma aba
const token = decodeURIComponent(location.hash.slice(1)).replace(/[^A-Za-z0-9_-]/g, '');

function el(tag, attrs, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat()) if (f != null) e.append(f.nodeType ? f : document.createTextNode(String(f)));
  return e;
}
// "**negrito**" vira <strong>, o resto é texto puro
function texto(s) {
  return String(s).split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map(p => p.startsWith('**') ? el('strong', null, p.slice(2, -2)) : p);
}
function blocos(ps) {
  const out = []; let ul = null;
  for (const t of ps) {
    if (t.startsWith('- ')) { if (!ul) { ul = el('ul'); out.push(ul); } ul.append(el('li', null, texto(t.slice(2)))); }
    else { ul = null; out.push(el('p', null, texto(t))); }
  }
  return out;
}
function documento(doc) {
  const d = el('div', { class: 'doc', tabindex: '0', 'aria-label': 'Texto do contrato' });
  d.append(el('p', { class: 'titulo' }, doc.titulo));
  doc.partes.forEach(t => d.append(el('p', null, texto(t))));
  for (const c of doc.clausulas) {
    if (c.anexo) d.append(el('h3', null, c.anexo));
    else d.append(el('h2', null, c.t), ...blocos(c.p));
  }
  if (doc.fecho) d.append(el('p', null, texto(doc.fecho)));
  return d;
}
async function rpc(fn, corpo) {
  const r = await fetch(NUVEM.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: NUVEM.key, Authorization: 'Bearer ' + NUVEM.key, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error((j && j.message) || 'Falha na conexão');
  return j;
}
const dataHora = iso => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'long', timeStyle: 'short' });
const papelNome = { contratada: 'pela M8 Solutions (CONTRATADA)', contratante: 'como CONTRATANTE', testemunha: 'como testemunha' };

function cpfValido(c) {
  c = c.replace(/\D/g, '');
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const dv = n => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); return (s * 10) % 11 % 10; };
  return dv(9) === +c[9] && dv(10) === +c[10];
}
const mascaraCpf = v => v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');

function mostraAssinado(a) {
  tela.replaceChildren(
    el('h1', null, a.doc.titulo.charAt(0) + a.doc.titulo.slice(1).toLowerCase()),
    el('div', { class: 'ok', role: 'status' },
      el('strong', null, 'Contrato assinado'),
      `Assinado por ${a.nome} em ${dataHora(a.assinado_em)}.`,
      a.img ? el('img', { class: 'assinado-img', src: a.img, alt: 'Assinatura de ' + a.nome }) : null,
      el('div', { class: 'codigo' }, 'Código do documento: ' + a.hash)),
    el('p', { class: 'dica' }, 'A M8 Solutions envia a você o PDF com todas as assinaturas assim que as duas partes assinarem.'),
    documento(a.doc));
}

function formulario(a) {
  const nome = el('input', { type: 'text', id: 'nome', autocomplete: 'name', value: a.nome_previsto || '', maxlength: '120' });
  const cpf = el('input', { type: 'text', id: 'cpf', inputmode: 'numeric', autocomplete: 'off', placeholder: '000.000.000-00', maxlength: '14' });
  const msgCpf = el('div', { class: 'msg', id: 'msg-cpf' });
  const canvas = el('canvas', { 'aria-label': 'Espaço para assinar com o dedo ou o mouse', tabindex: '0' });
  const vazio = el('div', { class: 'vazio' }, 'Assine aqui com o dedo');
  const li = el('input', { type: 'checkbox', id: 'li' });
  const btn = el('button', { class: 'btn', type: 'submit', disabled: true }, 'Assinar contrato');
  const msg = el('div', { class: 'msg', role: 'alert' });
  let riscos = 0;

  const ctx = canvas.getContext('2d');
  function ajusta() {
    const r = canvas.getBoundingClientRect(), k = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * k); canvas.height = Math.round(r.height * k);
    ctx.setTransform(k, 0, 0, k, 0, 0); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0C1B2E';
    riscos = 0; vazio.hidden = false; confere();
  }
  let desenhando = false, ult = null;
  const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', e => { desenhando = true; ult = pos(e); canvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.arc(ult[0], ult[1], 1.1, 0, 7); ctx.fillStyle = '#0C1B2E'; ctx.fill(); });
  canvas.addEventListener('pointermove', e => { if (!desenhando) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(...ult); ctx.lineTo(...p); ctx.stroke(); ult = p; riscos++; if (riscos > 8) { vazio.hidden = true; confere(); } });
  const fim = () => { desenhando = false; };
  canvas.addEventListener('pointerup', fim); canvas.addEventListener('pointercancel', fim);

  function confere() {
    const c = cpf.value.replace(/\D/g, '');
    msgCpf.textContent = c.length === 11 && !cpfValido(c) ? 'Confira o CPF: os números não batem.' : '';
    btn.disabled = !(nome.value.trim().length >= 3 && cpfValido(c) && riscos > 8 && li.checked);
  }
  cpf.addEventListener('input', () => { cpf.value = mascaraCpf(cpf.value); confere(); });
  nome.addEventListener('input', confere); li.addEventListener('change', confere);

  function imagem() {   // reduz para no máximo 700 px de largura, fundo transparente
    const larg = Math.min(700, canvas.width), alt = Math.round(canvas.height * larg / canvas.width);
    const c2 = document.createElement('canvas'); c2.width = larg; c2.height = alt;
    c2.getContext('2d').drawImage(canvas, 0, 0, larg, alt);
    return c2.toDataURL('image/png');
  }

  const form = el('form', { onsubmit: async e => {
    e.preventDefault(); if (btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Assinando...'; msg.textContent = '';
    try {
      const r = await rpc('contrato_assinar', { t: token, nome: nome.value.trim(), cpf: cpf.value, img: imagem() });
      mostraAssinado({ ...a, nome: nome.value.trim(), assinado_em: r.assinado_em, hash: r.hash, img: imagem() });
      window.scrollTo(0, 0);
    } catch (err) {
      msg.textContent = /CPF diferente/.test(err.message) ? 'O CPF não é o que está no contrato. Confira os números.' : /já assinado/.test(err.message) ? 'Este contrato já foi assinado por este link.' : 'Não deu para assinar agora (' + err.message + '). Confira a internet e tente de novo.';
      btn.textContent = 'Assinar contrato'; confere();
    }
  } },
    el('h2', null, 'Assinar ' + (papelNome[a.papel] || '')),
    el('div', { class: 'campo' }, el('label', { for: 'nome' }, 'Nome completo'), nome),
    el('div', { class: 'campo' }, el('label', { for: 'cpf' }, 'CPF'), cpf, msgCpf),
    el('div', { class: 'campo' }, el('label', null, 'Assinatura'),
      el('div', { class: 'quadro' }, canvas, el('div', { class: 'guia' }), vazio),
      el('div', { class: 'linha-acoes' }, el('button', { type: 'button', class: 'btn-link', onclick: () => { ctx.clearRect(0, 0, canvas.width, canvas.height); riscos = 0; vazio.hidden = false; confere(); } }, 'Apagar e assinar de novo'))),
    el('label', { class: 'check', for: 'li' }, li, el('span', null, 'Li o contrato inteiro e concordo com todas as cláusulas.')),
    btn, msg,
    el('p', { class: 'nota' }, 'Ao assinar, ficam registrados a data e a hora, o endereço de internet (IP), o aparelho usado e um código que identifica este texto. Depois de assinado, o contrato não pode ser alterado.'));

  tela.replaceChildren(
    el('h1', null, a.doc.titulo.charAt(0) + a.doc.titulo.slice(1).toLowerCase()),
    el('p', { class: 'sub' }, 'Leia o contrato com calma. Para assinar, preencha seus dados no fim da página.'),
    documento(a.doc),
    el('p', { class: 'dica' }, 'Role dentro do quadro para ler o contrato inteiro.'),
    form);
  requestAnimationFrame(ajusta);
  let larg = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - larg) > 40 && riscos === 0) { larg = window.innerWidth; ajusta(); } });
}

(async () => {
  const falha = t => tela.replaceChildren(el('p', { class: 'aviso erro' }, t));
  if (token.length < 24) return falha('Link incompleto. Abra o link exatamente como recebeu no WhatsApp.');
  try {
    const a = await rpc('contrato_ver', { t: token });
    if (!a) return falha('Este link não existe. Peça um novo para a M8 Solutions.');
    if (a.cancelado) return falha('Este link foi cancelado. A M8 Solutions vai mandar um novo.');
    if (a.assinado_em) return mostraAssinado(a);
    formulario(a);
  } catch (e) { falha('Não deu para abrir o contrato agora. Confira a internet e tente de novo.'); }
})();
