/* Catálogo online público — cliente final.
 * Só fala com o banco por 3 funções públicas (public_menu, place_public_order, public_order_status).
 * O servidor recalcula preço, taxa e total: o que aparece aqui é só conferência para o cliente.
 */
(function () {
  'use strict';
  const CFG = window.OPENPDV_CONFIG;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (c) => ((Number(c) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const digits = (s) => String(s || '').replace(/\D/g, '');
  // fotos: caminho relativo do banco -> endereço real (local, ou o mapa opcional assetMap do config.js)
  const ASSET_MAP = CFG.assetMap || {};
  const img = (p) => {
    if (!p) return '';
    if (/^https?:\/\//.test(p)) return p;
    const k = Object.keys(ASSET_MAP).find((x) => p.startsWith(x));
    return k ? ASSET_MAP[k] + p.slice(k.length) : (p.startsWith('/') ? p : '/' + p);
  };
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const app = $('#app');

  // ícones em SVG (sem emoji na interface)
  const ICONS = {
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', bag: '<path d="M6 8h12l-1 12H7L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>', check: '<path d="m5 12 5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    bike: '<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17 9 9h5l4.5 8M9 9 7.5 6H5M14 9l1-3h2.5"/>', store: '<path d="M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18"/><path d="M9 20v-6h6v6"/>',
  };
  const ico = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

  // Sem Supabase em config.js: modo demonstração, com a loja local do PDV deste navegador (catalogo-demo.js).
  const DEMO = !CFG.url || !CFG.key;
  if (DEMO && !window.OpenPDVCatalogDemo) { app.innerHTML = '<p class="boot">Catálogo ainda não configurado: preencha url e key do Supabase em config.js.</p>'; return; }
  const sb = DEMO ? window.OpenPDVCatalogDemo.client() : window.supabase.createClient(CFG.url, CFG.key, { db: { schema: 'openpdv' }, auth: { storageKey: 'openpdv-menu-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const params = new URLSearchParams(location.search);
  const slug = ((location.pathname.match(/^\/c\/([^/]+)/) || [])[1] || params.get('loja') || CFG.defaultMenuSlug || 'minha-loja').toLowerCase();
  const KEY = 'openpdv.catalogo.' + slug;
  const DEMO_PDV = document.querySelector('meta[name="openpdv-pdv"]')?.content || '/';   // onde o PDV abre: '/' no npm run dev, '/pdv/' no site publicado
  let menu = null, cart = [], customer = {}, lastOrder = null, trackTimer = null, lastFocus = null, onlinePayments = { asaas: false };
  const META_CONSENT = KEY + '.meta';
  let activeTracking = null;
  function trackMenu(event, details = {}) {
    try {
      if (localStorage.getItem(META_CONSENT) !== 'yes') return;
      const { pixel, gtm } = menu.store.tracking || {};
      if (!activeTracking) {
        activeTracking = { pixel, gtm };
        if (/^GTM-[A-Z0-9]{4,16}$/.test(gtm || '')) {
          window.dataLayer ||= [];
          window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
          const script = document.createElement('script');
          script.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(gtm);
          document.head.append(script);
        }
        if (/^\d{5,24}$/.test(pixel || '')) {
          const queue = function () {
            if (queue.callMethod) queue.callMethod.apply(queue, arguments);
            else queue.queue.push(arguments);
          };
          queue.queue = []; queue.push = queue; queue.loaded = true; queue.version = '2.0';
          window.fbq = window._fbq = queue;
          const script = document.createElement('script');
          script.src = 'https://connect.facebook.net/en_US/fbevents.js';
          document.head.append(script);
          queue('init', pixel);
        }
      }
      const eventId = details.order || crypto.randomUUID();
      const product = details.product ? { content_ids: [details.product], content_type: 'product' } : {};
      if (activeTracking.pixel && window.fbq) window.fbq(event === 'OrderPlaced' ? 'trackCustom' : 'track', event, product, { eventID: eventId });
      if (activeTracking.gtm) window.dataLayer?.push({ event: 'menu_' + event, event_id: eventId, ...product });
      if (onlinePayments.metaStore !== slug || (pixel && pixel !== onlinePayments.metaPixelId)) return;
      fetch('/api/integrations/meta', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ event, slug, eventId, ...details }),
      }).catch(() => {});
    } catch { /* o catálogo funciona sem medição */ }
  }
  const localDay = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(date);
  const scheduleConfig = () => Object.assign({ enabled: false, start: '09:00', end: '21:00', interval_minutes: 30, lead_minutes: 60, advance_days: 7, minimum: 0 }, menu?.store?.scheduling || {});
  function scheduleSlots(day) {
    const cfg = scheduleConfig(), out = []; if (!day) return out;
    const [sh, sm] = cfg.start.split(':').map(Number), [eh, em] = cfg.end.split(':').map(Number);
    const start = sh * 60 + sm, end = eh * 60 + em, step = Math.max(15, Number(cfg.interval_minutes) || 30);
    const earliest = Date.now() + Math.max(180, Number(cfg.lead_minutes) || 180) * 60000;
    for (let mins = start; mins <= end; mins += step) {
      const hh = String(Math.floor(mins / 60)).padStart(2, '0'), mm = String(mins % 60).padStart(2, '0');
      const at = new Date(`${day}T${hh}:${mm}:00-03:00`); if (at.getTime() >= earliest) out.push({ value: `${hh}:${mm}`, label: `${hh}:${mm}` });
    }
    return out;
  }

  try { const s = JSON.parse(localStorage.getItem(KEY)) || {}; cart = Array.isArray(s.cart) ? s.cart : []; customer = s.customer || {}; lastOrder = s.lastOrder || null; } catch { /* navegador sem armazenamento */ }
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify({ cart, customer, lastOrder })); } catch { /* ignora */ } };

  // ---------- avisos e folhas ----------
  let toastTimer;
  function toast(msg, error) { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (error ? ' err' : ''); t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200); }
  function openSheet(html, mount) {
    lastFocus = document.activeElement; const root = $('#sheet');
    root.innerHTML = html; root.hidden = false; document.body.style.overflow = 'hidden';
    root.onclick = (e) => { if (e.target === root) closeSheet(); };
    mount && mount(root);
    const first = $('.sheet-body input:not([type=hidden]), .sheet-body select, .sheet-body textarea', root) || $('button', root); first && first.focus({ preventScroll: true });
  }
  function closeSheet() { const root = $('#sheet'); root.hidden = true; root.innerHTML = ''; document.body.style.overflow = ''; if (lastFocus && document.contains(lastFocus)) lastFocus.focus(); }
  document.addEventListener('keydown', (e) => {
    const root = $('#sheet'); if (root.hidden) return;
    if (e.key === 'Escape') return closeSheet();
    if (e.key !== 'Tab') return;
    const f = $$('button, input, select, textarea, a[href]', root).filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  const closeBtn = '<button type="button" class="icon-btn" data-close aria-label="Fechar">' + ico('close') + '</button>';
  const sheet = (title, body, foot) => `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle"><div class="sheet-head"><h2 id="sheetTitle">${esc(title)}</h2>${closeBtn}</div><div class="sheet-body">${body}</div>${foot ? `<div class="sheet-foot">${foot}</div>` : ''}</div>`;
  document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });

  // ---------- cálculo (só para mostrar; o servidor refaz) ----------
  const prodById = (id) => menu.products.find((p) => p.id === id);
  function lineUnit(l) {
    const p = prodById(l.product_id); if (!p) return 0; const v = p.variations.find((x) => x.id === l.variation_id); if (!v) return 0;
    const price = new Map(p.groups.flatMap((g) => g.options).map((o) => [o.id, o.price])); const extra = l.option_ids.reduce((s, id) => s + (price.get(id) || 0), 0);
    return v.price + extra;
  }
  const cartCount = () => cart.reduce((s, l) => s + l.qty, 0);
  const cartSubtotal = () => cart.reduce((s, l) => s + lineUnit(l) * l.qty, 0);
  function cleanCart() { const before = cart.length; cart = cart.filter((l) => prodById(l.product_id) && prodById(l.product_id).variations.some((v) => v.id === l.variation_id)); if (cart.length !== before) persist(); }

  // ---------- página ----------
  function renderPage() {
    const s = menu.store; document.title = `${s.name} · Catálogo online`;
    const cats = menu.categories.filter((c) => menu.products.some((p) => p.category_id === c.id));
    const loose = menu.products.filter((p) => !p.category_id);
    const card = (p) => { const min = Math.min(...p.variations.map((v) => v.price)); return `<button type="button" class="product" data-product="${esc(p.id)}" aria-label="${esc(p.name)}, ${p.variations.length > 1 ? 'a partir de ' : ''}${brl(min)}. Escolher"><span class="p-body"><h3>${esc(p.name)}</h3>${p.description ? `<p>${esc(p.description)}</p>` : ''}<span class="price">${p.variations.length > 1 ? '<small>a partir de</small> ' : ''}${brl(min)}</span></span><span class="p-media${p.image ? '' : ' nophoto'}">${p.image ? `<img src="${esc(img(p.image))}" alt="" loading="lazy" width="104" height="104">` : ''}<span class="add" aria-hidden="true">${ico('plus')}</span></span></button>`; };
    const sections = [...cats.map((c) => ({ id: c.id, name: c.name, items: menu.products.filter((p) => p.category_id === c.id) })), ...(loose.length ? [{ id: 'outros', name: 'Outros', items: loose }] : [])];
    const recent = lastOrder && Date.now() - lastOrder.at < 6 * 3600e3;
    app.innerHTML = `<header class="hero"><div class="cover-wrap"><img class="cover" src="${esc(img(CFG.brand?.cover || 'assets/brand/cover.svg'))}" alt="" onerror="this.style.display='none'"><div class="wrap brand-row"><img class="logo" src="${esc(img(CFG.brand?.logo || 'assets/brand/logo.svg'))}" alt="Logo ${esc(s.name)}"><div><p class="eyebrow">Catálogo online</p><h1>${esc(s.name)}</h1></div></div></div>
      <div class="wrap"><div class="info"><span class="status ${s.open ? '' : 'closed'}">${s.open ? 'Aberto agora' : 'Fechado no momento'}</span>
        <span class="fact">${ico('bike')}${s.scheduling?.enabled ? 'Entrega agendada' : `Entrega ~${s.delivery_minutes} min`}</span><span class="fact">${ico('store')}Retirada ~${s.pickup_minutes} min</span>
        ${s.phone ? `<a class="wa" href="https://wa.me/55${digits(s.phone)}" rel="noopener">${ico('phone')}${esc(s.phone)}</a>` : ''}</div>
      ${s.open ? '<p class="banner">' + ico('bag') + (onlinePayments.asaas ? 'Peça por aqui e pague online com Pix ou cartão, ou na entrega.' : 'Peça por aqui para entrega ou retirada e pague na entrega.') + '</p>' : s.scheduling?.enabled ? '<p class="banner">' + ico('clock') + 'Estamos fechados agora, mas você pode deixar seu pedido agendado.</p>' : '<p class="banner alert" role="alert">Estamos fechados agora. Veja o catálogo à vontade; o pedido só pode ser enviado quando a loja abrir.</p>'}
      ${DEMO ? `<p class="banner soft demo-note"><b>Modo demonstração.</b> Os pedidos vão para o PDV aberto neste navegador (<a href="${esc(DEMO_PDV)}" target="_blank" rel="noopener">abrir o PDV</a>). Para receber pedidos de verdade, ligue o Supabase em config.js.</p>` : ''}
      ${recent ? `<p class="banner soft">Seu último pedido foi o <b>#${esc(lastOrder.number)}</b>. <a href="?pedido=${esc(lastOrder.id)}">Acompanhar pedido</a></p>` : ''}</div></header>
      <nav class="cats" aria-label="Categorias"><div class="wrap">${sections.map((c) => `<a href="#cat-${esc(c.id)}" data-cat="${esc(c.id)}">${esc(c.name)}</a>`).join('')}</div></nav>
      <main id="menu" class="wrap">${sections.map((c) => `<section class="section" id="cat-${esc(c.id)}" aria-labelledby="h-${esc(c.id)}"><h2 id="h-${esc(c.id)}">${esc(c.name)}</h2><div class="products">${c.items.map(card).join('')}</div></section>`).join('') || '<p class="empty">O catálogo está sendo atualizado. Volte em instantes.</p>'}
        <p class="foot">Seu pedido vai direto para a loja.<br>Usamos seus dados só para este pedido.${s.privacy_url ? ` <a href="${esc(s.privacy_url)}" rel="noopener">Privacidade</a>` : ''}</p></main>
      <div class="bag-bar" id="bagBar" hidden><button type="button" class="btn primary" id="openBag" aria-label="Ver sacola"><span class="l"><span class="count" id="bagCount">0</span><span>Ver sacola</span></span><b id="bagTotal"></b></button></div>`;
    if (onlinePayments.metaStore === slug || menu.store.tracking?.pixel || menu.store.tracking?.gtm) {
      const controls = document.createElement('label');
      controls.className = 'foot';
      controls.innerHTML = '<input type="checkbox"> Permitir medição de visitas e anúncios';
      const consent = $('input', controls);
      try { consent.checked = localStorage.getItem(META_CONSENT) === 'yes'; } catch { /* armazenamento indisponível */ }
      consent.onchange = () => {
        try { localStorage.setItem(META_CONSENT, consent.checked ? 'yes' : 'no'); } catch { return; }
        if (consent.checked) trackMenu('PageView');
        else location.reload();
      };
      $('main', app).append(controls);
    }
    $$('[data-product]', app).forEach((b) => { b.onclick = () => {
      trackMenu('ViewContent', { product: b.dataset.product });
      openProduct(b.dataset.product);
    }; });
    $('#openBag').onclick = openBag; updateBag(); spy();
  }
  function updateBag() { const n = cartCount(); const bar = $('#bagBar'); if (!bar) return; bar.hidden = n === 0; $('#bagCount').textContent = n; $('#bagTotal').textContent = brl(cartSubtotal()); $('#openBag').setAttribute('aria-label', `Ver sacola: ${n} ${n === 1 ? 'item' : 'itens'}, ${brl(cartSubtotal())}`); }
  function spy() {
    const links = $$('.cats a'); if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { links.forEach((a) => a.classList.toggle('on', a.dataset.cat === e.target.id.replace('cat-', ''))); const on = $('.cats a.on'); on && on.scrollIntoView({ inline: 'center', block: 'nearest' }); } }), { rootMargin: '-30% 0px -65% 0px' });
    $$('.section', app).forEach((s) => io.observe(s));
  }

  // ---------- produto ----------
  function openProduct(pid) {
    const p = prodById(pid); if (!p) return;
    const multi = p.variations.length > 1; const min = Math.min(...p.variations.map((v) => v.price));
    const head = p.image ? `<div class="media"><img class="photo" src="${esc(img(p.image))}" alt="${esc(p.name)}">${closeBtn}</div>` : '';
    const body = `<form id="pf" novalidate style="display:contents"><div class="title-block">${p.image ? '' : `<div style="display:flex;justify-content:flex-end">${closeBtn}</div>`}<h2 id="sheetTitle">${esc(p.name)}</h2>${p.description ? `<p>${esc(p.description)}</p>` : ''}<span class="price">${multi ? '<small>a partir de</small> ' : ''}${brl(min)}</span></div>
      ${multi ? `<fieldset class="group"><legend class="sr-only">Tamanho</legend><div class="group-head" aria-hidden="true"><span>Tamanho</span><span class="badge req">Obrigatório</span></div>${p.variations.map((v, i) => `<label class="opt"><input type="radio" name="var" value="${esc(v.id)}" ${i === 0 ? 'checked' : ''}><span class="n">${esc(v.name)}</span><span class="p">${brl(v.price)}</span></label>`).join('')}</fieldset>` : ''}
      ${p.groups.map((g) => { const single = g.max === 1; const need = g.min >= 1; const rp = g.max > 1; return `<fieldset class="group" data-group="${esc(g.id)}" data-min="${g.min}" data-max="${g.max}"><legend class="sr-only">${esc(g.name)}: ${need ? (g.min === g.max ? `escolha ${g.min}` : `escolha de ${g.min} a ${g.max}`) : `até ${g.max}`}</legend><div class="group-head" aria-hidden="true"><span>${esc(g.name)}</span><span class="badge ${need ? 'req' : ''}">${need ? (g.min === g.max ? `Escolha ${g.min}` : `Escolha de ${g.min} a ${g.max}`) : `Até ${g.max}`}</span>${rp ? `<span class="badge" data-gc="${esc(g.id)}">0/${g.max}</span>` : ''}</div>
        ${g.options.map((o) => rp ? `<div class="opt rep"><span class="n">${esc(o.name)}</span>${o.price ? `<span class="p">+ ${brl(o.price)}</span>` : ''}<span class="stepper" role="group" aria-label="Quantidade de ${esc(o.name)}"><button type="button" data-rm="${esc(o.id)}" aria-label="Menos um ${esc(o.name)}">−</button><output data-q="${esc(o.id)}">0</output><button type="button" data-add="${esc(o.id)}" aria-label="Mais um ${esc(o.name)}">+</button></span></div>` : `<label class="opt"><input type="${single ? 'radio' : 'checkbox'}" name="g-${esc(g.id)}" value="${esc(o.id)}"><span class="n">${esc(o.name)}</span>${o.price ? `<span class="p">+ ${brl(o.price)}</span>` : ''}</label>`).join('')}<p class="err" id="err-${esc(g.id)}" role="alert" style="padding:8px 16px;clear:both"></p></fieldset>`; }).join('')}
      <label class="field">Alguma observação? (opcional)<textarea id="pnotes" rows="2" maxlength="200" placeholder="Ex.: detalhes do item"></textarea></label></form>`;
    const foot = `<div class="stepper" role="group" aria-label="Quantidade"><button type="button" id="qm" aria-label="Menos um">−</button><output id="qv" aria-live="polite">1</output><button type="button" id="qp" aria-label="Mais um">+</button></div><button type="button" class="btn primary" id="padd"></button>`;
    openSheet(`<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">${head}<div class="sheet-body">${body}</div><div class="sheet-foot">${foot}</div></div>`, (root) => {
      let qty = 1; const form = $('#pf', root); const reps = {}; const priceOf = new Map(p.groups.flatMap((g) => g.options).map((o) => [o.id, o.price]));
      const state = () => {
        const vid = multi ? (form.elements.var.value || p.variations[0].id) : p.variations[0].id; const v = p.variations.find((x) => x.id === vid);
        const opts = p.groups.map((g) => ({ g, ids: g.max > 1 ? g.options.flatMap((o) => Array(reps[o.id] || 0).fill(o.id)) : $$(`input[name="g-${g.id}"]:checked`, form).map((i) => i.value) }));
        const extra = opts.flatMap((o) => o.ids).reduce((s, id) => s + (priceOf.get(id) || 0), 0);
        return { v, opts, unit: v.price + extra };
      };
      const refresh = () => {
        const st = state();
        st.opts.forEach(({ g, ids }) => { if (g.max > 1) $$(`input[name="g-${g.id}"]`, form).forEach((i) => { const off = !i.checked && ids.length >= g.max; i.disabled = off; i.closest('.opt').classList.toggle('off', off); }); });
        st.opts.forEach(({ g, ids }) => { if (g.max > 1) { const gc = $(`[data-gc="${g.id}"]`, form); if (gc) gc.textContent = `${ids.length}/${g.max}`; g.options.forEach((o) => { const q = $(`[data-q="${o.id}"]`, form); if (q) q.textContent = reps[o.id] || 0; const pl = $(`[data-add="${o.id}"]`, form); if (pl) pl.disabled = ids.length >= g.max; const mi = $(`[data-rm="${o.id}"]`, form); if (mi) mi.disabled = !(reps[o.id] > 0); }); } });
        $('#qv', root).textContent = qty; $('#padd', root).textContent = `Adicionar · ${brl(st.unit * qty)}`;
      };
      form.addEventListener('change', refresh); form.addEventListener('submit', (e) => e.preventDefault());
      form.addEventListener('click', (e) => { const b = e.target.closest('[data-add],[data-rm]'); if (!b || b.disabled) return; const id = b.dataset.add || b.dataset.rm; reps[id] = Math.max(0, (reps[id] || 0) + (b.dataset.add ? 1 : -1)); refresh(); });
      $('#qm', root).onclick = () => { qty = Math.max(1, qty - 1); refresh(); }; $('#qp', root).onclick = () => { qty = Math.min(50, qty + 1); refresh(); };
      $('#padd', root).onclick = () => {
        const st = state(); let bad = null;
        st.opts.forEach(({ g, ids }) => { const e = $(`#err-${g.id}`, root); const ok = ids.length >= g.min && ids.length <= g.max; e.textContent = ok ? '' : (g.min === g.max ? `Escolha ${g.min} opção(ões) em “${g.name}”.` : `Escolha de ${g.min} a ${g.max} opções em “${g.name}”.`); if (!ok && !bad) bad = g; });
        if (bad) { $(`[data-group="${bad.id}"]`, root).scrollIntoView({ block: 'center' }); return toast('Falta escolher algumas opções.', true); }
        const option_ids = st.opts.flatMap((o) => o.ids).sort(); const notes = $('#pnotes', root).value.trim();
        const same = cart.find((l) => l.product_id === p.id && l.variation_id === st.v.id && l.notes === notes && l.option_ids.join() === option_ids.join());
        trackMenu('AddToCart', { product: p.id });
        if (same) same.qty = Math.min(50, same.qty + qty); else cart.push({ product_id: p.id, variation_id: st.v.id, qty, option_ids, notes });
        persist(); closeSheet(); updateBag(); toast(`${qty}× ${p.name} na sacola`);
      };
      refresh();
    });
  }

  // ---------- sacola ----------
  function describeLine(l) {
    const p = prodById(l.product_id); const v = p.variations.find((x) => x.id === l.variation_id);
    const cnt = {}; l.option_ids.forEach((id) => { cnt[id] = (cnt[id] || 0) + 1; }); const names = p.groups.flatMap((g) => g.options).filter((o) => cnt[o.id]).map((o) => (cnt[o.id] > 1 ? `${cnt[o.id]}× ${o.name}` : o.name));
    return { name: p.name, sub: [p.variations.length > 1 ? v.name : '', names.join(', '), l.notes ? `Obs: ${l.notes}` : ''].filter(Boolean) };
  }
  function openBag() {
    cleanCart();
    if (!cart.length) { updateBag(); return toast('Sua sacola está vazia.'); }
    const body = () => `<div>${cart.map((l, i) => { const d = describeLine(l); return `<div class="line"><div class="inf"><b>${esc(d.name)}</b>${d.sub.map((t) => `<span>${esc(t)}</span>`).join('')}</div><div class="side"><b>${brl(lineUnit(l) * l.qty)}</b><div class="stepper" role="group" aria-label="Quantidade de ${esc(d.name)}"><button type="button" data-dec="${i}" aria-label="Menos um">−</button><output>${l.qty}</output><button type="button" data-inc="${i}" aria-label="Mais um">+</button></div><button type="button" class="btn ghost danger" style="min-height:40px;padding:0 8px;font-size:14px" data-del="${i}">Remover</button></div></div>`; }).join('')}</div>
      <div class="totals"><div><span>Subtotal</span><b>${brl(cartSubtotal())}</b></div><p class="small">A taxa de entrega e o total final aparecem na próxima etapa.</p></div>`;
    const foot = '<button type="button" class="btn ghost" data-close>Voltar</button><button type="button" class="btn primary" id="goCheckout">Finalizar pedido</button>';
    openSheet(sheet('Sua sacola', body(), foot), (root) => {
      const redraw = () => { if (!cart.length) { closeSheet(); return updateBag(); } $('.sheet-body', root).innerHTML = body(); bind(); updateBag(); };
      const bind = () => {
        $$('[data-inc]', root).forEach((b) => { b.onclick = () => { cart[+b.dataset.inc].qty = Math.min(50, cart[+b.dataset.inc].qty + 1); persist(); redraw(); }; });
        $$('[data-dec]', root).forEach((b) => { b.onclick = () => { const l = cart[+b.dataset.dec]; l.qty = Math.max(1, l.qty - 1); persist(); redraw(); }; });
        $$('[data-del]', root).forEach((b) => { b.onclick = () => { cart.splice(+b.dataset.del, 1); persist(); redraw(); }; });
      };
      bind(); $('#goCheckout', root).onclick = () => { trackMenu('InitiateCheckout'); openCheckout(); };
    });
  }

  // Conta do cliente: celular + senha, sem SMS. O Supabase Auth exige e-mail, então usamos um endereço
  // interno derivado do celular (o mesmo de api/menu/account.js); ele nunca recebe mensagens.
  const accountEmail = (phone) => phone + '@cliente.' + (CFG.authEmailDomain || 'example.com');
  const normPhone = (v) => digits(v).replace(/^55(?=\d{10,11}$)/, '');

  function openSignIn(mode = 'login') {
    const signup = mode === 'signup';
    const storePhone = menu && menu.store && menu.store.phone ? digits(menu.store.phone) : '';
    const form = '<form id="customerLogin" novalidate>'
      + (signup ? '<label class="field">Seu nome<input name="name" required autocomplete="name" maxlength="80"></label>' : '')
      + '<label class="field">Celular com DDD<input name="phone" type="tel" inputmode="tel" required autocomplete="tel-national" placeholder="(11) 90000-0000"></label>'
      + '<label class="field">' + (signup ? 'Crie uma senha (mínimo 6 caracteres)' : 'Senha') + '<input name="password" type="password" required minlength="6" maxlength="72" autocomplete="' + (signup ? 'new-password' : 'current-password') + '"></label>'
      + '<button type="submit" class="btn primary">' + (signup ? 'Criar conta e continuar' : 'Entrar') + '</button><p role="status"></p>'
      + (signup
        ? '<button type="button" class="btn ghost" data-mode="login">Já tenho conta</button>'
        : '<button type="button" class="btn" data-mode="signup">Primeira vez? Criar conta</button>'
          + (storePhone ? '<a class="btn ghost" href="https://wa.me/55' + storePhone + '?text=' + encodeURIComponent('Olá! Esqueci a senha do catálogo.') + '" target="_blank" rel="noopener">Esqueci minha senha</a>' : ''))
      + '</form>';
    openSheet(sheet(signup ? 'Crie sua conta' : 'Entre para fazer seu pedido', form), (root) => {
      const login = $('#customerLogin', root), feedback = $('[role="status"]', login);
      $$('[data-mode]', login).forEach((b) => { b.onclick = () => openSignIn(b.dataset.mode); });
      login.onsubmit = async (event) => {
        event.preventDefault();
        const btn = $('button[type=submit]', login);
        const phone = normPhone(login.elements.phone.value), password = login.elements.password.value;
        const name = signup ? login.elements.name.value.trim() : '';
        if (signup && name.length < 2) { feedback.textContent = 'Informe seu nome.'; return login.elements.name.focus(); }
        if (!/^\d{10,11}$/.test(phone)) { feedback.textContent = 'Informe o celular com DDD.'; return login.elements.phone.focus(); }
        if (password.length < 6) { feedback.textContent = 'A senha tem no mínimo 6 caracteres.'; return login.elements.password.focus(); }
        btn.disabled = true; feedback.textContent = signup ? 'Criando sua conta…' : 'Entrando…';
        try {
          if (signup) {
            const r = await fetch('/api/menu/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, phone, password }) });
            const data = await r.json().catch(() => ({}));
            if (r.status === 409) { feedback.textContent = data.error || 'Este celular já tem conta.'; setTimeout(() => openSignIn('login'), 1200); return; }
            if (!r.ok) { feedback.textContent = data.error || 'Não foi possível criar a conta agora.'; return; }
            customer = { ...customer, name, phone }; persist();
          }
          const { error } = await sb.auth.signInWithPassword({ email: accountEmail(phone), password });
          if (error) { feedback.textContent = signup ? 'Conta criada, mas não foi possível entrar. Tente entrar com sua senha.' : 'Celular ou senha incorretos.'; return; }
          if (!customer.phone) { customer = { ...customer, phone }; persist(); }
          return await openCheckout();
        } catch {
          feedback.textContent = 'Não foi possível acessar agora. Tente novamente.';
        } finally { btn.disabled = false; }
      };
    });
  }

  // ---------- finalizar ----------
  async function openCheckout() {
    const { data } = await sb.auth.getSession();
    if (!data.session) return openSignIn();
    const account = data.session.user;
    const s = menu.store;
    const c = { ...customer, name: customer.name || account.user_metadata?.full_name,
      phone: (account.user_metadata && account.user_metadata.phone) || (account.phone ? digits(account.phone).replace(/^55(?=\d{10,11}$)/, '') : customer.phone) };
    const manualPayments = onlinePayments.asaas ? menu.payments.filter((item) => !/(^|[_-])pix($|[_-])/i.test(item.key || '') && !/^pix\b/i.test(String(item.label || '').trim())) : menu.payments;
    const paymentOptions = [...manualPayments, ...(onlinePayments.asaas ? [{ key: 'asaas_pix', label: 'Pix online' }, { key: 'asaas_credit', label: 'Cartão online' }] : [])];
    const fmt = (v) => { const d = digits(v).slice(0, 11); return d.length > 6 ? `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}` : d.length > 2 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : d; };
    const body = `<form id="cf" novalidate autocomplete="on" style="display:flex;flex-direction:column;gap:24px">
      ${DEMO ? '<p class="small">Modo demonstração: sem cadastro nem senha. O pedido aparece no quadro do PDV deste navegador.</p>' : '<p class="small">Conta conectada. <button type="button" class="btn ghost" id="switchCustomer">Trocar conta</button></p>'}
      <section class="step"><h3><span class="n">1</span>Como você quer receber?</h3><div class="seg" role="group" aria-label="Como você quer receber"><button type="button" data-ch="delivery" aria-pressed="true">${ico('bike')}Entrega</button><button type="button" data-ch="pickup" aria-pressed="false">${ico('store')}Retirada</button></div></section>
      ${s.scheduling?.enabled ? `<section class="step"><h3><span class="n">2</span>Quando?</h3><div class="seg" role="group" aria-label="Quando receber"><button type="button" data-when="now" aria-pressed="${s.open ? 'true' : 'false'}" ${s.open ? '' : 'disabled'}>${ico('bag')}Agora</button><button type="button" data-when="scheduled" aria-pressed="${s.open ? 'false' : 'true'}">${ico('clock')}Agendar</button></div><div class="row" id="scheduleBox" ${s.open ? 'hidden' : ''}><label class="field">Data<input type="date" id="scheduleDate"></label><label class="field">Horário<select id="scheduleTime"></select><p class="err" id="e-schedule" role="alert"></p></label></div>${s.scheduling.minimum ? `<p class="small">Pedido mínimo em produtos: <b>${brl(s.scheduling.minimum)}</b> + frete.</p>` : ''}</section>` : ''}
      <section class="step"><h3><span class="n">2</span>Seus dados</h3><div class="row"><label class="field">Nome<input id="cName" autocomplete="name" maxlength="80" value="${esc(c.name || '')}" aria-describedby="e-name"><p class="err" id="e-name" role="alert"></p></label>
        <label class="field">WhatsApp<input id="cPhone" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="(11) 90000-0000" value="${esc(fmt(c.phone || ''))}" aria-describedby="e-phone"><p class="err" id="e-phone" role="alert"></p></label></div></section>
      <section class="step" id="delivBox"><h3><span class="n">3</span>Endereço de entrega</h3>
        <div class="row"><label class="field" style="flex:3">Rua<input id="aStreet" autocomplete="address-line1" maxlength="100" value="${esc(c.street || '')}"><p class="err" id="e-street" role="alert"></p></label><label class="field" style="flex:1.2">Número<input id="aNum" autocomplete="off" maxlength="12" value="${esc(c.number || '')}"><p class="err" id="e-num" role="alert"></p></label></div>
        <label class="field">Complemento ou referência (opcional)<input id="aComp" maxlength="100" value="${esc(c.complement || '')}" placeholder="Apto, bloco, ponto de referência"></label>
        <label class="field">Bairro<select id="aDist"><option value="">Selecione o bairro</option>${menu.districts.map((d) => `<option value="${esc(d.id)}" ${c.district === d.id ? 'selected' : ''}>${esc(d.name)} · ${brl(d.fee)}</option>`).join('')}</select><p class="err" id="e-dist" role="alert"></p></label></section>
      <section class="step"><h3><span class="n" id="payN">4</span>Pagamento <span class="badge" id="payBadge" style="font-family:var(--body)">na entrega ou retirada</span></h3>
        <fieldset class="group"><legend class="sr-only">Forma de pagamento</legend><div class="group-head" aria-hidden="true"><span>Forma de pagamento</span></div>${paymentOptions.map((p, i) => `<label class="opt" data-online-payment="${String(p.key).startsWith('asaas_')}"><input type="radio" name="pay" value="${esc(p.key)}" ${i === 0 ? 'checked' : ''}><span class="n">${esc(p.label)}</span></label>`).join('')}</fieldset>
        <p class="small" id="depositHint" hidden>Para reservar o horário, pague agora um sinal de <b>50%</b> por Pix Online ou Cartão Online. A outra metade será cobrada pela loja.</p>
        <label class="field" id="changeBox">Troco para quanto? (opcional)<input id="aChange" inputmode="decimal" placeholder="Ex.: 100"><p class="err" id="e-change" role="alert"></p></label>
        <label class="field" id="cpfBox" hidden>CPF/CNPJ do pagador<input id="aCpf" inputmode="numeric" autocomplete="off" maxlength="18"><p class="err" id="e-cpf" role="alert"></p></label>
        <label class="field">Observações do pedido (opcional)<textarea id="aNotes" rows="2" maxlength="300" placeholder="Ex.: portão azul, tocar o interfone"></textarea></label></section>
      <div class="hp" aria-hidden="true"><label>Não preencha<input id="hp" tabindex="-1" autocomplete="off"></label></div>
      <div class="totals"><div><span>Subtotal</span><b>${brl(cartSubtotal())}</b></div><div id="feeRow"><span>Taxa de entrega</span><b id="feeV">—</b></div><div class="grand"><span>Total</span><b id="totV">${brl(cartSubtotal())}</b></div><div id="depositRow" hidden><span>Sinal agora (50%)</span><b id="depositV">—</b></div><div id="balanceRow" hidden><span>Saldo depois</span><b id="balanceV">—</b></div></div>
      <section class="step" style="gap:14px">
        <p class="small">Ao finalizar, você poderá receber pelo WhatsApp o andamento do pedido.</p>
        <p class="small">Usamos seu nome, WhatsApp e endereço só para entregar este pedido e falar com você sobre ele. Os dados ficam guardados com segurança pela loja. Para ver, corrigir ou apagar seus dados, fale com a loja${s.phone ? ` no WhatsApp ${esc(s.phone)}` : ''}.</p></section></form>`;
    const foot = '<button type="button" class="btn ghost" id="backBag">Voltar</button><button type="button" class="btn primary" id="sendOrder"></button>';
    openSheet(sheet('Finalizar pedido', body, foot), (root) => {
      let channel = 'delivery', when = s.scheduling?.enabled ? 'scheduled' : 'now'; const $f = (id) => $(id, root);
      if ($('#switchCustomer', root)) $('#switchCustomer', root).onclick = async () => {
        const { error } = await sb.auth.signOut({ scope: 'local' });
        if (error) return toast('Não foi possível trocar de conta.', true);
        customer = {}; persist(); openSignIn();
      };
      const cfg = scheduleConfig();
      const refreshSchedule = () => {
        if (!cfg.enabled) return;
        const box = $f('#scheduleBox'), date = $f('#scheduleDate'), time = $f('#scheduleTime'); box.hidden = when !== 'scheduled';
        const earliest = new Date(Date.now() + Math.max(180, Number(cfg.lead_minutes) || 180) * 60000); const max = new Date(Date.now() + Math.max(1, Number(cfg.advance_days) || 7) * 86400000);
        date.min = localDay(earliest); date.max = localDay(max); if (!date.value || date.value < date.min || date.value > date.max) date.value = date.min;
        const previous = time.value, slots = scheduleSlots(date.value); time.innerHTML = slots.length ? slots.map((slot) => `<option value="${slot.value}" ${slot.value === previous ? 'selected' : ''}>${slot.label}</option>`).join('') : '<option value="">Sem horários disponíveis neste dia</option>';
      };
      const fee = () => { if (channel !== 'delivery') return 0; const d = menu.districts.find((x) => x.id === $f('#aDist').value); return d ? d.fee : null; };
      const refresh = () => {
        const scheduled = when === 'scheduled';
        const paymentRadios = $$('input[name="pay"]', root);
        paymentRadios.forEach((radio) => {
          const onlinePayment = radio.value.startsWith('asaas_');
          radio.disabled = scheduled && !onlinePayment;
          radio.closest('[data-online-payment]').hidden = scheduled && !onlinePayment;
        });
        let pay = $('input[name="pay"]:checked:not(:disabled)', root);
        if (!pay) { pay = paymentRadios.find((radio) => !radio.disabled) || null; if (pay) pay.checked = true; }
        const f = fee(); $f('#delivBox').hidden = channel !== 'delivery'; $f('#feeRow').hidden = channel !== 'delivery'; $f('#payN').textContent = channel === 'delivery' ? '4' : '3';
        const total = f == null ? cartSubtotal() : cartSubtotal() + f; const deposit = Math.ceil(total / 2); const balance = total - deposit;
        $f('#feeV').textContent = f == null ? 'escolha o bairro' : brl(f); $f('#totV').textContent = brl(total);
        const online = pay && pay.value.startsWith('asaas_'); $f('#changeBox').hidden = scheduled || !(pay && pay.value === 'cash'); $f('#cpfBox').hidden = !online; $f('#payBadge').textContent = scheduled ? 'sinal de 50% online' : online ? 'pagamento online seguro' : 'na entrega ou retirada';
        $f('#depositHint').hidden = !scheduled; $f('#depositRow').hidden = !scheduled; $f('#balanceRow').hidden = !scheduled; $f('#depositV').textContent = brl(deposit); $f('#balanceV').textContent = brl(balance);
        const nowButton = $('[data-when="now"]', root);
        if (nowButton) {
          nowButton.disabled = channel === 'delivery' || !s.open;
          if (nowButton.disabled) when = 'scheduled';
          $$('[data-when]', root).forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.when === when)));
        }
        refreshSchedule(); const scheduleReady = !scheduled || Boolean($f('#scheduleDate')?.value && $f('#scheduleTime')?.value); const minimumReady = !scheduled || cartSubtotal() >= Number(cfg.minimum || 0); const onlineReady = !scheduled || Boolean(online);
        const btn = $f('#sendOrder'); btn.disabled = (!scheduled && !menu.store.open) || !scheduleReady || !minimumReady || !onlineReady;
        btn.textContent = !onlineReady ? 'Pagamento online indisponível' : !minimumReady ? `Mínimo para agendar: ${brl(cfg.minimum)}` : !scheduleReady ? 'Escolha um horário' : (!scheduled && !menu.store.open) ? 'Loja fechada no momento' : f == null ? (scheduled ? `Pagar sinal de ${brl(deposit)} e agendar` : 'Enviar pedido') : scheduled ? `Pagar sinal de ${brl(deposit)} e agendar` : `Enviar pedido · ${brl(total)}`;
      };
      $$('[data-ch]', root).forEach((b) => { b.onclick = () => { channel = b.dataset.ch; $$('[data-ch]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); refresh(); }; });
      $$('[data-when]', root).forEach((b) => { b.onclick = () => { when = b.dataset.when; $$('[data-when]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); refresh(); }; });
      if ($f('#scheduleDate')) $f('#scheduleDate').onchange = refresh;
      $f('#aDist').onchange = refresh; $$('input[name="pay"]', root).forEach((r) => { r.onchange = refresh; });
      $f('#cPhone').oninput = (e) => { e.target.value = fmt(e.target.value); };
      $f('#backBag').onclick = openBag;
      $f('#sendOrder').onclick = async () => {
        const setErr = (id, msg) => { $f('#e-' + id).textContent = msg || ''; const inp = { name: '#cName', phone: '#cPhone', street: '#aStreet', num: '#aNum', dist: '#aDist', change: '#aChange', cpf: '#aCpf' }[id]; $f(inp).setAttribute('aria-invalid', msg ? 'true' : 'false'); return !msg; };
        const name = $f('#cName').value.trim(), phone = digits($f('#cPhone').value); const f = fee(); const pay = $('input[name="pay"]:checked', root); const scheduled = when === 'scheduled';
        const checks = [setErr('name', name.length < 2 ? 'Informe seu nome.' : ''), setErr('phone', phone.length < 10 || phone.length > 11 ? 'Confira o WhatsApp com DDD.' : '')];
        if (channel === 'delivery') checks.push(setErr('street', $f('#aStreet').value.trim().length < 3 ? 'Informe a rua.' : ''), setErr('num', !$f('#aNum').value.trim() ? 'Informe o número.' : ''), setErr('dist', f == null ? 'Escolha o bairro.' : ''));
        const total = cartSubtotal() + (f || 0); let change = 0; const online = pay && pay.value.startsWith('asaas_'); const cpf = digits($f('#aCpf').value);
        if (pay && pay.value === 'cash' && $f('#aChange').value.trim()) { change = Math.round(parseFloat($f('#aChange').value.replace(/\./g, '').replace(',', '.')) * 100) || 0; checks.push(setErr('change', change < total ? `O valor precisa ser pelo menos ${brl(total)}.` : '')); } else setErr('change', '');
        if (!pay) { toast('Nenhuma forma de pagamento disponível. Fale com a loja.', true); return; }
        checks.push(setErr('cpf', online && ![11, 14].includes(cpf.length) ? 'Informe um CPF ou CNPJ válido.' : ''));
        if (scheduled) { const valid = scheduleSlots($f('#scheduleDate').value).some((slot) => slot.value === $f('#scheduleTime').value) && cartSubtotal() >= Number(cfg.minimum || 0); $f('#e-schedule').textContent = valid ? '' : (cartSubtotal() < Number(cfg.minimum || 0) ? `O mínimo para agendar é ${brl(cfg.minimum)}.` : 'Escolha uma data e um horário disponíveis.'); checks.push(valid, online); }
        if (checks.includes(false)) { const bad = $('[aria-invalid="true"]', root); bad && bad.focus(); return toast('Confira os campos destacados.', true); }
        const btn = $f('#sendOrder'); btn.disabled = true; btn.textContent = 'Enviando…';
        const dbPaymentKey = pay.value === 'asaas_pix' ? 'pix' : pay.value === 'asaas_credit' ? 'credit' : pay.value;
        const payload = { channel, hp: $f('#hp').value, customer: { name, phone }, items: cart.map((l) => ({ product_id: l.product_id, variation_id: l.variation_id, quantity: l.qty, option_ids: l.option_ids, notes: l.notes })),
          payment: { key: dbPaymentKey, change_for: change || undefined }, notes: $f('#aNotes').value.trim(), consent_orders: true, consent_marketing: false };
        if (scheduled) payload.scheduled_for = new Date(`${$f('#scheduleDate').value}T${$f('#scheduleTime').value}:00-03:00`).toISOString();
        if (channel === 'delivery') payload.address = { street: $f('#aStreet').value.trim(), number: $f('#aNum').value.trim(), complement: $f('#aComp').value.trim(), district_id: $f('#aDist').value };
        customer = { name, phone, street: $f('#aStreet').value.trim(), number: $f('#aNum').value.trim(), complement: $f('#aComp').value.trim(), district: $f('#aDist').value }; persist();
        let { data, error } = await sb.rpc('place_public_order_v2', { p_slug: slug, p: payload });
        // Durante uma publicação em duas etapas, pagamentos presenciais continuam
        // funcionando mesmo se a migração do checkout online ainda não chegou ao banco.
        if (error && !online && /place_public_order_v2|schema cache|PGRST202/i.test(`${error.code || ''} ${error.message || ''}`)) {
          ({ data, error } = await sb.rpc('place_public_order', { p_slug: slug, p: payload }));
        }
        if (error) { refresh(); toast(friendly(error), true); if (/invalid_(items|options)|store_closed/.test(error.message)) { try { menu = await loadMenu(); cleanCart(); renderPage(); } catch { /* mantém */ } } return; }
        trackMenu('OrderPlaced', { order: data.order_id, token: data.payment_token });
        lastOrder = { id: data.order_id, number: data.number, token: data.payment_token, at: Date.now() }; cart = []; persist(); updateBag();
        const track = `${location.pathname}?pedido=${data.order_id}`;
        if (!online) {
          $('.sheet', root).outerHTML = sheet('Pedido enviado', `<div class="done-card"><div class="seal">${ico('check')}</div><p class="big">Pedido #${esc(data.number)}</p><p>Recebemos o seu pedido. Total <b>${brl(data.total)}</b>${scheduled ? ' · horário agendado: ' + esc(new Date(payload.scheduled_for).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })) : ' · previsão de ~' + esc(data.eta_minutes) + ' min'}.</p><p class="small">Pagamento na ${channel === 'delivery' ? 'entrega' : 'retirada'}. Guarde o link para acompanhar.</p><a class="btn primary block" href="${esc(track)}">Acompanhar meu pedido</a></div>`);
          return;
        }
        const paymentKind = pay.value === 'asaas_pix' ? 'pix' : 'card';
        const createPayment = async () => {
          const response = await fetch(`/api/payments/asaas/${paymentKind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: data.order_id, orderToken: data.payment_token, cpfCnpj: cpf }) });
          const payment = await response.json().catch(() => ({})); if (!response.ok) throw new Error(payment.error || 'Não foi possível gerar o pagamento'); return payment;
        };
        const showPayment = (payment) => {
          const amount = Number(payment.amount || data.payment_amount || data.total); const balanceDue = Number(data.balance_due || 0);
          const paymentHtml = paymentKind === 'pix' ? `${payment.encodedImage ? `<img src="data:image/png;base64,${esc(payment.encodedImage)}" alt="QR Code Pix" style="width:220px;max-width:100%;margin:auto">` : ''}<label class="field">Pix copia e cola<textarea readonly rows="4">${esc(payment.payload || '')}</textarea></label>` : `<p>Os dados do cartão serão informados em uma página segura de pagamento.</p><a class="btn primary block" href="${esc(payment.invoiceUrl)}" target="_blank" rel="noopener">Abrir pagamento seguro</a>`;
          $('.sheet', root).outerHTML = sheet(scheduled ? 'Pagar sinal do agendamento' : 'Concluir pagamento', `<div class="done-card"><p class="big">Pedido #${esc(data.number)} · ${scheduled ? `sinal ${brl(amount)}` : brl(amount)}</p>${scheduled ? `<p>Total do pedido: <b>${brl(data.total)}</b><br>Saldo a pagar depois: <b>${brl(balanceDue)}</b></p>` : ''}${paymentHtml}<p class="small" id="onlinePayStatus" role="status">Aguardando confirmação…</p><a class="btn block" href="${esc(track)}">Acompanhar pedido</a></div>`);
          const timer = setInterval(async () => { try { const r = await fetch(`/api/payments/asaas/status?id=${encodeURIComponent(payment.paymentId)}&order=${encodeURIComponent(data.order_id)}&token=${encodeURIComponent(data.payment_token)}`); const st = await r.json(); if (st.paid) { clearInterval(timer); const el = $('#onlinePayStatus'); if (el) { el.textContent = scheduled ? `Sinal confirmado. Saldo de ${brl(balanceDue)} será cobrado pela loja.` : 'Pagamento confirmado.'; el.className = 'status'; } toast(scheduled ? 'Sinal do agendamento confirmado' : 'Pagamento confirmado'); } } catch { /* reconcilia no próximo ciclo */ } }, 5000);
        };
        try {
          btn.textContent = paymentKind === 'pix' ? 'Gerando Pix…' : 'Preparando cartão…'; const payment = await createPayment();
          showPayment(payment);
        } catch (paymentError) {
          $('.sheet', root).outerHTML = sheet('Pedido recebido · pagamento pendente', `<div class="done-card"><p class="big">Pedido #${esc(data.number)}</p><p>${esc(paymentError.message)}</p><p class="small">O pedido foi salvo, mas ainda não está pago. Tente novamente ou acompanhe o pedido.</p><button class="btn primary block" id="retryOnlinePay">Tentar gerar pagamento</button><a class="btn block" href="${esc(track)}">Acompanhar pedido</a></div>`);
          $('#retryOnlinePay').onclick = async (event) => { event.currentTarget.disabled = true; try { showPayment(await createPayment()); } catch (retryError) { event.currentTarget.disabled = false; toast(retryError.message, true); } };
        }
      };
      refresh();
    });
  }
  function friendly(err) {
    const m = String((err && err.message) || err || '');
    const map = { store_closed: 'A loja não está aceitando pedidos agora.', rate_limited: 'Você fez vários pedidos há pouco. Aguarde alguns minutos.', busy: 'Muitos pedidos neste momento. Tente de novo em alguns minutos.',
      invalid_district: 'Escolha o bairro da entrega.', invalid_phone: 'Confira o WhatsApp com DDD.', invalid_name: 'Informe seu nome.', invalid_address: 'Informe rua e número.', invalid_change: 'O valor do troco deve cobrir o total.',
      login_required: 'Entre na sua conta para finalizar o pedido.', schedule_required: 'Escolha um horário para a entrega.',
      payment_unavailable: 'Esta forma de pagamento não está disponível.', schedule_deposit_online_required: 'Pedidos agendados exigem sinal de 50% por Pix Online ou Cartão Online.', invalid_items: 'Seu pedido mudou. Conferimos o catálogo, revise a sacola.', invalid_options: 'Seu pedido mudou. Conferimos o catálogo, revise a sacola.', scheduling_disabled: 'A loja não está aceitando agendamentos.', invalid_schedule: 'Escolha uma data e horário disponíveis.', schedule_minimum: 'O pedido não atingiu o valor mínimo para agendamento.' };
    const k = Object.keys(map).find((x) => m.includes(x)); if (k) return map[k];
    return /fetch|network/i.test(m) ? 'Sem conexão. Confira a internet e tente de novo.' : 'Não foi possível enviar o pedido. Tente de novo ou fale com a loja.';
  }

  // ---------- acompanhamento ----------
  function renderTracking(id) {
    clearInterval(trackTimer); document.title = 'Acompanhar pedido';
    app.innerHTML = '<main class="wrap" style="padding-top:28px" id="menu"><div class="done-card" id="trk"><div class="skel" style="padding:0;width:100%"><i class="b"></i></div></div></main>';
    const steps = [['production', 'Pedido recebido e em preparo'], ['waiting', 'Pronto'], ['indelivery', 'Saiu para entrega'], ['done', 'Entregue']];
    async function pull() {
      const { data, error } = await sb.rpc('public_order_status', { p_order: id }); const box = $('#trk'); if (!box) return;
      if (error || !data) { box.innerHTML = '<p class="big">Pedido não encontrado</p><p class="small">Confira o link ou fale com a loja.</p><a class="btn" href="' + esc(location.pathname) + '">Ver o catálogo</a>'; return clearInterval(trackTimer); }
      const idx = Math.max(0, steps.findIndex((s) => s[0] === data.kind)); const cancelled = data.canceled || data.kind === 'cancel'; const pickup = data.channel !== 'delivery';
      const paymentLabel = data.payment_status === 'paid' ? 'Pagamento confirmado' : data.payment_status === 'partial' ? `Sinal confirmado · saldo ${brl(data.remaining)}` : data.scheduled_for ? 'Aguardando pagamento do sinal' : 'Pagamento pendente';
      box.innerHTML = `<div class="seal ${cancelled ? 'cancel' : ''}">${ico(cancelled ? 'x' : 'check')}</div><p class="big">Pedido #${esc(data.number)}</p><p class="stat-now">${esc(cancelled ? 'Pedido cancelado' : data.status)}</p><p class="small">${esc(data.store)} · ${brl(data.total)}${cancelled ? '' : ` · previsão ~${esc(data.eta_minutes)} min`}</p><p class="status ${['paid', 'partial'].includes(data.payment_status) ? '' : 'closed'}">${esc(paymentLabel)}</p>
        ${cancelled ? '<p class="small">Se tiver dúvidas, fale com a loja.</p>' : `<ol class="timeline" aria-label="Andamento do pedido">${steps.filter((s) => !(pickup && s[0] === 'indelivery')).map((s) => { const pos = steps.findIndex((x) => x[0] === s[0]); return `<li class="${pos < idx ? 'past' : pos === idx ? 'on' : ''}"${pos === idx ? ' aria-current="step"' : ''}>${esc(pickup && s[0] === 'waiting' ? 'Pronto para retirar' : s[1])}</li>`; }).join('')}</ol>`}
        <a class="btn" href="${esc(location.pathname)}">Fazer outro pedido</a><p class="small">Esta página atualiza sozinha.</p>`;
      if (data.kind === 'done' || cancelled) clearInterval(trackTimer);
    }
    pull(); trackTimer = setInterval(pull, 15000);
  }

  // ---------- início ----------
  async function loadMenu() { const { data, error } = await sb.rpc('public_menu', { p_slug: slug }); if (error) throw error; return data; }
  (async () => {
    const order = params.get('pedido');
    if (order && UUID.test(order)) return renderTracking(order);
    try {
      try { const r = await fetch('/api/integrations/public'); if (r.ok) onlinePayments = await r.json(); } catch { /* mantém pagamentos presenciais */ }
      menu = await loadMenu();
      if (!menu) { app.innerHTML = '<p class="boot">Loja não encontrada. Confira o link.</p>'; return; }
      cleanCart(); renderPage(); trackMenu('PageView');
      if (params.has('finalizar') && cart.length) openCheckout();
    } catch (err) { app.innerHTML = `<p class="boot">Não foi possível carregar o catálogo agora. <a href="">Tentar de novo</a></p>`; console.error(err); }
  })();
})();
