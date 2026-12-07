/* OpenPDV — camada de nuvem: login, cadastro da loja, carga dos dados e sincronização com o Supabase.
 * Roda antes do app: só libera app.js e features.js depois de entrar e carregar a loja do banco.
 * Os dois arquivos do app continuam usando localStorage; aqui o banco é a fonte da verdade e o localStorage é um cache.
 * Abra com ?offline=1 (ou deixe url/key vazios em config.js) para usar o app sem login: dados só neste navegador.
 */
(function () {
  'use strict';
  const CFG = window.OPENPDV_CONFIG, MAP = window.OpenPDVMap;
  const CORE_KEY = 'openpdv.v1', PLATFORM_KEY = 'openpdv.platform.v1', OWNER_KEY = 'openpdv.cloud.store';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rawSetItem = Storage.prototype.setItem;
  const root = () => $('#authRoot');
  let loadingTimer; // declarado antes do modo offline, que chama loadApp() logo abaixo

  function loadScript(src) {
    return new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Não foi possível carregar ' + src)); document.body.appendChild(s); });
  }
  async function loadApp() { await loadScript('app.js'); await loadScript('dispatch.js'); await loadScript('features.js'); await loadScript('whatsapp.js'); clearTimeout(loadingTimer); document.body.classList.remove('cloud-locked'); root().hidden = true; }

  if (new URLSearchParams(location.search).has('offline') || (CFG && (!CFG.url || !CFG.key))) { loadApp().catch((e) => console.error(e)); return; }
  if (!window.supabase || !CFG || !MAP) { document.body.insertAdjacentHTML('afterbegin', '<p style="padding:24px">Falha ao carregar a camada de nuvem.</p>'); return; }

  const sb = window.supabase.createClient(CFG.url, CFG.key, { db: { schema: 'openpdv' }, auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  let user = null, store = null, ids = MAP.makeIds(), shadow = null, availableStores = [];
  // token de acesso do usuário logado: o PDV o envia às funções de servidor (/api/*), que só atendem quem está logado
  window.OpenPDVAuth = { token: async () => { try { const { data } = await sb.auth.getSession(); return (data.session && data.session.access_token) || ''; } catch { return ''; } } };

  // API pequena e sem segredos para os módulos opcionais. As consultas continuam
  // protegidas pela sessão e pelas políticas RLS do Supabase.
  window.OpenPDVCloud = {
    enabled: true,
    stores: () => availableStores.map((item) => ({ ...item })),
    activeStoreId: () => store?.id || null,
    async switchStore(storeId) {
      if (!availableStores.some((item) => item.id === storeId)) throw new Error('Loja não encontrada');
      if (dirty) await flush();
      rawSetItem.call(localStorage, OWNER_KEY, storeId);
      location.reload();
    },
    async createStore(values) {
      const name = String(values?.name || '').trim(); const slug = slugify(values?.slug || name);
      if (!name || !slug) throw new Error('Informe nome e endereço da loja');
      const { data: row, error } = await sb.from('stores').insert({ name, slug, delivery_minutes: 50, pickup_minutes: 20, settings: {} }).select().single();
      if (error) throw error;
      try {
        const seed = await (await fetch(CFG.seedUrl)).json();
        const core = MAP.seedToCore(seed, { storeName: name, withMenu: true });
        const desired = MAP.toRows(core, row.id, MAP.makeIds());
        await MAP.pushDiff(sb, row.id, desired, null);
      } catch (error) { await sb.from('stores').delete().eq('id', row.id); throw error; }
      rawSetItem.call(localStorage, OWNER_KEY, row.id);
      location.reload();
    },
    async saveCourierLocation(localCourierId, point) {
      const courierId = ids.peek('couriers', localCourierId);
      if (!courierId) throw new Error('Motoboy ainda não sincronizado');
      const { error } = await sb.from('courier_locations').insert({ courier_id: courierId, latitude: point.lat, longitude: point.lng, accuracy_m: point.accuracy || null, captured_at: point.at });
      if (error) throw error;
      return true;
    },
    courierCloudId(localCourierId) { return ids.peek('couriers', localCourierId) || null; },
    async loadCourierLocations(localCourierId, limit = 120) {
      const courierId = ids.peek('couriers', localCourierId); if (!courierId) return [];
      const { data, error } = await sb.from('courier_locations').select('latitude,longitude,accuracy_m,captured_at').eq('courier_id', courierId).order('captured_at', { ascending: false }).limit(Math.min(500, Math.max(1, Number(limit) || 120)));
      if (error) throw error;
      return (data || []).reverse().map((row) => ({ lat: row.latitude, lng: row.longitude, accuracy: row.accuracy_m || 0, at: row.captured_at }));
    },
    // Caixa de entrada do WhatsApp: leitura pelo Supabase (RLS da loja); a resposta passa pelo servidor, que guarda a chave do WAHA.
    whatsapp: {
      async list(status = 'open') {
        if (!store) return [];
        const { data, error } = await sb.from('whatsapp_conversations').select('id,chat_id,customer_phone,customer_name,status,unread_count,last_message_at,last_message_preview,last_direction')
          .eq('store_id', store.id).eq('status', status === 'archived' ? 'archived' : 'open').order('last_message_at', { ascending: false }).limit(200);
        if (error) throw error; return data || [];
      },
      async messages(conversationId) {
        const { data, error } = await sb.from('whatsapp_messages').select('id,direction,kind,body,status,occurred_at')
          .eq('conversation_id', conversationId).order('occurred_at', { ascending: false }).limit(300);
        if (error) throw error; return (data || []).reverse();
      },
      async update(conversationId, patch) {
        const allowed = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => ['status', 'unread_count', 'customer_name'].includes(k)));
        const { error } = await sb.from('whatsapp_conversations').update(allowed).eq('id', conversationId).eq('store_id', store.id);
        if (error) throw error;
      },
      async reply(conversationId, text) {
        const token = await window.OpenPDVAuth.token();
        const response = await fetch('/api/waha/reply', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ conversationId, text }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Não foi possível enviar');
        return result;
      },
      subscribe(onChange) {
        if (!store) return () => {};
        const channel = sb.channel('pdv-whatsapp-' + store.id + '-' + Date.now())
          .on('postgres_changes', { event: '*', schema: 'openpdv', table: 'whatsapp_conversations', filter: 'store_id=eq.' + store.id }, () => onChange())
          .subscribe();
        return () => { sb.removeChannel(channel); };
      },
    },
  };

  // ---------- mensagens ----------
  function friendly(err) {
    const m = String((err && (err.message || err.error_description)) || err || '');
    if (/invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/email not confirmed/i.test(m)) return 'Confirme seu e-mail antes de entrar. Procure a mensagem de confirmação (e a caixa de spam).';
    if (/already registered|already been registered/i.test(m)) return 'Este e-mail já tem conta. Use “Entrar”.';
    if (/password should be at least|weak/i.test(m)) return 'Use uma senha com pelo menos 8 caracteres.';
    if (/rate limit|too many/i.test(m)) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
    if (/tempo limite|timed out|timeout|abort/i.test(m)) return 'A conexão com a nuvem demorou demais. Tente novamente.';
    if (/failed to fetch|networkerror|network request/i.test(m)) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
    if (/duplicate key|23505|slug/i.test(m)) return 'Esse endereço do catálogo já está em uso. Escolha outro.';
    return m || 'Algo deu errado. Tente de novo.';
  }
  const slugify = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

  // ---------- telas ----------
  const BRAND = (CFG && CFG.brand) || {};
  const appTitle = esc(BRAND.appName || 'OpenPDV');
  const logo = `<img class="auth-logo" src="${esc(BRAND.logo || 'assets/brand/logo.svg')}" alt="">`;
  function frame(inner) { clearTimeout(loadingTimer); root().hidden = false; document.body.classList.add('cloud-locked'); root().innerHTML = `<div class="auth-card">${logo}${inner}</div>`; }
  function showLoading(text) {
    clearTimeout(loadingTimer);
    loadingTimer = setTimeout(() => {
      const status = $('.auth-card [data-loading]', root());
      if (status) { status.textContent = text; return; }
      frame(`<h1>${appTitle}</h1><p class="auth-sub" role="status" data-loading>${esc(text)}</p>`);
    }, 350);
  }
  function showFatal(text, retry) {
    frame(`<h1>Não foi possível continuar</h1><p class="auth-msg" role="alert">${esc(text)}</p><button class="primary block" id="retry">Tentar de novo</button><button class="ghost block" id="out">Sair</button>`);
    $('#retry').onclick = retry; $('#out').onclick = logout;
  }

  function showAuth(mode = 'in', note = '') {
    const canSignup = CFG.allowSignup !== false;   // no endereço publicado o cadastro fica fechado (convite pelo painel do Supabase)
    const up = mode === 'up' && canSignup;
    frame(`<h1>${appTitle}</h1><p class="auth-sub">${up ? 'Crie sua conta para cadastrar a loja' : 'Entre para gerenciar seus pedidos'}</p>
      ${canSignup ? `<div class="seg auth-tabs" role="group" aria-label="Entrar ou criar conta"><button type="button" data-mode="in" class="${up ? '' : 'active'}" aria-pressed="${!up}">Entrar</button><button type="button" data-mode="up" class="${up ? 'active' : ''}" aria-pressed="${up}">Criar conta</button></div>` : ''}
      <form id="authForm" novalidate>
        <label class="field">E-mail<input type="email" id="authEmail" autocomplete="email" inputmode="email" required></label>
        <label class="field">Senha<input type="password" id="authPass" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="8" required></label>
        ${up ? '<p class="auth-note">Ao criar a conta, os dados da sua loja e dos seus clientes ficam guardados no projeto Supabase configurado para este PDV, acessíveis só por você. Você pode exportar ou apagar os dados de um cliente quando ele pedir.</p>' : ''}
        <p class="auth-msg ${note ? 'ok' : ''}" id="authMsg" role="alert">${esc(note)}</p>
        <button class="primary block" id="authSubmit">${up ? 'Criar conta' : 'Entrar'}</button>
        ${up ? '' : '<button type="button" class="ghost block" id="authForgot">Esqueci minha senha</button>'}
      </form>`);
    root().querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => showAuth(b.dataset.mode); });
    const msg = (t, ok) => { const el = $('#authMsg'); el.textContent = t; el.classList.toggle('ok', !!ok); };
    $('#authForm').onsubmit = async (e) => {
      e.preventDefault(); const email = $('#authEmail').value.trim(), password = $('#authPass').value;
      if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Informe um e-mail válido.');
      if (up && password.length < 8) return msg('Use uma senha com pelo menos 8 caracteres.');
      if (!password) return msg('Informe a senha.');
      const btn = $('#authSubmit'); btn.disabled = true; msg('');
      try {
        if (up) {
          const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
          if (error) throw error;
          if (data.session) return afterLogin(data.session);
          if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) throw new Error('already registered');
          return showAuth('in', 'Enviamos um e-mail de confirmação. Clique no link e depois entre aqui.');
        }
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await afterLogin(data.session);
      } catch (err) { msg(friendly(err)); btn.disabled = false; }
    };
    const forgot = $('#authForgot');
    if (forgot) forgot.onclick = async () => {
      const email = $('#authEmail').value.trim(); if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Digite seu e-mail acima e toque de novo em “Esqueci minha senha”.');
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      msg(error ? friendly(error) : 'Se o e-mail tiver conta, enviamos o link para criar uma nova senha.', !error);
    };
    $('#authEmail').focus();
  }

  function showNewPassword() {
    frame(`<h1>Nova senha</h1><p class="auth-sub">Escolha uma senha nova para sua conta</p>
      <form id="pwForm" novalidate><label class="field">Nova senha<input type="password" id="pw1" autocomplete="new-password" minlength="8" required></label><p class="auth-msg" id="authMsg" role="alert"></p><button class="primary block">Salvar nova senha</button></form>`);
    $('#pwForm').onsubmit = async (e) => {
      e.preventDefault(); const pw = $('#pw1').value; const m = $('#authMsg');
      if (pw.length < 8) { m.textContent = 'Use uma senha com pelo menos 8 caracteres.'; return; }
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) { m.textContent = friendly(error); return; }
      const { data } = await sb.auth.getSession(); afterLogin(data.session);
    };
    $('#pw1').focus();
  }

  function showOnboarding() {
    frame(`<h1>Cadastre sua loja</h1><p class="auth-sub">Logado como ${esc(user.email)}</p>
      <form id="storeForm" novalidate>
        <label class="field">Nome da loja<input id="stName" value="${esc(BRAND.name || '')}" required maxlength="80"></label>
        <label class="field">Endereço do catálogo<input id="stSlug" value="${esc(slugify(BRAND.name || 'minha-loja'))}" required maxlength="40" pattern="[a-z0-9-]+" aria-describedby="slugHelp"><span id="slugHelp" class="muted" style="font-weight:400">Só letras minúsculas, números e hífen.</span></label>
        <label class="field">WhatsApp da loja (opcional)<input id="stPhone" inputmode="tel" autocomplete="tel" placeholder="${esc((CFG.store && CFG.store.phonePlaceholder) || '(11) 90000-0000')}"></label>
        <label class="check"><input type="checkbox" id="stMenu" checked> Importar o catálogo de exemplo (produtos, complementos, bairros e formas de pagamento fictícios)</label>
        <p class="auth-msg" id="authMsg" role="alert"></p>
        <button class="primary block" id="stGo">Cadastrar loja</button><button type="button" class="ghost block" id="out">Sair</button>
      </form>`);
    let touched = false; const name = $('#stName'), slug = $('#stSlug');
    slug.oninput = () => { touched = true; }; name.oninput = () => { if (!touched) slug.value = slugify(name.value); };
    $('#out').onclick = logout;
    $('#storeForm').onsubmit = async (e) => {
      e.preventDefault(); const m = $('#authMsg'); const go = $('#stGo');
      const values = { name: name.value.trim(), slug: slugify(slug.value), phone: $('#stPhone').value.trim(), withMenu: $('#stMenu').checked };
      if (!values.name) return void (m.textContent = 'Informe o nome da loja.');
      if (!values.slug) return void (m.textContent = 'Informe o endereço do catálogo.');
      go.disabled = true; m.textContent = ''; go.textContent = 'Cadastrando…';
      try { await createStore(values, (t) => { go.textContent = t; }); } catch (err) { m.textContent = friendly(err); go.disabled = false; go.textContent = 'Cadastrar loja'; }
    };
    name.focus(); name.select();
  }

  // ---------- cadastro da loja ----------
  async function createStore(values, progress) {
    const { data: row, error } = await sb.from('stores').insert({ name: values.name, slug: values.slug, delivery_minutes: 50, pickup_minutes: 20, settings: {} }).select().single();
    if (error) throw error;
    try {
      progress(values.withMenu ? 'Importando catálogo…' : 'Preparando loja…');
      const seed = await (await fetch(CFG.seedUrl)).json();
      const core = MAP.seedToCore(seed, { storeName: values.name, withMenu: values.withMenu });
      if (values.phone) core.store.phone = values.phone;
      const idmap = MAP.makeIds(); const desired = MAP.toRows(core, row.id, idmap);
      await MAP.pushDiff(sb, row.id, desired, null);
    } catch (err) { await sb.from('stores').delete().eq('id', row.id); throw err; }   // não deixa loja pela metade
    await bootStore(row);
  }

  // ---------- carga dos dados ----------
  const QUERY_TIMEOUT_MS = 18000, BOOT_TIMEOUT_MS = 60000;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label}: tempo limite excedido`)), ms);
      Promise.resolve(promise).then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); },
      );
    });
  }

  async function runRead(makeQuery, label) {
    let lastError;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const controller = new AbortController();
      let query = makeQuery();
      if (typeof query.abortSignal === 'function') query = query.abortSignal(controller.signal);
      try {
        const result = await withTimeout(query, QUERY_TIMEOUT_MS, label);
        if (result.error) throw new Error(`${label}: ${result.error.message}`);
        return result.data || [];
      } catch (error) {
        controller.abort(); lastError = error;
        if (attempt < 2) await wait(500 * attempt);
      }
    }
    throw lastError;
  }

  async function fetchAll(table, build) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const data = await runRead(() => {
        let q = sb.from(table).select('*'); if (build) q = build(q);
        if (table !== 'product_option_groups') q = q.order('id');   // ordem estável para paginar
        return q.range(from, from + 999);
      }, `${table} (${from + 1}-${from + 1000})`);
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function fetchByParent(table, col, parentIds) {
    const out = []; const parts = []; for (let i = 0; i < parentIds.length; i += 80) parts.push(parentIds.slice(i, i + 80));
    for (let i = 0; i < parts.length; i += 6) {
      const batch = await Promise.all(parts.slice(i, i + 6).map((p) => fetchAll(table, (q) => q.in(col, p)))); batch.forEach((b) => out.push(...b));
    }
    return out;
  }
  async function hydrate(storeRow) {
    const sid = storeRow.id; const byStore = (q) => q.eq('store_id', sid);
    const cutoff = new Date(Date.now() - 90 * 864e5).toLocaleDateString('sv-SE');
    const [order_statuses, cancel_reasons, menu_categories, option_groups, products, delivery_districts, payment_types, couriers, customers, cashiers, orders] = await Promise.all([
      fetchAll('order_statuses', byStore), fetchAll('cancel_reasons', byStore), fetchAll('menu_categories', byStore), fetchAll('option_groups', byStore), fetchAll('products', byStore),
      fetchAll('delivery_districts', byStore), fetchAll('payment_types', byStore), fetchAll('couriers', byStore), fetchAll('customers', byStore), fetchAll('cashiers', byStore),
      fetchAll('orders', (q) => q.eq('store_id', sid).gte('business_day', cutoff)),
    ]);
    const gid = option_groups.map((g) => g.id), pid = products.map((p) => p.id), cid = customers.map((c) => c.id), kid = cashiers.map((c) => c.id), oid = orders.map((o) => o.id);
    const [option_items, product_variations, product_option_groups, customer_phones, customer_addresses, cashier_movements, order_items, payments, order_status_history] = await Promise.all([
      fetchByParent('option_items', 'group_id', gid), fetchByParent('product_variations', 'product_id', pid), fetchByParent('product_option_groups', 'product_id', pid),
      fetchByParent('customer_phones', 'customer_id', cid), fetchByParent('customer_addresses', 'customer_id', cid), fetchByParent('cashier_movements', 'cashier_id', kid),
      fetchByParent('order_items', 'order_id', oid), fetchByParent('payments', 'order_id', oid), fetchByParent('order_status_history', 'order_id', oid),
    ]);
    return { store: storeRow, order_statuses, cancel_reasons, menu_categories, option_groups, option_items, products, product_variations, product_option_groups, delivery_districts, payment_types,
      couriers, customers, customer_phones, customer_addresses, cashiers, cashier_movements, orders, order_items, payments, order_status_history };
  }

  async function bootStore(storeRow) {
    showLoading('Carregando catálogo, clientes e pedidos…');
    store = storeRow; ids = MAP.makeIds();
    const since = new Date(Date.now() - 5000).toISOString().replace('Z', '+00:00');   // pedidos do site criados daqui para a frente geram aviso
    const remote = await withTimeout(hydrate(storeRow), BOOT_TIMEOUT_MS, 'Carga da loja');
    const core = MAP.fromRows(remote, ids);
    if (localStorage.getItem(OWNER_KEY) !== store.id) { localStorage.removeItem(PLATFORM_KEY); rawSetItem.call(localStorage, OWNER_KEY, store.id); }
    rawSetItem.call(localStorage, CORE_KEY, JSON.stringify(core));
    shadow = MAP.shadowFrom(MAP.toRows(core, store.id, ids));
    installSync();
    await loadApp();
    decorateApp();
    startSitePolling(since);
  }

  // ---------- sincronização ----------
  let timer = null, running = false, dirty = false, failures = 0, lastOk = null, writeRevision = 0;
  function setPill(state, text) { const p = $('#syncPill'); if (!p) return; p.dataset.state = state; p.textContent = text; p.title = lastOk ? 'Último salvamento: ' + lastOk.toLocaleTimeString('pt-BR') : ''; }
  function schedule() { writeRevision++; dirty = true; setPill('pending', 'Salvando…'); clearTimeout(timer); timer = setTimeout(flush, 700); }
  async function flush() {
    if (running) return; if (!dirty) return;
    running = true; dirty = false;
    try {
      const core = JSON.parse(localStorage.getItem(CORE_KEY) || '{}');
      const desired = MAP.toRows(core, store.id, ids);
      const res = await MAP.pushDiff(sb, store.id, desired, shadow);
      shadow = res.shadow; failures = 0; lastOk = new Date(); setPill(dirty ? 'pending' : 'saved', dirty ? 'Salvando…' : 'Salvo na nuvem');
    } catch (err) {
      if (err.shadow) shadow = err.shadow; dirty = true; failures++;
      console.error('Falha ao sincronizar', err); setPill('error', navigator.onLine ? 'Erro ao salvar — tentando de novo' : 'Sem internet — tentando de novo');
      clearTimeout(timer); timer = setTimeout(flush, Math.min(30000, 2000 * failures)); running = false; return;
    }
    running = false; if (dirty) { clearTimeout(timer); timer = setTimeout(flush, 300); }
  }
  function installSync() {
    Storage.prototype.setItem = function (k) { rawSetItem.apply(this, arguments); if (this === localStorage && k === CORE_KEY) schedule(); };
    window.addEventListener('beforeunload', (e) => { if (dirty || running) { e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty) { clearTimeout(timer); flush(); } });
    window.addEventListener('online', () => { if (dirty) { clearTimeout(timer); flush(); } });
  }

  // ---------- pedidos do catálogo online: chegam pelo banco e aparecem no PDV ----------
  let watermark = null, seenAtWatermark = new Set(), polling = false, pollTimer = null;
  async function pollSiteOrders() {
    if (polling || dirty || running || !store) return;
    polling = true;
    const revision = writeRevision;
    try {
      const rows = await fetchAll('orders', (q) => q.eq('store_id', store.id).gte('updated_at', watermark));
      const fresh = rows.filter((row) => row.updated_at !== watermark || !seenAtWatermark.has(row.id));
      if (!fresh.length) return;
      const last = fresh.reduce((latest, row) => row.updated_at > latest ? row.updated_at : latest, watermark);
      const orderIds = fresh.map((r) => r.id);
      const unknownCustomers = [...new Set(fresh.map((r) => r.customer_id).filter((c) => c && ids.local('customers', c) == null))];
      const [order_items, payments, order_status_history, customers, customer_phones, customer_addresses] = await Promise.all([
        fetchByParent('order_items', 'order_id', orderIds), fetchByParent('payments', 'order_id', orderIds), fetchByParent('order_status_history', 'order_id', orderIds),
        fetchByParent('customers', 'id', unknownCustomers), fetchByParent('customer_phones', 'customer_id', unknownCustomers), fetchByParent('customer_addresses', 'customer_id', unknownCustomers),
      ]);
      if (dirty || running || revision !== writeRevision) return;   // há alterações locais ainda não enviadas: tenta de novo na próxima rodada
      const previous = localStorage.getItem(CORE_KEY) || '{}';
      const core = JSON.parse(previous);
      const added = MAP.mergeOrders(core, ids, { orders: fresh, order_items, payments, order_status_history, customers, customer_phones, customer_addresses });
      const snapshot = JSON.stringify(core);
      if (last !== watermark) seenAtWatermark = new Set();
      watermark = last;
      rows.filter((row) => row.updated_at === last).forEach((row) => seenAtWatermark.add(row.id));
      if (snapshot === previous) return;
      rawSetItem.call(localStorage, CORE_KEY, snapshot);
      shadow = MAP.shadowFrom(MAP.toRows(core, store.id, ids));
      window.dispatchEvent(new CustomEvent('openpdv:orders-synced'));
      added.forEach((saleId) => window.dispatchEvent(new CustomEvent('openpdv:incoming', { detail: { sale_id: saleId, origin: fresh.find((row) => ids.local('sales', row.id) === saleId)?.external_source || 'pdv' } })));
    } catch (err) { console.warn('Não foi possível buscar pedidos do site agora', err); }
    finally { polling = false; }
  }
  function startSitePolling(since) {
    watermark = since; clearInterval(pollTimer);
    let realtimeReady = false;
    const setPollInterval = () => {
      clearInterval(pollTimer);
      pollTimer = setInterval(pollSiteOrders, realtimeReady ? 15000 : 4000);
    };
    setPollInterval();
    sb.channel('pdv-orders-' + store.id)
      .on('postgres_changes', { event: '*', schema: 'openpdv', table: 'orders', filter: 'store_id=eq.' + store.id }, pollSiteOrders)
      .subscribe((status) => {
        realtimeReady = status === 'SUBSCRIBED';
        setPollInterval();
        if (realtimeReady) pollSiteOrders();
      });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollSiteOrders(); });
    window.addEventListener('online', pollSiteOrders);
  }

  // ---------- acabamento do app depois de carregado ----------
  function decorateApp() {
    const bar = $('.topbar-right'); if (!bar) return;
    bar.insertAdjacentHTML('afterbegin', '<span id="syncPill" class="sync-pill" data-state="saved" role="status" aria-live="polite">Salvo na nuvem</span>');
    bar.insertAdjacentHTML('beforeend', `<button type="button" class="ghost small" id="logoutBtn" title="${esc(user.email)}" aria-label="Sair da conta ${esc(user.email)}">Sair</button>`);
    $('#logoutBtn').onclick = logout;
    window.dispatchEvent(new CustomEvent('openpdv:cloud-ready'));
  }

  async function logout() {
    try { if (dirty) await flush(); } catch { /* segue */ }
    await sb.auth.signOut();
    [CORE_KEY, PLATFORM_KEY, OWNER_KEY].forEach((k) => localStorage.removeItem(k));   // não deixa dados de clientes neste navegador
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i); if (key && key.startsWith('openpdv.draft.v1:')) localStorage.removeItem(key);
    }
    location.replace(location.pathname);
  }

  // ---------- entrada ----------
  async function afterLogin(session) {
    user = session.user; showLoading('Carregando sua loja…');
    try {
      const { data: stores, error } = await sb.from('stores').select('*').order('created_at');
      if (error) throw error;
      if (!stores.length) return showOnboarding();
      availableStores = stores;
      const last = localStorage.getItem(OWNER_KEY); await bootStore(stores.find((s) => s.id === last) || stores[0]);
    } catch (err) { showFatal(friendly(err), () => afterLogin(session)); }
  }
  async function start() {
    showLoading('Conectando…');
    sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') showNewPassword(); });
    try {
      const { data, error } = await sb.auth.getSession(); if (error) throw error;
      if (location.hash.includes('type=recovery')) return;   // o evento PASSWORD_RECOVERY abre a tela de nova senha
      if (data.session) await afterLogin(data.session); else showAuth('in');
    } catch (err) { showFatal(friendly(err), start); }
  }
  start();
})();
