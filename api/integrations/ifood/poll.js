'use strict';
const { send, requireUser } = require('../../../lib/server.js');
const { ifoodConfigured, ifoodFetch, ifoodJson, ifoodMerchantId } = require('../../../lib/ifood.js');

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV' });
  if (!ifoodConfigured()) return send(res, 503, { error: 'Credenciais iFood não configuradas' });
  try {
    let response = await ifoodFetch('/order/v1.0/orders:polling'); let events = await ifoodJson(response);
    // O portal mantém duas rotas de polling em paralelo. Algumas contas de teste
    // liberam apenas o módulo Events, mesmo quando o módulo Order está autorizado.
    if (!response.ok && (response.status === 404 || /no route matched/i.test(events.message || events.error?.message || ''))) {
      response = await ifoodFetch('/events/v1.0/events:polling'); events = await ifoodJson(response);
    }
    if (!response.ok) return send(res, response.status, { error: events.message || events.error?.message || 'Falha ao consultar eventos do iFood' });
    const raw = Array.isArray(events) ? events : Array.isArray(events.events) ? events.events : [];
    const list = raw.filter((event) => !event.merchantId || event.merchantId === ifoodMerchantId());
    const isPlaced = (event) => {
      const code = String(event.code || '').toUpperCase();
      const fullCode = String(event.fullCode || '').toUpperCase();
      return code === 'PLC' || code.includes('PLACED') || fullCode.includes('PLACED');
    };
    const placed = list.filter((event) => isPlaced(event) && event.orderId);
    const orders = [];
    const processedPlacedEventIds = new Set();
    for (const event of placed) {
      const detailResponse = await ifoodFetch(`/order/v1.0/orders/${encodeURIComponent(event.orderId)}`); const detail = await ifoodJson(detailResponse);
      // O iFood pode publicar PLACED alguns segundos antes de disponibilizar os
      // detalhes. Enquanto isso, não confirmamos o evento: o próximo polling
      // tentará novamente e evita perder o pedido.
      if (detailResponse.ok) { orders.push(detail); processedPlacedEventIds.add(event.id); }
    }
    const ackEventIds = list
      .filter((event) => !isPlaced(event) || processedPlacedEventIds.has(event.id))
      .map((event) => event.id)
      .filter(Boolean);
    return send(res, 200, { events: list, orders, ackEventIds });
  } catch (error) { return send(res, error.status || 502, { error: error.message || 'Falha no conector iFood' }); }
};

