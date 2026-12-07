/* OpenPDV: caixa de entrada do WhatsApp (#/whatsapp).
 * Lista as conversas e permite RESPONDER o cliente pelo próprio PDV, com respostas rápidas.
 * - Com Supabase: as mensagens chegam pelo webhook do WAHA (/api/waha/webhook) e a resposta sai por /api/waha/reply.
 * - Modo local (sem Supabase): conversas ficam neste navegador; dá para simular um cliente e, com o WAHA ligado
 *   em Integrações, as respostas saem de verdade por /api/waha/send.
 * Nada é respondido sozinho: quem responde é o operador.
 */
(function () {
  'use strict';
  const CORE_KEY = 'openpdv.v1', PLATFORM_KEY = 'openpdv.platform.v1', LOCAL_KEY = 'openpdv.whatsapp.v1';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const route = () => (location.hash.replace(/^#\//, '').split('?')[0] || 'pedidos');
  const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
  const BRAND = (window.OPENPDV_CONFIG && window.OPENPDV_CONFIG.brand) || {};

  function notify(message, error = false) {
    const toast = $('#toast'); if (!toast) return;
    toast.textContent = message; toast.className = `toast${error ? ' error' : ''}`;
    clearTimeout(notify.timer); notify.timer = setTimeout(() => toast.classList.add('hidden'), 3200);
  }

  // ---------- fonte das conversas: nuvem (Supabase + WAHA) ou este navegador ----------
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));
  const localInbox = {
    local: true,
    data() { const d = read(LOCAL_KEY, null); return d && Array.isArray(d.conversations) ? d : { conversations: [] }; },
    save(d) { localStorage.setItem(LOCAL_KEY, JSON.stringify(d)); },
    async list(status = 'open') {
      return this.data().conversations.filter((c) => c.status === (status === 'archived' ? 'archived' : 'open'))
        .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at)).map(({ messages, ...c }) => c);
    },
    async messages(id) { return (this.data().conversations.find((c) => c.id === id)?.messages || []).slice(-300); },
    async update(id, patch) { const d = this.data(); const c = d.conversations.find((x) => x.id === id); if (c) { Object.assign(c, patch); this.save(d); } },
    push(chatId, phone, name, direction, body, status) {
      const d = this.data(); const at = new Date().toISOString();
      let c = d.conversations.find((x) => x.chat_id === chatId);
      if (!c) { c = { id: uuid(), chat_id: chatId, customer_phone: phone, customer_name: name || null, status: 'open', unread_count: 0, messages: [] }; d.conversations.push(c); }
      const message = { id: uuid(), direction, kind: 'text', body, status, occurred_at: at };
      c.messages.push(message); c.last_message_at = at; c.last_message_preview = body.slice(0, 240); c.last_direction = direction;
      if (direction === 'in') { c.unread_count += 1; c.status = 'open'; } else c.unread_count = 0;
      this.save(d); return { conversation: c, message };
    },
    async reply(id, text) {
      const c = this.data().conversations.find((x) => x.id === id); if (!c) throw new Error('Conversa não encontrada');
      const waha = read(PLATFORM_KEY, {})?.integrations?.waha || {};
      let status = 'simulated';
      if (waha.enabled) {   // WAHA ligado em Integrações: envia de verdade pelo servidor de desenvolvimento (serve.mjs)
        const response = await fetch('/api/waha/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: waha.session || 'default', chatId: c.chat_id, text }) });
        if (!response.ok) { const r = await response.json().catch(() => ({})); throw new Error(r.error || r.message || 'O WAHA não enviou a mensagem'); }
        status = 'sent';
      }
      this.push(c.chat_id, c.customer_phone, c.customer_name, 'out', text, status);
      return { sent: status === 'sent', simulated: status === 'simulated' };
    },
    simulate() {
      const samples = [['Maria Exemplo', '11987654321', 'Oi! Vocês entregam no Centro hoje?'], ['João Teste', '21998765432', 'Boa tarde, meu pedido já saiu?'], ['Ana Demo', '31991234567', 'Qual o valor da taxa de entrega para o Bairro Norte?']];
      const [name, phone, body] = samples[Math.floor(Math.random() * samples.length)];
      return this.push(`55${phone}@c.us`, phone, name, 'in', body, 'received');
    },
    subscribe(onChange) { const h = (e) => { if (e.key === LOCAL_KEY) onChange(); }; window.addEventListener('storage', h); return () => window.removeEventListener('storage', h); },
  };
  const inbox = () => (window.OpenPDVCloud && window.OpenPDVCloud.whatsapp) || localInbox;

  // ---------- estado da tela ----------
  const state = { tab: 'open', selected: null, conversations: [], messages: [], drafts: {}, unsub: null, timer: null, sending: false, loadingList: false };
  const core = () => read(CORE_KEY, {});
  const phoneOf = (c) => digits(c.customer_phone) || (/@(c\.us|s\.whatsapp\.net)$/.test(c.chat_id) ? digits(c.chat_id) : '');
  const national = (p) => (p.length >= 12 && p.startsWith('55') ? p.slice(2) : p);
  const formatPhone = (p) => { const n = national(p); return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : n.length === 10 ? `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}` : (p ? '+' + p : ''); };
  function customerOf(c) {
    const n = national(phoneOf(c)); if (n.length < 10) return null;
    return (core().customers || []).find((x) => (x.phones || []).some((p) => national(digits(p)).slice(-10) === n.slice(-10))) || null;
  }
  function who(c) {
    const customer = customerOf(c); const phone = phoneOf(c);
    const name = customer?.name || c.customer_name || (phone ? formatPhone(phone) : 'Contato do WhatsApp');
    return { name, phone, phoneText: phone ? formatPhone(phone) : 'número oculto pelo WhatsApp', customer };
  }
  const initials = (name) => String(name || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  function when(iso) {
    const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
    const sameDay = d.toLocaleDateString('sv-SE') === new Date().toLocaleDateString('sv-SE');
    return sameDay ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }
  const dayLabel = (iso) => { const d = new Date(iso); const t = new Date(); const y = new Date(Date.now() - 86400000); const k = (x) => x.toLocaleDateString('sv-SE'); return k(d) === k(t) ? 'Hoje' : k(d) === k(y) ? 'Ontem' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' }); };

  // respostas rápidas: textos do bot (Integrações) e o andamento do último pedido do cliente
  function quickReplies(c) {
    const bot = read(PLATFORM_KEY, {})?.bot || {}; const store = core().store?.name || BRAND.name || 'a loja';
    const list = [];
    const hello = [String(bot.identification || '').replace('{loja}', store).replace(/assistente virtual/i, 'atendimento'), bot.salutation].filter(Boolean).join(' ').trim();
    list.push(['Saudação', hello || `Olá! Aqui é da ${store}. Como posso ajudar?`]);
    const customer = customerOf(c);
    if (customer) {
      const db = core(); const sale = (db.sales || []).filter((s) => s.customer_id === customer.id && !s.canceled).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
      if (sale) { const st = (db.statuses || []).find((s) => s.id === sale.status_id); list.push(['Status do pedido', `Seu pedido #${sale.number} está: ${st?.name || 'em andamento'}.`]); }
    }
    const site = (window.OPENPDV_CONFIG?.publicMenuUrl || location.origin).replace(/\/$/, '') + '/c/' + (window.OPENPDV_CONFIG?.defaultMenuSlug || 'minha-loja');
    list.push(['Link do catálogo', `Você pode pedir por aqui: ${site}`]);
    if (bot.pix_message) list.push(['Pix', bot.pix_message]);
    list.push(['Um momento', 'Só um instante, já vou verificar para você.']);
    if (bot.farewell) list.push(['Despedida', bot.farewell]);
    return list;
  }

  // ---------- desenho ----------
  function shellHtml() {
    const local = !!inbox().local;
    return `<div class="page-head"><div><h1>WhatsApp</h1><p id="waSummary">Carregando conversas…</p></div><div class="row">
        <div class="seg-tabs" role="tablist" aria-label="Conversas"><button type="button" role="tab" data-wa-tab="open" aria-selected="${state.tab === 'open'}">Abertas</button><button type="button" role="tab" data-wa-tab="archived" aria-selected="${state.tab === 'archived'}">Arquivadas</button></div>
        ${local ? '<button type="button" id="waSimulate">Simular mensagem de cliente</button>' : ''}<button type="button" id="waRefresh">Atualizar</button></div></div>
      ${local ? '<div class="notice wa-local"><b>Modo local:</b> as conversas ficam só neste navegador. Com o Supabase e o webhook do WAHA ligados, as mensagens dos clientes chegam aqui sozinhas e as respostas saem pelo número da loja.</div>' : ''}
      <div class="wa-shell" id="waShell"><nav class="wa-list" id="waList" aria-label="Lista de conversas"></nav><section class="wa-chat" id="waChat" aria-label="Conversa aberta"></section></div>`;
  }

  function renderList() {
    const list = $('#waList'); if (!list) return;
    const unread = state.conversations.reduce((s, c) => s + Number(c.unread_count || 0), 0);
    $('#waSummary').textContent = `${state.conversations.length} conversa(s) ${state.tab === 'archived' ? 'arquivada(s)' : 'aberta(s)'}${unread ? ` · ${unread} não lida(s)` : ''}`;
    list.innerHTML = state.conversations.map((c) => {
      const p = who(c); const n = Number(c.unread_count || 0);
      return `<button type="button" class="wa-item ${c.id === state.selected ? 'on' : ''} ${n ? 'unread' : ''}" data-wa-open="${esc(c.id)}" aria-current="${c.id === state.selected}">
        <span class="wa-avatar" aria-hidden="true">${esc(initials(p.name))}</span>
        <span class="wa-item-main"><span class="wa-item-top"><b>${esc(p.name)}</b><time>${esc(when(c.last_message_at))}</time></span>
        <span class="wa-item-sub"><span>${c.last_direction === 'out' ? '<i class="wa-you">Você:</i> ' : ''}${esc(c.last_message_preview || '')}</span>${n ? `<span class="wa-badge" aria-label="${n} não lida(s)">${n}</span>` : ''}</span></span></button>`;
    }).join('') || `<div class="wa-empty"><b>${state.tab === 'archived' ? 'Nenhuma conversa arquivada' : 'Nenhuma conversa ainda'}</b><span>${state.tab === 'archived' ? 'Conversas arquivadas voltam para Abertas quando o cliente escreve de novo.' : 'Quando um cliente mandar mensagem para o WhatsApp da loja, ela aparece aqui.'}</span></div>`;
    $('#waShell')?.classList.toggle('has-open', !!state.selected);
  }

  function bubbles() {
    let lastDay = '';
    return state.messages.map((m) => {
      const day = dayLabel(m.occurred_at); const sep = day !== lastDay ? `<div class="wa-day"><span>${esc(day)}</span></div>` : ''; lastDay = day;
      const label = m.kind === 'audio' ? '🎤 Áudio' : m.kind === 'image' ? '🖼️ Imagem' : m.kind === 'document' ? '📎 Arquivo' : m.kind === 'other' ? 'Mídia' : '';
      const tick = m.direction === 'out' ? (m.status === 'failed' ? '<span class="wa-tick err" title="Não enviada">!</span>' : m.status === 'simulated' ? '<span class="wa-tick" title="Simulada (modo local): não foi enviada ao cliente">teste</span>' : '<span class="wa-tick" title="Enviada">✓</span>') : '';
      const text = m.body || (label ? `${label} (abra no celular para ver)` : '');
      return `${sep}<div class="wa-bubble ${m.direction === 'out' ? 'out' : 'in'}"><p>${label && m.body ? `<small>${esc(label)}</small><br>` : ''}${esc(text)}</p><span class="wa-meta"><time>${new Date(m.occurred_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>${tick}</span></div>`;
    }).join('') || '<p class="muted" style="text-align:center">Sem mensagens.</p>';
  }

  function renderChat() {
    const chat = $('#waChat'); if (!chat) return;
    const c = state.conversations.find((x) => x.id === state.selected);
    if (!c) { chat.innerHTML = '<div class="wa-empty"><b>Escolha uma conversa</b><span>Clique numa conversa para ler e responder.</span></div>'; return; }
    const p = who(c); const phone = national(p.phone);
    const waUrl = phone.length >= 10 ? `https://wa.me/55${phone}` : '';
    chat.innerHTML = `<header class="wa-chat-head"><button type="button" class="ghost wa-back" data-wa-back aria-label="Voltar para a lista">←</button><span class="wa-avatar" aria-hidden="true">${esc(initials(p.name))}</span>
        <div class="wa-chat-who"><b>${esc(p.name)}</b><span>${esc(p.phoneText)}${p.customer ? ' · cliente cadastrado' : ''}${p.customer && c.customer_name && c.customer_name !== p.name ? ` (no WhatsApp: ${esc(c.customer_name)})` : ''}</span></div>
        <div class="row wa-head-actions">${waUrl ? `<a class="btn small" href="${esc(waUrl)}" target="_blank" rel="noopener">Abrir no WhatsApp</a>` : ''}<button type="button" class="small" data-wa-archive>${c.status === 'archived' ? 'Reabrir' : 'Arquivar'}</button></div></header>
      <div class="wa-chat-body" id="waBody" aria-live="polite">${bubbles()}</div>
      <form class="wa-composer" id="waForm" autocomplete="off">
        <div class="wa-quick" aria-label="Respostas rápidas">${quickReplies(c).map(([label, text], i) => `<button type="button" class="chip-btn" data-wa-quick="${i}" title="${esc(text)}">${esc(label)}</button>`).join('')}</div>
        <div class="wa-input"><label class="sr-only" for="waText">Responder ${esc(p.name)}</label><textarea id="waText" rows="2" maxlength="4000" placeholder="Escreva a resposta… (Enter envia, Shift+Enter quebra linha)">${esc(state.drafts[c.id] || '')}</textarea><button type="submit" class="primary" id="waSend">Enviar</button></div>
      </form>`;
    const body = $('#waBody'); body.scrollTop = body.scrollHeight;
    const quick = quickReplies(c);
    $$('[data-wa-quick]', chat).forEach((b) => { b.onclick = () => { const t = $('#waText'); const add = quick[Number(b.dataset.waQuick)][1]; t.value = t.value.trim() ? `${t.value.trim()}\n${add}` : add; state.drafts[c.id] = t.value; t.focus(); }; });
    const text = $('#waText');
    text.oninput = () => { state.drafts[c.id] = text.value; };
    text.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#waForm').requestSubmit(); } };
    $('#waForm').onsubmit = (e) => { e.preventDefault(); sendReply(c.id); };
    $('[data-wa-archive]', chat).onclick = async () => {
      try { await inbox().update(c.id, { status: c.status === 'archived' ? 'open' : 'archived', unread_count: 0 }); state.selected = null; await loadList(); notify(c.status === 'archived' ? 'Conversa reaberta' : 'Conversa arquivada'); } catch (err) { notify(err.message || 'Não foi possível arquivar', true); }
    };
    $('[data-wa-back]', chat).onclick = () => { state.selected = null; renderList(); renderChat(); };
  }

  async function sendReply(id) {
    const t = $('#waText'); const text = (t?.value || '').trim(); if (!text || state.sending) return;
    state.sending = true; const btn = $('#waSend'); btn.disabled = true; btn.textContent = 'Enviando…';
    try {
      const r = await inbox().reply(id, text);
      state.drafts[id] = ''; if (t) t.value = '';
      if (r.simulated) notify('Resposta registrada (modo local: nada foi enviado ao cliente)');
      await Promise.all([loadList(true), loadMessages(id)]);
    } catch (err) { notify(err.message || 'Não foi possível enviar', true); }
    finally { state.sending = false; const b = $('#waSend'); if (b) { b.disabled = false; b.textContent = 'Enviar'; } $('#waText')?.focus(); }
  }

  async function loadMessages(id) {
    try { state.messages = await inbox().messages(id); } catch (err) { state.messages = []; notify(err.message || 'Não foi possível abrir a conversa', true); }
    if (state.selected !== id || !$('#waChat')) return;
    const body = $('#waBody');
    if (body && $('#waForm')) { const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 80; body.innerHTML = bubbles(); if (atBottom) body.scrollTop = body.scrollHeight; }   // mantém o que está sendo digitado
    else renderChat();
  }

  async function open(id) {
    state.selected = id; renderList();
    const c = state.conversations.find((x) => x.id === id);
    if (c && c.unread_count) { c.unread_count = 0; renderList(); inbox().update(id, { unread_count: 0 }).catch(() => {}); updateBadge(); }
    state.messages = []; renderChat(); await loadMessages(id);
  }

  async function loadList(quiet) {
    if (state.loadingList) return; state.loadingList = true;
    try {
      state.conversations = await inbox().list(state.tab);
      if (state.selected && !state.conversations.some((c) => c.id === state.selected)) state.selected = null;
      if (!state.selected && state.conversations.length && window.matchMedia('(min-width: 900px)').matches && !quiet) state.selected = state.conversations[0].id;
      renderList();
      if (!quiet) { renderChat(); if (state.selected) await open(state.selected); }
    } catch (err) {
      const list = $('#waList'); if (list) list.innerHTML = `<div class="wa-empty"><b>Não foi possível carregar as conversas</b><span>${esc(err.message || err)}</span><span>Confira se a migração do WhatsApp foi aplicada no Supabase.</span></div>`;
      $('#waSummary') && ($('#waSummary').textContent = 'Erro ao carregar');
    } finally { state.loadingList = false; updateBadge(); }
  }

  // atualização: tempo real (nuvem) ou outra aba (local), mais um intervalo de segurança
  async function refresh() {
    if (route() !== 'whatsapp' || !$('#waShell')) return;
    await loadList(true);
    if (state.selected) await loadMessages(state.selected);
  }

  function stop() { if (state.unsub) state.unsub(); state.unsub = null; clearInterval(state.timer); state.timer = null; }

  function render() {
    if (route() !== 'whatsapp') { stop(); return; }
    const app = $('#app'); if (!app) return;
    $$('.sidebar a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/whatsapp'));
    app.innerHTML = shellHtml();
    $$('[data-wa-tab]', app).forEach((b) => { b.onclick = () => { state.tab = b.dataset.waTab; state.selected = null; $$('[data-wa-tab]', app).forEach((x) => x.setAttribute('aria-selected', String(x === b))); loadList(); }; });
    $('#waRefresh', app).onclick = () => loadList();
    const sim = $('#waSimulate', app); if (sim) sim.onclick = async () => { const { conversation } = localInbox.simulate(); state.tab = 'open'; await loadList(true); notify('Mensagem de teste recebida'); if (!state.selected) open(conversation.id); else if (state.selected === conversation.id) loadMessages(conversation.id); };
    $('#waList', app).addEventListener('click', (e) => { const b = e.target.closest('[data-wa-open]'); if (b) open(b.dataset.waOpen); });
    stop();
    state.unsub = inbox().subscribe(() => refresh());
    state.timer = setInterval(refresh, inbox().local ? 15000 : 10000);
    loadList();
  }

  // contador de não lidas no menu lateral
  async function updateBadge() {
    const link = $('.sidebar a[href="#/whatsapp"]'); if (!link) return;
    let n = 0;
    try { n = (route() === 'whatsapp' && state.tab === 'open' ? state.conversations : await inbox().list('open')).reduce((s, c) => s + Number(c.unread_count || 0), 0); } catch { /* sem conversas ainda */ }
    let badge = $('.nav-badge', link);
    if (!n) { badge?.remove(); return; }
    if (!badge) { badge = document.createElement('span'); badge.className = 'nav-badge'; link.append(badge); }
    badge.textContent = n > 99 ? '99+' : String(n); badge.setAttribute('aria-label', `${n} mensagem(ns) não lida(s)`);
  }

  window.addEventListener('hashchange', () => setTimeout(render, 0));   // depois do app.js e do features.js
  // o app.js redesenha o quadro em alguns eventos; se a tela atual é o WhatsApp, devolve a conversa
  ['openpdv:order-updated', 'openpdv:orders-synced'].forEach((name) => window.addEventListener(name, () => setTimeout(() => { if (route() === 'whatsapp' && !$('#waShell')) render(); }, 0)));
  setInterval(() => { if (route() !== 'whatsapp') updateBadge(); }, 30000);
  setTimeout(() => { render(); updateBadge(); }, 0);
  window.OpenPDVWhatsApp = { refresh, simulate: () => localInbox.simulate() };
})();
