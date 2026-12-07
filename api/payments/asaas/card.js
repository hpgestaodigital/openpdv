'use strict';
// POST /api/payments/asaas/card -> cria uma cobrança de cartão e devolve a
// Fatura hospedada do Asaas. O PDV nunca recebe nem armazena dados do cartão.
const { send, sameOrigin, asaasFetch, asaasJson, asaasError, findAsaasPayment, resolvePaymentActor, attachPublicPayment, BRAND_NAME } = require('../../../lib/server.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  try {
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const actor = await resolvePaymentActor(req, input);
    const name = String(actor.publicOrder ? actor.context.name : input.name || '').trim().slice(0, 100);
    const cpfCnpj = String(input.cpfCnpj || '').replace(/\D/g, '');
    const mobilePhone = String(actor.publicOrder ? actor.context.phone : input.mobilePhone || '').replace(/\D/g, '').slice(0, 11);
    const value = actor.publicOrder ? Number(actor.context.payment_amount || actor.context.total) / 100 : Number(input.value);
    if (!name || ![11, 14].includes(cpfCnpj.length) || ![10, 11].includes(mobilePhone.length) || !(value > 0) || value > 50000) return send(res, 400, { error: 'Nome, WhatsApp, CPF/CNPJ e valor (até R$ 50.000) são obrigatórios' });
    const externalReference = actor.publicOrder ? `PEDIDO-${actor.context.number}-${actor.orderId.slice(0, 8)}` : String(input.externalReference || '').slice(0, 60);
    const description = actor.publicOrder ? `${actor.context.scheduled ? 'Sinal do agendamento' : 'Pedido'} ${BRAND_NAME} #${actor.context.number}` : String(input.description || '').slice(0, 200);

    if (actor.publicOrder && actor.context.provider_payment_id && actor.context.asaas_method === 'credit') {
      const existing = actor.context.provider_payment_id; const pResp = await asaasFetch(`/payments/${encodeURIComponent(existing)}`); const payment = await asaasJson(pResp);
      if (!pResp.ok || !payment.invoiceUrl) return send(res, pResp.status || 502, { error: asaasError(payment, 'Falha ao recuperar a página segura do cartão') });
      return send(res, 200, { paymentId: existing, status: payment.status, amount: Math.round(value * 100), invoiceUrl: payment.invoiceUrl, reused: true });
    }

    if (actor.publicOrder) {
      const recovered = await findAsaasPayment(externalReference, 'CREDIT_CARD', value);
      if (recovered && recovered.invoiceUrl) {
        await attachPublicPayment(actor, recovered.id, 'credit');
        return send(res, 200, { paymentId: recovered.id, status: recovered.status, amount: Math.round(value * 100), invoiceUrl: recovered.invoiceUrl, recovered: true });
      }
    }

    const cResp = await asaasFetch('/customers', { method: 'POST', body: JSON.stringify({ name, cpfCnpj, mobilePhone, externalReference, notificationDisabled: true }) });
    const customer = await asaasJson(cResp);
    if (!cResp.ok) return send(res, cResp.status, { error: asaasError(customer, 'Falha ao criar cliente no Asaas') });

    const dueDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const pResp = await asaasFetch('/payments', { method: 'POST', body: JSON.stringify({ customer: customer.id, billingType: 'CREDIT_CARD', value, dueDate, description, externalReference }) });
    const payment = await asaasJson(pResp);
    if (!pResp.ok) return send(res, pResp.status, { error: asaasError(payment, 'Falha ao criar cobrança no cartão') });
    if (!payment.id || !payment.invoiceUrl) return send(res, 502, { error: 'O Asaas não devolveu a página segura do cartão' });
    await attachPublicPayment(actor, payment.id, 'credit');
    return send(res, 201, { paymentId: payment.id, status: payment.status, amount: Math.round(value * 100), invoiceUrl: payment.invoiceUrl });
  } catch (error) {
    return send(res, error.status || 502, { error: String(error.message || error).slice(0, 200) });
  }
};
