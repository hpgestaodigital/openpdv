/* App do entregador (celular do motoboy). Login com celular + senha criada pela loja.
 * Só fala com o banco por funções que conferem o entregador logado (courier_me, courier_deliveries,
 * courier_mark_delivered, courier_save_location). Sessão guardada com chave própria para não
 * derrubar o login do PDV quando os dois abrem no mesmo navegador. */
(() => {
  'use strict';
  const CFG = window.OPENPDV_CONFIG || {};
  if (!CFG.url || !CFG.key) { document.body.insertAdjacentHTML('beforeend', '<p style="padding:16px">App do entregador não configurado: preencha url e key do Supabase em config.js.</p>'); return; }
  const DOMAIN = 'entregador.' + (CFG.authEmailDomain || 'example.com');
  const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { storageKey: 'openpdv-entregador-auth', persistSession: true, autoRefreshToken: true }, db: { schema: 'openpdv' } });
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const digits = (v) => String(v || '').replace(/\D/g, '');
  let me = null, jobs = [], refreshTimer = null, gpsWatch = null, lastSent = 0, pendingConfirm = null, toastTimer = null;

  function toast(message, bad = false) {
    const t = $('toast'); t.textContent = message; t.className = bad ? 'bad' : ''; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }
  const friendly = (error) => {
    const m = String(error?.message || error || '');
    if (/Invalid login credentials/i.test(m)) return 'Celular ou senha incorretos.';
    if (/fetch|network/i.test(m)) return 'Sem internet. Tente de novo.';
    if (/JWT|expired/i.test(m)) return 'Sessão expirada. Entre de novo.';
    return 'Algo deu errado. Tente de novo.';
  };

  // ---------- login ----------
  function showLogin(message = '') {
    me = null; stopRefresh(); stopGps();
    $('loginView').hidden = false; $('appView').hidden = true; $('logout').hidden = true;
    $('who').textContent = 'Entre com seu celular'; $('loginError').textContent = message;
  }
  async function enter() {
    const { data, error } = await sb.rpc('courier_me');
    if (error) return showLogin(friendly(error));
    if (!data) { await sb.auth.signOut(); return showLogin('Esta conta não é de entregador. Peça o acesso na loja.'); }
    me = data;
    $('loginView').hidden = true; $('appView').hidden = false; $('logout').hidden = false;
    $('who').textContent = `${me.name} · ${me.store}`;
    await load(); startRefresh();
  }
  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const phone = digits($('phone').value).replace(/^55(?=\d{10,11}$)/, ''); const password = $('password').value;
    if (!/^[1-9]{2}9?\d{8}$/.test(phone)) { $('loginError').textContent = 'Informe o celular com DDD.'; return; }
    if (password.length < 6) { $('loginError').textContent = 'Informe a senha.'; return; }
    $('loginError').textContent = '';
    const button = event.submitter; if (button) button.disabled = true;
    try {
      const { error } = await sb.auth.signInWithPassword({ email: `${phone}@${DOMAIN}`, password });
      if (error) throw error;
      $('password').value = ''; await enter();
    } catch (error) { $('loginError').textContent = friendly(error); } finally { if (button) button.disabled = false; }
  });
  $('logout').addEventListener('click', async () => { stopGps(); await sb.auth.signOut(); showLogin(); });

  // ---------- entregas ----------
  const ICON = {
    nav: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.7 11.3 12.7 2.3a1 1 0 0 0-1.4 0l-9 9a1 1 0 0 0 0 1.4l9 9a1 1 0 0 0 1.4 0l9-9a1 1 0 0 0 0-1.4ZM14 14.5V12h-4v3H8v-4a1 1 0 0 1 1-1h5V7.5l3.5 3.5-3.5 3.5Z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5Z"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1L6.6 10.8Z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.3.5-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.4 2.4 1.5.3.2.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.7-.1 1.3Z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m9 16.2-3.5-3.5L4 14.2l5 5 11-11-1.5-1.5L9 16.2Z"/></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 7V6a5 5 0 0 1 10 0v1h3l1 15H3L4 7h3Zm2 0h6V6a3 3 0 0 0-6 0v1Z"/></svg>',
  };
  let myPos = null; // última posição conhecida do celular (para ordenar a rota)
  const coord = (job) => { const c = job.coordinates; return c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)) ? { lat: Number(c.lat), lng: Number(c.lng) } : null; };
  const place = (job) => { const c = coord(job); return c ? `${c.lat},${c.lng}` : `${job.address}, ${CFG.mapCity || ''}`; };
  // Abre o Google Maps já em navegação (no celular abre o app do Maps), saindo de onde o motoboy está.
  const navUrl = (destination, waypoints = []) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=${encodeURIComponent(destination)}${waypoints.length ? `&waypoints=${encodeURIComponent(waypoints.join('|'))}` : ''}`;
  const dist = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180));
  // Ordena as paradas pela mais próxima (a partir do celular, se a localização estiver ligada).
  function orderStops(list) {
    const withC = list.filter(coord), without = list.filter((job) => !coord(job));
    if (!withC.length) return list;
    const out = []; let cur = myPos || coord(withC[0]); const rest = [...withC];
    while (rest.length) { rest.sort((a, b) => dist(cur, coord(a)) - dist(cur, coord(b))); const next = rest.shift(); out.push(next); cur = coord(next); }
    return [...out, ...without];
  }
  function routeAllUrl(list) {
    const stops = orderStops(list.filter((job) => job.address || coord(job))).map(place);
    if (stops.length < 2) return '';
    const destination = stops.pop();
    return navUrl(destination, stops.slice(0, 9));
  }
  function payText(job) {
    const methods = [...new Set((job.payments || []).map((p) => p.method).filter(Boolean))].join(' + ');
    if (Number(job.to_collect) > 0) return `<div class="charge collect"><span>Cobrar na entrega${methods ? `<small>${esc(methods)}</small>` : ''}</span><span class="value">${brl(job.to_collect)}</span></div>`;
    return `<div class="charge paid"><span>Já está pago${methods ? `<small>${esc(methods)}</small>` : ''}</span><span class="value">${brl(job.total)}</span></div>`;
  }
  const since = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return iso ? (m < 1 ? 'agora' : `há ${m} min`) : ''; };
  function render() {
    $('count').textContent = jobs.length;
    const all = jobs.length > 1 ? routeAllUrl(jobs) : '';
    $('routeAll').hidden = !all; if (all) { $('routeAll').href = all; $('routeAll').innerHTML = `${ICON.nav} Rota com as ${jobs.length} entregas`; }
    $('list').innerHTML = jobs.length ? orderStops(jobs).map((job) => {
      const phone = digits(job.customer_phone);
      const items = (job.items || []).map((i) => `${Number(i.quantity)}× ${i.name}`).join(', ');
      const confirming = pendingConfirm === job.id;
      return `<article class="card job">
        <div class="job-head"><span class="num">Pedido #${esc(job.number)}${job.channel && !['delivery', 'site'].includes(job.channel) ? ` · ${esc(job.channel === 'food99' ? '99Food' : job.channel === 'ifood' ? 'iFood' : job.channel)}` : ''}</span><span class="since">saiu ${esc(since(job.status_entered_at))}</span></div>
        <div class="job-body">
          <h2>${esc(job.customer_name)}</h2>
          <p class="addr">${ICON.pin}<span>${esc(job.address || 'Endereço não informado')}</span></p>
          ${items ? `<p class="items">${esc(items)}</p>` : ''}
          ${job.notes ? `<p class="notes">${esc(job.notes)}</p>` : ''}
          ${payText(job)}
          <div class="actions">
            <a class="btn primary wide go" href="${esc(navUrl(place(job)))}" target="_blank" rel="noopener">${ICON.nav} Iniciar rota no Maps</a>
            ${phone ? `<a class="btn soft" href="tel:${phone}">${ICON.phone} Ligar</a><a class="btn soft" href="https://wa.me/55${phone}" target="_blank" rel="noopener">${ICON.chat} WhatsApp</a>` : ''}
            <button class="ok wide ${confirming ? 'confirm' : ''}" data-done="${esc(job.id)}">${ICON.check} ${confirming ? 'Toque de novo para confirmar' : 'Marcar como entregue'}</button>
          </div>
        </div>
      </article>`;
    }).join('') : `<div class="card empty">${ICON.bag}<p><strong>Nenhuma entrega com você agora</strong></p><p>Quando a loja despachar um pedido para você, ele aparece aqui sozinho.</p></div>`;
  }
  async function load() {
    if (!me) return;
    const { data, error } = await sb.rpc('courier_deliveries');
    if (error) { if (/JWT|expired|not_a_courier/i.test(error.message || '')) return showLogin(friendly(error)); return toast(friendly(error), true); }
    const before = new Set(jobs.map((job) => job.id));
    jobs = Array.isArray(data) ? data : [];
    const fresh = jobs.filter((job) => !before.has(job.id)).length;
    if (before.size && fresh) { toast(`${fresh} nova(s) entrega(s)`); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
    render(); $('updated').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  $('list').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-done]'); if (!button) return;
    const id = button.dataset.done;
    if (pendingConfirm !== id) { pendingConfirm = id; render(); setTimeout(() => { if (pendingConfirm === id) { pendingConfirm = null; render(); } }, 5000); return; }
    pendingConfirm = null; button.disabled = true;
    const { data, error } = await sb.rpc('courier_mark_delivered', { p_order: id });
    if (error || data !== true) { toast(error ? friendly(error) : 'Este pedido não está mais com você.', true); return load(); }
    toast('Entrega concluída'); jobs = jobs.filter((job) => job.id !== id); render(); load();
  });
  $('refresh').addEventListener('click', load);
  function startRefresh() { stopRefresh(); refreshTimer = setInterval(load, 20000); }
  function stopRefresh() { clearInterval(refreshTimer); refreshTimer = null; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) load(); });

  // ---------- localização (enquanto o app estiver aberto) ----------
  function setGpsUi(on, text) { $('gpsToggle').textContent = on ? 'Desligar' : 'Ligar'; $('gpsState').textContent = text; $('gpsToggle').closest('.gps').classList.toggle('on', on); }
  function stopGps() { if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; setGpsUi(false, 'desligada · a loja não vê onde você está'); }
  $('gpsToggle').addEventListener('click', () => {
    if (gpsWatch != null) return stopGps();
    if (!navigator.geolocation) return toast('Este celular não oferece localização', true);
    setGpsUi(true, 'procurando sinal…');
    gpsWatch = navigator.geolocation.watchPosition(async (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      const firstFix = !myPos; myPos = { lat: latitude, lng: longitude }; if (firstFix && jobs.length > 1) render();
      const at = Date.now(); if (at - lastSent < 60000) return; lastSent = at;
      const { error } = await sb.rpc('courier_save_location', { p_lat: latitude, p_lng: longitude, p_accuracy: Math.round(accuracy || 0) });
      setGpsUi(true, error ? 'falha ao enviar, tentando de novo' : `ligada · enviada às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
      if (error) lastSent = 0;
    }, (error) => { stopGps(); toast(error.code === 1 ? 'Permita o acesso à localização nas configurações do navegador.' : 'Não foi possível obter a localização.', true); }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 });
  });

  // ---------- início ----------
  sb.auth.getSession().then(({ data }) => (data.session ? enter() : showLogin())).catch(() => showLogin());
})();
