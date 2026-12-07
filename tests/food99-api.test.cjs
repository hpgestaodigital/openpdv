'use strict';
process.env.SUPABASE_URL ||= 'https://projeto-teste.supabase.co'; process.env.SUPABASE_PUBLISHABLE_KEY ||= 'chave-publica-de-teste'; process.env.INTEGRATION_STORE_SLUG ||= 'loja-teste'; process.env.PUBLIC_URL ||= 'https://x.vercel.app';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.FOOD99_APP_ID = '1234567890123456789';
process.env.FOOD99_APP_SECRET = 'segredo-de-teste';
process.env.FOOD99_APP_SHOP_ID = 'loja-teste';

// servidor falso: guarda o que iria para o Supabase
const stored = [];
const serverPath = require.resolve('../lib/server.js');
require.cache[serverPath] = { id: serverPath, filename: serverPath, loaded: true, exports: {
  send(res, status, body) { res.statusCode = status; res.body = body; return body; },
  requireUser: async () => ({ id: 'user-1' }), sameOrigin: () => true,
  supabaseAdminFetch: async (resource, options = {}) => {
    stored.push({ resource, options });
    if ((options.method || 'GET') === 'GET') return { ok: true, status: 200, json: async () => [{ id: 7, event_type: 'orderNew', order_id: '1234567890123456780', payload: { order_id: '1234567890123456780' }, received_at: 'x' }] };
    return { ok: true, status: 201 };
  },
} };

// 99Food falsa
const calls = [];
global.fetch = async (url, options = {}) => {
  calls.push({ url: String(url), options });
  const u = new URL(String(url));
  if (u.pathname === '/v1/auth/authtoken/get') return { ok: true, status: 200, text: async () => '{"errno":0,"errmsg":"ok","data":{"app_id":1234567890123456789,"app_shop_id":"loja-teste","auth_token":"TOKEN","token_expiration_time":9999999999}}' };
  return { ok: true, status: 200, text: async () => '{"errno":0,"errmsg":"ok","data":true}' };
};

const lib = require('../lib/food99.js');
const route = require('../api/integrations/food99/[action].js');
const res = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const call = async (action, req) => { const r = res(); await route({ headers: {}, ...req, query: { action } }, r); return r; };

(async () => {
  // 1) inteiros de 64 bits não perdem precisão
  const parsed = lib.parseFood99Json('{"order_id":1234567890123456780,"n":[9876543210987654321, 5],"price":2500}');
  assert.equal(parsed.order_id, '1234567890123456780'); assert.equal(parsed.n[0], '9876543210987654321'); assert.equal(parsed.price, 2500);

  // 2) corpo enviado mantém o order_id como número exato
  assert.equal(lib._rawBody({ auth_token: 'T', order_id: { long: '1234567890123456780' }, reason_id: 1030 }), '{"auth_token":"T","order_id":1234567890123456780,"reason_id":1030}');

  // 3) webhook: assinatura errada é recusada e nada é gravado
  const body = '{"app_id":1234567890123456789,"app_shop_id":"loja-teste","timestamp":1615432308,"type":"orderNew","data":{"order_id":9876543210987654321,"order_info":{"order_id":9876543210987654321,"status":100}}}';
  let r = await call('webhook', { method: 'POST', rawBody: body, headers: { 'didi-header-sign': 'errado' } });
  assert.equal(r.statusCode, 401); assert.equal(stored.length, 0);

  // 4) webhook com assinatura certa: grava e responde errno 0
  const sign = crypto.createHash('md5').update(body + 'segredo-de-teste').digest('hex');
  r = await call('webhook', { method: 'POST', rawBody: body, headers: { 'didi-header-sign': sign } });
  assert.equal(r.statusCode, 200); assert.deepEqual(r.body, { errno: 0, errmsg: 'ok' });
  const row = JSON.parse(stored.at(-1).options.body);
  assert.equal(row.event_type, 'orderNew'); assert.equal(row.order_id, '9876543210987654321'); assert.equal(row.payload.order_info.order_id, '9876543210987654321');

  // 5) webhook de outra loja: aceita (errno 0) sem gravar
  const other = body.replace('"loja-teste"', '"outra"'); const before = stored.length;
  r = await call('webhook', { method: 'POST', rawBody: other, headers: { 'didi-header-sign': crypto.createHash('md5').update(other + 'segredo-de-teste').digest('hex') } });
  assert.equal(r.body.errno, 0); assert.equal(stored.length, before);

  // 6) poll devolve a fila
  r = await call('poll', { method: 'GET' });
  assert.equal(r.statusCode, 200); assert.equal(r.body.events[0].orderId, '1234567890123456780');

  // 7) confirmar: busca token e envia o order_id exato
  r = await call('action', { method: 'POST', body: { action: 'confirm', orderId: '1234567890123456780' } });
  assert.equal(r.statusCode, 200);
  assert.match(calls[0].url, /\/v1\/auth\/authtoken\/get\?app_id=1234567890123456789&app_secret=segredo-de-teste&app_shop_id=loja-teste/);
  assert.equal(calls.at(-1).url, 'https://openapi.99food.com/v1/order/order/confirm');
  assert.equal(calls.at(-1).options.body, '{"auth_token":"TOKEN","order_id":1234567890123456780}');

  // 8) cancelar exige motivo válido; 1080 exige descrição
  r = await call('action', { method: 'POST', body: { action: 'cancel', orderId: '1234567890123456780', reasonId: 9999 } }); assert.equal(r.statusCode, 400);
  r = await call('action', { method: 'POST', body: { action: 'cancel', orderId: '1234567890123456780', reasonId: 1080 } }); assert.equal(r.statusCode, 400);
  r = await call('action', { method: 'POST', body: { action: 'cancel', orderId: '1234567890123456780', reasonId: 1030 } });
  assert.equal(r.statusCode, 200); assert.equal(calls.at(-1).options.body, '{"auth_token":"TOKEN","order_id":1234567890123456780,"reason_id":1030}');

  // 9) ack marca eventos
  r = await call('action', { method: 'POST', body: { action: 'ack', eventIds: [7, 'x'] } });
  assert.equal(r.statusCode, 200); assert.equal(stored.at(-1).resource, 'food99_events?id=in.(7)');

  // 10) pedido inválido
  r = await call('action', { method: 'POST', body: { action: 'ready', orderId: '12a' } }); assert.equal(r.statusCode, 400);

  console.log('food99 ok');
})().catch((error) => { console.error(error); process.exit(1); });
