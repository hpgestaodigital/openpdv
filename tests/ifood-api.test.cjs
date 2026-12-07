'use strict';
process.env.SUPABASE_URL ||= 'https://projeto-teste.supabase.co'; process.env.SUPABASE_PUBLISHABLE_KEY ||= 'chave-publica-de-teste'; process.env.INTEGRATION_STORE_SLUG ||= 'loja-teste'; process.env.PUBLIC_URL ||= 'https://x.vercel.app';
const assert = require('node:assert/strict');

const serverPath = require.resolve('../lib/server.js');
const ifoodPath = require.resolve('../lib/ifood.js');
const calls = [];
let failOrderAck = false;
require.cache[serverPath] = { id: serverPath, filename: serverPath, loaded: true, exports: {
  send(res, status, body) { res.statusCode = status; res.body = body; return body; },
  requireUser: async () => ({ id: 'user-1' }), sameOrigin: () => true,
} };
require.cache[ifoodPath] = { id: ifoodPath, filename: ifoodPath, loaded: true, exports: {
  ifoodConfigured: () => true, ifoodEnv: () => 'sandbox', ifoodMerchantId: () => 'merchant-test',
  ifoodJson: async (response) => response.data || {},
  ifoodFetch: async (path, options = {}) => {
    calls.push({ path, options });
    if (failOrderAck && path === '/order/v1.0/orders:acknowledgment') return { ok: false, status: 404, data: { message: 'no Route matched' } };
    return { ok: true, status: 200, data: options.method === 'GET' ? [{ code: 'OUT_OF_STOCK', description: 'Item indisponível' }] : {} };
  },
} };

const action = require('../api/integrations/ifood/action.js');
const response = () => ({ setHeader() {} });

(async () => {
  let res = response(); await action({ method: 'POST', headers: {}, body: { action: 'confirm', orderId: 'order-123' } }, res);
  assert.equal(res.statusCode, 200); assert.equal(calls.at(-1).path, '/order/v1.0/orders/order-123/confirm');

  res = response(); await action({ method: 'POST', headers: {}, body: { action: 'ack', eventIds: ['event-123'] } }, res);
  assert.equal(res.statusCode, 200); assert.deepEqual(JSON.parse(calls.at(-1).options.body), { acknowledgedEventIds: ['event-123'] });

  failOrderAck = true;
  res = response(); await action({ method: 'POST', headers: {}, body: { action: 'ack', eventIds: ['event-456'] } }, res);
  assert.equal(res.statusCode, 200); assert.equal(calls.at(-1).path, '/events/v1.0/events/acknowledgment');
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), [{ id: 'event-456' }]);
  failOrderAck = false;

  res = response(); await action({ method: 'POST', headers: {}, body: { action: 'cancellationReasons', orderId: 'order-123' } }, res);
  assert.equal(calls.at(-1).options.method, 'GET');

  res = response(); await action({ method: 'POST', headers: {}, body: { action: 'cancel', orderId: 'order-123', cancellationCode: 'OUT_OF_STOCK', reason: 'Item indisponível' } }, res);
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { cancellationCode: 'OUT_OF_STOCK', reason: 'Item indisponível' });

  res = response(); await action({ method: 'POST', headers: {}, body: { action: 'dispatch', orderId: '../invalid' } }, res);
  assert.equal(res.statusCode, 400);
  console.log('6 testes do ciclo iFood passaram');
})().catch((error) => { console.error(error); process.exitCode = 1; });

