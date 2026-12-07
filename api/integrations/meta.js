'use strict';

const { send, sameOrigin, supabaseRpc, INTEGRATION_STORE_SLUG } = require('../../lib/server.js');
const { randomUUID } = require('node:crypto');
const events = new Set(['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'OrderPlaced']);
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!req.headers.origin || !sameOrigin(req)) return send(res, 403, { error: 'Origem inválida' });
  const { META_PIXEL_ID: pixel, META_ACCESS_TOKEN: token, META_GRAPH_VERSION: version } = process.env;
  if (!/^\d+$/.test(pixel || '') || !token || !/^v\d+\.\d+$/.test(version || '')) return send(res, 503, { error: 'Meta indisponível' });
  const { event, slug, product, order, eventId, token: orderToken } = req.body || {};
  if (!events.has(event) || !INTEGRATION_STORE_SLUG || slug !== INTEGRATION_STORE_SLUG) return send(res, 400, { error: 'Evento inválido' });

  const data = {
    event_name: event, event_time: Math.floor(Date.now() / 1000), event_id: uuid.test(eventId || '') ? eventId : randomUUID(), action_source: 'website',
    event_source_url: new URL('/c/' + encodeURIComponent(slug), req.headers.origin).href,
    user_data: { client_user_agent: String(req.headers['user-agent'] || '').slice(0, 512) },
  };
  const ip = req.headers['x-vercel-forwarded-for'];
  if (typeof ip === 'string' && require('node:net').isIP(ip.trim())) data.user_data.client_ip_address = ip.trim();
  if (uuid.test(product || '')) data.custom_data = { content_type: 'product', content_ids: [product] };

  try {
    if (event === 'OrderPlaced') {
      if (!uuid.test(order || '') || !/^[a-f0-9]{48}$/.test(orderToken || '')) return send(res, 400, { error: 'Pedido inválido' });
      const context = await supabaseRpc('public_payment_context', { p_order: order, p_token: orderToken });
      if (!context.response.ok || context.data?.order_id !== order) return send(res, 403, { error: 'Pedido inválido' });
      data.event_id = order;
    }
    const response = await fetch(`https://graph.facebook.com/${version}/${pixel}/events`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [data] }), signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return send(res, 200, { accepted: true });
  } catch { /* a falha da medição não interfere no pedido */ }
  return send(res, 502, { error: 'Não foi possível enviar o evento' });
};
