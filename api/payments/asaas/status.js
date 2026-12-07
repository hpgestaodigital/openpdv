'use strict';
// GET /api/payments/asaas/status?id=pay_xxx -> consulta a cobrança direto no Asaas (fonte oficial).
// O PDV usa isto para saber se o Pix já foi pago, sem depender só do webhook.
const { send, requireUser, asaasFetch, asaasJson, asaasError, supabaseRpc } = require('../../../lib/server.js');

const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Método não permitido' }); }
  const user = await requireUser(req); let publicOrder = null;
  const id = String((req.query && req.query.id) || '');
  if (!/^pay_[A-Za-z0-9_]{6,60}$/.test(id)) return send(res, 400, { error: 'Identificador de cobrança inválido' });
  try {
    if (!user) {
      const orderId = String(req.query?.order || ''); const token = String(req.query?.token || '');
      if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^[a-f0-9]{48}$/.test(token)) return send(res, 401, { error: 'Consulta não autorizada' });
      const ctx = await supabaseRpc('public_payment_context', { p_order: orderId, p_token: token });
      if (!ctx.response.ok || !ctx.data || ctx.data.provider_payment_id !== id) return send(res, 401, { error: 'Consulta não autorizada' });
      publicOrder = { orderId, token };
    }
    const r = await asaasFetch(`/payments/${encodeURIComponent(id)}`);
    const p = await asaasJson(r);
    if (!r.ok) return send(res, r.status, { error: asaasError(p, 'Falha ao consultar a cobrança') });
    const paid = PAID.has(p.status);
    if (paid && publicOrder) {
      const saved = await supabaseRpc('public_confirm_asaas_payment', { p_order: publicOrder.orderId, p_token: publicOrder.token, p_payment: id });
      if (!saved.response.ok || saved.data !== true) return send(res, 502, { error: 'Pagamento confirmado, mas o pedido ainda não foi conciliado' });
    }
    return send(res, 200, { id: p.id, status: p.status, paid, value: p.value, externalReference: p.externalReference || null });
  } catch (error) {
    return send(res, error.status || 502, { error: String(error.message || error).slice(0, 200) });
  }
};
