'use strict';
process.env.SUPABASE_URL ||= 'https://projeto-teste.supabase.co'; process.env.SUPABASE_PUBLISHABLE_KEY ||= 'chave-publica-de-teste'; process.env.INTEGRATION_STORE_SLUG ||= 'loja-teste'; process.env.PUBLIC_URL ||= 'https://x.vercel.app';
// Testa as funções de servidor do Asaas com o Supabase e o Asaas simulados (nenhuma chamada real, nenhuma chave real).
const assert = require('node:assert/strict');
process.env.ASAAS_API_KEY = 'chave-de-teste'; process.env.ASAAS_WEBHOOK_SECRET = 'segredo-de-teste'; process.env.ASAAS_ENV = 'sandbox';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const calls = []; let publicPaymentAttached = false; let reconcileDuplicate = false; let reconcileMatched = true;
global.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), opts });
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  if (String(url).includes('/auth/v1/user')) {
    if (opts.headers.Authorization === 'Bearer token-valido') return json(200, { id: 'u1' });
    if (opts.headers.Authorization === 'Bearer token-cliente') return json(200, { id: 'u2' });
    return json(401, {});
  }
  if (String(url).includes('/rest/v1/stores?')) return json(200, opts.headers.Authorization === 'Bearer token-valido' ? [{ id: 's1' }] : []);
  if (String(url).includes('/rest/v1/rpc/public_payment_context')) return json(200, { order_id: '11111111-1111-4111-8111-111111111111', number: 7, total: 5990, payment_amount: 2995, balance_due: 2995, scheduled: true, name: 'Cliente público', phone: '11900000004', provider_payment_id: publicPaymentAttached ? 'pay_abc123456' : null, asaas_method: publicPaymentAttached ? 'pix' : null, payment_status: 'pending' });
  if (String(url).includes('/rest/v1/rpc/public_attach_asaas_payment')) { publicPaymentAttached = true; return json(200, true); }
  if (String(url).includes('/rest/v1/rpc/public_confirm_asaas_payment')) return json(200, true);
  if (String(url).includes('/rest/v1/rpc/reconcile_asaas_event')) return json(200, { matched: reconcileMatched, duplicate: reconcileDuplicate, payment_status: 'paid' });
  if (String(url).includes('/myAccount/status/')) return json(200, { general: 'APPROVED', commercialInfo: 'APPROVED', bankAccountInfo: 'APPROVED', documentation: 'APPROVED' });
  if (String(url).includes('/myAccount/commercialInfo/')) return json(200, { email: 'financeiro@example.com' });
  if (String(url).includes('/webhooks?')) return json(200, { data: [] });
  if (String(url).endsWith('/webhooks') && opts.method === 'POST') return json(200, { id: 'wh_1', name: 'OpenPDV - pagamentos', url: 'https://x.vercel.app/api/payments/asaas/webhook', enabled: true, interrupted: false, hasAuthToken: true, sendType: 'SEQUENTIALLY', events: JSON.parse(opts.body).events });
  if (String(url).endsWith('/customers')) return json(200, { id: 'cus_000001' });
  if (String(url).includes('/payments?externalReference=')) return json(200, { data: [] });
  if (String(url).endsWith('/payments')) return json(200, { id: 'pay_abc123456', status: 'PENDING', invoiceUrl: 'https://sandbox.asaas.com/i/pay_abc123456' });
  if (String(url).endsWith('/pixQrCode')) return json(200, { encodedImage: 'QR', payload: '000201...', expirationDate: '2026-11-10' });
  if (/\/payments\/pay_abc123456$/.test(String(url))) return json(200, { id: 'pay_abc123456', status: 'RECEIVED', value: 10, externalReference: 'SITE-1' });
  if (String(url).includes('/rest/v1/payments?')) return json(200, [{ order_id: 'ord-1', amount: 1000 }]);
  if (String(url).includes('/rest/v1/orders?')) return json(204, {});
  return json(404, {});
};
const mkRes = () => { const r = { code: 0, body: null, headers: {} }; r.status = (c) => { r.code = c; return r; }; r.setHeader = (k, v) => { r.headers[k] = v; }; r.json = (b) => { r.body = b; return r; }; return r; };
const run = async (mod, req) => { const res = mkRes(); await require(mod)({ headers: {}, method: 'POST', body: {}, query: {}, ...req }, res); return res; };
const ok = (m) => console.log('  ok  ' + m);
const auth = { authorization: 'Bearer token-valido', host: 'x.vercel.app' };
const body = { name: 'Fulano', cpfCnpj: '123.456.789-09', value: 10, externalReference: 'SITE-1', description: 'Pedido' };

