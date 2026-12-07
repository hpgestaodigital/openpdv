'use strict';
// POST /api/payments/asaas/webhook  <- chamado pelo Asaas quando uma cobrança muda de estado.
// Autenticação: o Asaas envia o cabeçalho "asaas-access-token" com o token que VOCÊ definiu ao cadastrar o webhook;
// ele precisa ser igual à variável ASAAS_WEBHOOK_SECRET da Vercel. Sem isso, qualquer um poderia "confirmar" pagamentos falsos.
const { send, safeEqual, supabaseAdminFetch, asaasJson } = require('../../../lib/server.js');

const PAID_EVENTS = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']);
const dbStatus = (event, status) => {
  if (PAID_EVENTS.has(event) || ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(status)) return 'paid';
  if (/REFUND|CHARGEBACK/.test(event) || /REFUND|CHARGEBACK/.test(status)) return 'refunded';
  if (/DELETE|CANCEL/.test(event) || /DELETE|CANCEL/.test(status)) return 'canceled';
  if (status === 'OVERDUE') return 'overdue';
  return 'pending';
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!process.env.ASAAS_WEBHOOK_SECRET || !safeEqual(req.headers['asaas-access-token'], process.env.ASAAS_WEBHOOK_SECRET)) return send(res, 401, { error: 'Webhook não autorizado' });
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return send(res, 503, { error: 'Conciliação de pagamentos indisponível' });
  const e = req.body && typeof req.body === 'object' ? req.body : {};
  const payment = e.payment || {};
  const paymentId = String(payment.id || '').slice(0, 70); const eventId = String(e.id || '').slice(0, 180); const event = String(e.event || 'unknown').slice(0, 90); const status = String(payment.status || '').slice(0, 30);
  if (!/^pay_[A-Za-z0-9_]{6,60}$/.test(paymentId) || !/^PAYMENT_[A-Z0-9_]{2,80}$/.test(event) || eventId.length < 6 || /[\u0000-\u001f\u007f]/.test(eventId)) return send(res, 400, { error: 'Evento de pagamento inválido' });
  let result;
  try {
    const response = await supabaseAdminFetch('rpc/reconcile_asaas_event', {
      method: 'POST', body: JSON.stringify({
        p_event_id: eventId,
        p_event_type: event,
        p_payment_id: paymentId,
        p_payment_status: dbStatus(event, status),
        p_payload: {
          payment_id: paymentId,
          payment_status: status,
          billing_type: String(payment.billingType || '').slice(0, 30),
          value: Number.isFinite(Number(payment.value)) ? Number(payment.value) : null,
          external_reference: String(payment.externalReference || '').slice(0, 80),
          event_date: String(e.dateCreated || '').slice(0, 40),
        },
      }),
    });
    result = await asaasJson(response);
    if (!response.ok) throw new Error((result && result.message) || 'Falha ao reconciliar o pagamento');
    // Cobrança sem pedido no PDV (teste manual, cobrança avulsa no painel ou pedido apagado): o evento já ficou
    // registrado como 'unmatched'. Responder 503 faria o Asaas repetir para sempre e PAUSAR a fila de webhooks,
    // travando a confirmação dos pagamentos reais. O catálogo confirma o próprio pedido também pela consulta de status.
    if (!result || result.matched !== true) {
      console.log(JSON.stringify({ asaas_webhook: true, eventId, event, paymentId, status, matched: false }));
      return send(res, 200, { received: true, persisted: true, matched: false });
    }
  } catch (error) {
    console.error(JSON.stringify({ asaas_webhook_persist_error: true, eventId, paymentId, message: String(error.message || error).slice(0, 160) }));
    return send(res, 503, { error: 'Não foi possível persistir o webhook; o Asaas deve repetir o envio' });
  }
  // registro sem dados pessoais (só ids e estado), visível em Vercel > Logs
  console.log(JSON.stringify({ asaas_webhook: true, eventId, event, paymentId, status, paidEvent: PAID_EVENTS.has(e.event), duplicate: Boolean(result.duplicate), persisted: true }));
  // responder 200 rápido: o Asaas pausa a fila do webhook se receber erros repetidos
  return send(res, 200, { received: true, persisted: true, duplicate: Boolean(result.duplicate) });
};
