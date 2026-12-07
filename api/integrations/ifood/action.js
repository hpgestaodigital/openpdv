'use strict';
const { send, requireUser, sameOrigin } = require('../../../lib/server.js');
const { ifoodConfigured, ifoodFetch, ifoodJson } = require('../../../lib/ifood.js');

const ORDER = /^[A-Za-z0-9_-]{1,100}$/;
async function call(path, method = 'POST', body) {
  let response = await ifoodFetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok && method === 'POST' && [404, 405].includes(response.status) && /readyToPickup|dispatch/.test(path)) response = await ifoodFetch(path, { method: 'PUT', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await ifoodJson(response); if (!response.ok) { const error = new Error(data.message || data.error?.message || 'Ação recusada pelo iFood'); error.status = response.status; throw error; }
  return data;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV' });
  if (!ifoodConfigured()) return send(res, 503, { error: 'Credenciais iFood não configuradas' });
  const input = req.body || {}, action = String(input.action || ''), orderId = String(input.orderId || '');
  try {
    if (action === 'ack') {
      const eventIds = Array.isArray(input.eventIds) ? input.eventIds.filter((id) => ORDER.test(String(id))).slice(0, 100) : [];
      if (!eventIds.length) return send(res, 400, { error: 'Eventos inválidos' });
      try {
        return send(res, 200, { ok: true, data: await call('/order/v1.0/orders:acknowledgment', 'POST', { acknowledgedEventIds: eventIds }) });
      } catch (error) {
        if (error.status !== 404 && !/no route matched/i.test(error.message || '')) throw error;
        return send(res, 200, { ok: true, data: await call('/events/v1.0/events/acknowledgment', 'POST', eventIds.map((id) => ({ id }))) });
      }
    }
    if (!ORDER.test(orderId)) return send(res, 400, { error: 'Pedido inválido' });
    const paths = { confirm: 'confirm', startPreparation: 'startPreparation', readyToPickup: 'readyToPickup', dispatch: 'dispatch' };
    if (paths[action]) return send(res, 200, { ok: true, data: await call(`/order/v1.0/orders/${encodeURIComponent(orderId)}/${paths[action]}`) });
    if (action === 'cancellationReasons') return send(res, 200, { ok: true, data: await call(`/order/v1.0/orders/${encodeURIComponent(orderId)}/cancellationReasons`, 'GET') });
    if (action === 'cancel') {
      const cancellationCode = String(input.cancellationCode || ''); if (!cancellationCode || cancellationCode.length > 80) return send(res, 400, { error: 'Motivo inválido' });
      return send(res, 200, { ok: true, data: await call(`/order/v1.0/orders/${encodeURIComponent(orderId)}/requestCancellation`, 'POST', { cancellationCode, reason: String(input.reason || input.details || 'Cancelado pela loja').slice(0, 255) }) });
    }
    return send(res, 400, { error: 'Ação inválida' });
  } catch (error) { return send(res, error.status || 502, { error: error.message || 'Falha no conector iFood' }); }
};