(async () => {
  let r = await run('../api/payments/asaas/pix.js', { method: 'GET', headers: auth }); assert.equal(r.code, 405); ok('pix: só aceita POST');
  r = await run('../api/payments/asaas/pix.js', { headers: { host: 'x.vercel.app' }, body }); assert.equal(r.code, 401); ok('pix: sem login é recusado');
  r = await run('../api/payments/asaas/pix.js', { headers: { authorization: 'Bearer falso', host: 'x.vercel.app' }, body }); assert.equal(r.code, 401); ok('pix: token inválido é recusado');
  r = await run('../api/payments/asaas/pix.js', { headers: { ...auth, origin: 'https://invasor.com' }, body }); assert.equal(r.code, 403); ok('pix: origem de outro site é recusada');
  r = await run('../api/payments/asaas/pix.js', { headers: auth, body: { ...body, cpfCnpj: '123' } }); assert.equal(r.code, 400); ok('pix: CPF inválido é recusado');
  r = await run('../api/payments/asaas/pix.js', { headers: auth, body: { ...body, value: 999999 } }); assert.equal(r.code, 400); ok('pix: valor acima do limite é recusado');
  calls.length = 0;
  r = await run('../api/payments/asaas/pix.js', { headers: { ...auth, origin: 'https://x.vercel.app' }, body }); assert.equal(r.code, 201); assert.equal(r.body.paymentId, 'pay_abc123456'); assert.equal(r.body.payload, '000201...'); ok('pix: cria cobrança e devolve QR Code');
  const asaasCall = calls.find((c) => c.url.includes('asaas.com')); assert.ok(asaasCall.url.startsWith('https://api-sandbox.asaas.com/v3'), 'usa sandbox'); assert.equal(asaasCall.opts.headers.access_token, 'chave-de-teste'); ok('pix: usa o sandbox e envia a chave só ao Asaas');
  assert.ok(!JSON.stringify(r.body).includes('chave-de-teste')); ok('pix: a resposta nunca contém a chave');

  calls.length = 0;
  r = await run('../api/payments/asaas/card.js', { headers: { ...auth, origin: 'https://x.vercel.app' }, body: { ...body, mobilePhone: '11900000004' } });
  assert.equal(r.code, 201); assert.equal(r.body.paymentId, 'pay_abc123456'); assert.ok(r.body.invoiceUrl.startsWith('https://sandbox.asaas.com/'));
  const cardCall = calls.find((c) => c.url.endsWith('/payments')); assert.equal(JSON.parse(cardCall.opts.body).billingType, 'CREDIT_CARD'); ok('cartão: cria cobrança e devolve a fatura hospedada do Asaas');

  r = await run('../api/payments/asaas/pix.js', { headers: { ...auth, authorization: 'Bearer token-cliente' }, body });
  assert.equal(r.code, 401); ok('pix: login do cardápio não autoriza uma cobrança administrativa');

  const publicBody = { orderId: '11111111-1111-4111-8111-111111111111', orderToken: 'a'.repeat(48), cpfCnpj: '52998224725' };
  calls.length = 0;
  r = await run('../api/payments/asaas/pix.js', { headers: { host: 'x.vercel.app', origin: 'https://x.vercel.app' }, body: publicBody });
  assert.equal(r.code, 201); assert.ok(calls.some((c) => c.url.includes('public_payment_context'))); assert.ok(calls.some((c) => c.url.includes('public_attach_asaas_payment'))); ok('pix público: token do pedido autoriza e vincula a cobrança');
  const depositCall = calls.find((c) => c.url.endsWith('/payments')); assert.equal(JSON.parse(depositCall.opts.body).value, 29.95); assert.match(JSON.parse(depositCall.opts.body).description, /Sinal do agendamento/); assert.equal(r.body.amount, 2995); ok('agendamento: cobra somente o sinal de 50% e identifica a cobrança');

  r = await run('../api/payments/asaas/status.js', { method: 'GET', headers: auth, query: { id: 'pay_abc123456' } }); assert.equal(r.code, 200); assert.equal(r.body.paid, true); ok('status: Pix pago é reconhecido');
  r = await run('../api/payments/asaas/status.js', { method: 'GET', headers: auth, query: { id: '../../x' } }); assert.equal(r.code, 400); ok('status: id malformado é recusado');
  r = await run('../api/payments/asaas/status.js', { method: 'GET', headers: { host: 'x' }, query: { id: 'pay_abc123456' } }); assert.equal(r.code, 401); ok('status: sem login é recusado');
  calls.length = 0;
  r = await run('../api/payments/asaas/status.js', { method: 'GET', headers: { host: 'x' }, query: { id: 'pay_abc123456', order: publicBody.orderId, token: publicBody.orderToken } });
  assert.equal(r.code, 200); assert.equal(r.body.paid, true); assert.ok(calls.some((c) => c.url.includes('public_confirm_asaas_payment'))); ok('status público: pagamento confirmado é conciliado no pedido');

  const ev = { id: 'evt_05b708f961d739ea7eba7e4db318f621&1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_abc123456', status: 'RECEIVED', value: 10, externalReference: 'SITE-1' } };
  r = await run('../api/payments/asaas/webhook.js', { headers: {}, body: ev }); assert.equal(r.code, 401); ok('webhook: sem token é recusado');
  r = await run('../api/payments/asaas/webhook.js', { headers: { 'asaas-access-token': 'errado' }, body: ev }); assert.equal(r.code, 401); ok('webhook: token errado é recusado');
  r = await run('../api/payments/asaas/webhook.js', { headers: { 'asaas-access-token': 'segredo-de-teste' }, body: ev });
  assert.equal(r.code, 503); ok('webhook: sem persistência responde erro para o Asaas repetir');
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-de-teste'; calls.length = 0;
  const log = console.log; let logged = ''; console.log = (m) => { logged += m; };
  r = await run('../api/payments/asaas/webhook.js', { headers: { 'asaas-access-token': 'segredo-de-teste' }, body: ev });
  console.log = log;
  assert.equal(r.code, 200); assert.equal(r.body.persisted, true); assert.ok(calls.some((c) => c.url.includes('/rest/v1/rpc/reconcile_asaas_event'))); assert.ok(logged.includes('PAYMENT_RECEIVED') && !logged.includes('segredo-de-teste')); ok('webhook: concilia o evento sem registrar segredos');
  reconcileDuplicate = true; calls.length = 0;
  r = await run('../api/payments/asaas/webhook.js', { headers: { 'asaas-access-token': 'segredo-de-teste' }, body: ev });
  assert.equal(r.code, 200); assert.equal(r.body.duplicate, true); ok('webhook: reentrega do mesmo evento é idempotente');
  reconcileDuplicate = false;
  reconcileMatched = false; calls.length = 0;
  r = await run('../api/payments/asaas/webhook.js', { headers: { 'asaas-access-token': 'segredo-de-teste' }, body: ev });
  assert.equal(r.code, 200); assert.equal(r.body.matched, false); ok('webhook: cobrança sem pedido responde 200 (não pausa a fila do Asaas)');
  reconcileMatched = true;

  process.env.ASAAS_WEBHOOK_SECRET = 's'.repeat(48); calls.length = 0;
  r = await run('../api/integrations/status.js', { headers: { ...auth, origin: 'https://x.vercel.app' } });
  assert.equal(r.code, 200); assert.equal(r.body.updated, true); assert.ok(calls.some((c) => c.url.endsWith('/webhooks') && c.opts.method === 'POST')); ok('setup: cadastra webhook protegido e sequencial');
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.ASAAS_WEBHOOK_SECRET;
  r = await run('../api/payments/asaas/webhook.js', { headers: { 'asaas-access-token': '' }, body: ev }); assert.equal(r.code, 401); ok('webhook: sem segredo configurado, nada é aceito');

  r = await run('../api/integrations/status.js', { method: 'GET', headers: auth }); assert.equal(r.code, 200); assert.equal(r.body.asaasConfigured, true); assert.ok(!JSON.stringify(r.body).includes('chave-de-teste')); ok('integrations/status: diz sim/não, sem valores');
  delete process.env.ASAAS_API_KEY;
  r = await run('../api/payments/asaas/pix.js', { headers: auth, body }); assert.equal(r.code, 503); ok('pix: sem ASAAS_API_KEY responde "não configurado" (503)');
  console.log('\nTudo certo.');
})().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
