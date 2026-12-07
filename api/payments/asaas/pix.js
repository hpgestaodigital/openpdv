'use strict';
// POST /api/payments/asaas/pix  -> cria cliente + cobrança Pix no Asaas e devolve o QR Code.
// Só atende quem está logado no PDV (Authorization: Bearer <token do Supabase>) e vem do próprio site.
const { send, sameOrigin, asaasFetch, asaasJson, asaasError, findAsaasPayment, resolvePaymentActor, attachPublicPayment, BRAND_NAME } = require('../../../lib/server.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  try {
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const actor = await resolvePaymentActor(req, input);
    const name = String(actor.publicOrder ? actor.context.name : input.name || '').trim().slice(0, 100);
    const cpfCnpj = String(input.cpfCnpj || '').replace(/\D/g, '');
    const value = actor.publicOrder ? Number(actor.context.payment_amount || actor.context.total) / 100 : Number(input.value);
    if (!name || ![11, 14].includes(cpfCnpj.length) || !(value > 0) || value > 50000) return send(res, 400, { error: 'Nome, CPF/CNPJ e valor (até R$ 50.000) são obrigatórios' });
    const externalReference = actor.publicOrder ? `PEDIDO-${actor.context.number}-${actor.orderId.slice(0, 8)}` : String(input.externalReference || '').slice(0, 60);
    const description = actor.publicOrder ? `${actor.context.scheduled ? 'Sinal do agendamento' : 'Pedido'} ${BRAND_NAME} #${actor.context.number}` : String(input.description || '').slice(0, 200);

    if (actor.publicOrder && actor.context.provider_payment_id && actor.context.asaas_method === 'pix') {
      const existing = actor.context.provider_payment_id; const qResp = await asaasFetch(`/payments/${encodeURIComponent(existing)}/pixQrCode`); const qr = await asaasJson(qResp);
      if (!qResp.ok) return send(res, qResp.status, { error: asaasError(qr, 'Falha ao recuperar o QR Code Pix') });
      return send(res, 200, { paymentId: existing, status: actor.context.payment_status, amount: Math.round(value * 100), encodedImage: qr.encodedImage, payload: qr.payload, expirationDate: qr.expirationDate, reused: true });
    }

    if (actor.publicOrder) {
      const recovered = await findAsaasPayment(externalReference, 'PIX', value);
      if (recovered) {
        const qResp = await asaasFetch(`/payments/${encodeURIComponent(recovered.id)}/pixQrCode`); const qr = await asaasJson(qResp);
        if (!qResp.ok) return send(res, qResp.status, { error: asaasError(qr, 'Falha ao recuperar o QR Code Pix') });
        await attachPublicPayment(actor, recovered.id, 'pix');
        return send(res, 200, { paymentId: recovered.id, status: recovered.status, amount: Math.round(value * 100), encodedImage: qr.encodedImage, payload: qr.payload, expirationDate: qr.expirationDate, recovered: true });
      }
    }

    const cResp = await asaasFetch('/customers', { method: 'POST', body: JSON.stringify({ name, cpfCnpj, mobilePhone: String(actor.publicOrder ? actor.context.phone : input.mobilePhone || '').replace(/\D/g, '').slice(0, 11), externalReference, notificationDisabled: true }) });
    const customer = await asaasJson(cResp);
    if (!cResp.ok) return send(res, cResp.status, { error: asaasError(customer, 'Falha ao criar cliente no Asaas') });

    const dueDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const pResp = await asaasFetch('/payments', { method: 'POST', body: JSON.stringify({ customer: customer.id, billingType: 'PIX', value, dueDate, description, externalReference }) });
    const payment = await asaasJson(pResp);
    if (!pResp.ok) return send(res, pResp.status, { error: asaasError(payment, 'Falha ao criar cobrança Pix') });

    const qResp = await asaasFetch(`/payments/${encodeURIComponent(payment.id)}/pixQrCode`);
    const qr = await asaasJson(qResp);
    if (!qResp.ok) return send(res, qResp.status, { error: asaasError(qr, 'Falha ao obter o QR Code Pix') });
    await attachPublicPayment(actor, payment.id, 'pix');
    return send(res, 201, { paymentId: payment.id, status: payment.status, amount: Math.round(value * 100), encodedImage: qr.encodedImage, payload: qr.payload, expirationDate: qr.expirationDate });
  } catch (error) {
    return send(res, error.status || 502, { error: String(error.message || error).slice(0, 200) });
  }
};
