'use strict';
const { asaasEnv, asaasFetch, asaasJson, asaasError, BRAND_NAME } = require('./server.js');
const NAME = `${BRAND_NAME} - pagamentos`;
// URL pública do webhook: ASAAS_WEBHOOK_URL, ou PUBLIC_URL + /api/payments/asaas/webhook
const URL = process.env.ASAAS_WEBHOOK_URL || (process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/[/]$/, '') + '/api/payments/asaas/webhook' : '');
const EVENTS = ['PAYMENT_CREATED','PAYMENT_UPDATED','PAYMENT_CONFIRMED','PAYMENT_RECEIVED','PAYMENT_OVERDUE','PAYMENT_DELETED','PAYMENT_RESTORED','PAYMENT_REFUNDED','PAYMENT_PARTIALLY_REFUNDED','PAYMENT_RECEIVED_IN_CASH_UNDONE','PAYMENT_CHARGEBACK_REQUESTED','PAYMENT_CHARGEBACK_DISPUTE','PAYMENT_AWAITING_CHARGEBACK_REVERSAL','PAYMENT_CREDIT_CARD_CAPTURE_REFUSED'];
async function read(path) { const r = await asaasFetch(path); const d = await asaasJson(r); if (!r.ok) { const e = new Error(asaasError(d, `Falha na consulta ${path}`)); e.status = r.status; throw e; } return d; }
function snapshot(account, webhook) { return { environment: asaasEnv(), accountApproved: account?.general === 'APPROVED', accountStatus: account ? { general: account.general || null, commercialInfo: account.commercialInfo || null, bankAccountInfo: account.bankAccountInfo || null, documentation: account.documentation || null } : null, webhook: webhook ? { configured: true, enabled: Boolean(webhook.enabled), interrupted: Boolean(webhook.interrupted), protected: Boolean(webhook.hasAuthToken), sequential: webhook.sendType === 'SEQUENTIALLY', eventsComplete: EVENTS.every((e) => webhook.events?.includes(e)), penalizedRequests: Number(webhook.penalizedRequestsCount || 0) } : { configured: false }, persistenceConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) }; }
async function setupAsaas() {
  const [account, list] = await Promise.all([read('/myAccount/status/'), read('/webhooks?limit=100')]);
  const hooks = Array.isArray(list.data) ? list.data : []; let webhook = hooks.find((x) => x.url === URL) || hooks.find((x) => x.name === NAME) || null;
  if (!URL) { const e = new Error('Defina PUBLIC_URL ou ASAAS_WEBHOOK_URL no servidor'); e.status = 503; throw e; }
  const secret = String(process.env.ASAAS_WEBHOOK_SECRET || '');
  if (secret.length < 32 || secret.length > 255 || /\s/.test(secret)) { const e = new Error('Segredo seguro do webhook não configurado'); e.status = 503; throw e; }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) { const e = new Error('Persistência do pagamento não configurada'); e.status = 503; throw e; }
  let email = String(process.env.ASAAS_WEBHOOK_EMAIL || '').trim(); if (!email) email = String((await read('/myAccount/commercialInfo/')).email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { const e = new Error('E-mail de alerta do webhook não disponível na conta'); e.status = 503; throw e; }
  const body = { name: NAME, url: URL, email, enabled: true, interrupted: false, authToken: secret, events: EVENTS, sendType: 'SEQUENTIALLY', apiVersion: 3 };
  const r = await asaasFetch(webhook ? `/webhooks/${encodeURIComponent(webhook.id)}` : '/webhooks', { method: webhook ? 'PUT' : 'POST', body: JSON.stringify(body) }); const d = await asaasJson(r);
  if (!r.ok) { const e = new Error(asaasError(d, 'Não foi possível configurar o webhook')); e.status = r.status; throw e; }
  webhook = d; return { ...snapshot(account, webhook), updated: true };
}
module.exports = { setupAsaas };
