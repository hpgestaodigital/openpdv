'use strict';
// Rotas 99Food num só arquivo (prod-server: /api/integrations/food99/<rota> -> req.query.action).
// Fica fora da Vercel (.vercelignore): a 99Food roda no servidor Node (Docker, prod-server.mjs).
const { send, requireUser, sameOrigin, supabaseAdminFetch } = require('../../../lib/server.js');
const { food99Configured, food99AppShopId, parseFood99Json, validWebhookSign, orderCall, CANCEL_REASONS, FOOD99_ID } = require('../../../lib/food99.js');
// POST /api/integrations/food99/webhook  <- a 99Food chama aqui (orderNew, orderCancel, orderFinish, ...).
// Segurança: cabeçalho didi-header-sign = MD5(corpo bruto + FOOD99_APP_SECRET). Sem assinatura válida, nada é gravado.
// A 99Food reenvia até receber {"errno":0}; o limite de resposta é 6 s, então só gravamos e respondemos.

const reply = (res, status, errno, errmsg) => { res.status(status); res.setHeader('Cache-Control', 'no-store'); res.json({ errno, errmsg }); };

const webhook = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return reply(res, 405, 1, 'method not allowed'); }
  if (!food99Configured()) return reply(res, 503, 1, 'integration not configured');
  const raw = typeof req.rawBody === 'string' ? req.rawBody : '';
  if (!validWebhookSign(raw, req.headers['didi-header-sign'])) return reply(res, 401, 1, 'invalid sign');
  let event;
  try { event = parseFood99Json(raw); } catch { return reply(res, 400, 1, 'invalid json'); }
  const type = String(event.type || '').slice(0, 60);
  if (!/^[A-Za-z]{2,60}$/.test(type)) return reply(res, 400, 1, 'invalid type');
  const shop = String(event.app_shop_id || '');
  if (shop && shop !== food99AppShopId()) return reply(res, 200, 0, 'ok'); // outra loja: ignora sem pedir reenvio
  let data = event.data;
  if (typeof data === 'string') { try { data = parseFood99Json(data); } catch { /* mantém texto */ } }
  const orderId = String(data?.order_id || data?.order_info?.order_id || '');
  const row = {
    event_type: type,
    order_id: /^\d{1,20}$/.test(orderId) ? orderId : null,
    app_shop_id: shop || null,
    event_ts: Number.isSafeInteger(Number(event.timestamp)) ? Number(event.timestamp) : null,
    payload: data ?? null,
  };
  try {
    const response = await supabaseAdminFetch('food99_events', {
      method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row),
    });
    // 409 = violou o índice único (reenvio do mesmo evento): já temos o evento.
    if (!response.ok && response.status !== 409) { console.error('[food99-webhook] supabase', response.status); return reply(res, 500, 1, 'storage error'); }
  } catch (error) { console.error('[food99-webhook]', error.message); return reply(res, 500, 1, 'storage error'); }
  return reply(res, 200, 0, 'ok');
};

// GET /api/integrations/food99/poll  -> eventos da 99Food ainda não processados pelo PDV (gravados pelo webhook).

const poll = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV' });
  if (!food99Configured()) return send(res, 503, { error: 'Credenciais 99Food não configuradas' });
  try {
    const response = await supabaseAdminFetch('food99_events?select=id,event_type,order_id,payload,received_at&acked_at=is.null&order=id.asc&limit=50');
    if (!response.ok) return send(res, 502, { error: 'Falha ao ler a fila da 99Food' });
    const rows = await response.json();
    return send(res, 200, { events: rows.map((row) => ({ id: row.id, type: row.event_type, orderId: row.order_id, data: row.payload, receivedAt: row.received_at })) });
  } catch (error) { return send(res, error.status || 502, { error: error.message || 'Falha no conector 99Food' }); }
};

// POST /api/integrations/food99/action  { action, orderId, ... }
// ack: marca eventos da fila como processados | detail | confirm | ready | delivered | cancel (reasonId, reason) | reasons

const PATHS = { detail: '/v1/order/order/detail', confirm: '/v1/order/order/confirm', ready: '/v1/order/order/ready', delivered: '/v1/order/order/delivered' };

const action = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV' });
  if (!food99Configured()) return send(res, 503, { error: 'Credenciais 99Food não configuradas' });
  const input = req.body || {}; const action = String(input.action || ''); const orderId = String(input.orderId || '');
  try {
    if (action === 'reasons') return send(res, 200, { ok: true, data: CANCEL_REASONS });
    if (action === 'ack') {
      const ids = Array.isArray(input.eventIds) ? input.eventIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 100) : [];
      if (!ids.length) return send(res, 400, { error: 'Eventos inválidos' });
      const response = await supabaseAdminFetch(`food99_events?id=in.(${ids.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ acked_at: new Date().toISOString() }) });
      if (!response.ok) return send(res, 502, { error: 'Falha ao confirmar eventos da 99Food' });
      return send(res, 200, { ok: true });
    }
    if (!FOOD99_ID.test(orderId)) return send(res, 400, { error: 'Pedido inválido' });
    if (action === 'detail') return send(res, 200, { ok: true, data: await orderCall(PATHS.detail, orderId, {}, 'GET') });
    if (PATHS[action]) return send(res, 200, { ok: true, data: await orderCall(PATHS[action], orderId) });
    if (action === 'cancel') {
      const reasonId = Number(input.reasonId);
      if (!CANCEL_REASONS.some((reason) => reason.id === reasonId)) return send(res, 400, { error: 'Motivo inválido' });
      const reason = String(input.reason || '').trim().slice(0, 255);
      if (reasonId === 1080 && !reason) return send(res, 400, { error: 'Descreva o motivo do cancelamento' });
      return send(res, 200, { ok: true, data: await orderCall('/v1/order/order/cancel', orderId, { reason_id: reasonId, ...(reason ? { reason } : {}) }) });
    }
    return send(res, 400, { error: 'Ação inválida' });
  } catch (error) { return send(res, error.status || 502, { error: error.message || 'Falha no conector 99Food' }); }
};

module.exports = (req, res) => {
  const route = String(req.query?.action || '');
  if (route === 'webhook') return webhook(req, res);
  if (route === 'poll') return poll(req, res);
  if (route === 'action') return action(req, res);
  res.status(404); return res.json({ error: 'Rota não encontrada' });
};
