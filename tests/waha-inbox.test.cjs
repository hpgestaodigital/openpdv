'use strict';
// Testa a caixa de entrada do WhatsApp (webhook e resposta) com Supabase e WAHA simulados. Nenhuma chamada real.
process.env.SUPABASE_URL = 'https://projeto-teste.supabase.co'; process.env.SUPABASE_PUBLISHABLE_KEY = 'chave-publica-de-teste';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-de-teste'; process.env.INTEGRATION_STORE_SLUG = 'loja-teste';
process.env.WAHA_URL = 'https://waha.example.com'; process.env.WAHA_API_KEY = 'waha-de-teste'; process.env.WAHA_WEBHOOK_SECRET = 'segredo-webhook';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const CONV = '22222222-2222-4222-8222-222222222222';
let ingests = [], sent = [], wahaFails = false;
global.fetch = async (url, opts = {}) => {
  const u = String(url); const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  if (u.includes('/auth/v1/user')) return opts.headers.Authorization === 'Bearer token-valido' ? json(200, { id: 'u1' }) : json(401, {});
  if (u.includes('/rest/v1/stores?')) return json(200, [{ id: 's1' }]);
  if (u.includes('/rest/v1/rpc/ingest_whatsapp_message')) { ingests.push(JSON.parse(opts.body)); return json(200, { conversation_id: CONV, message_id: 'm1', inserted: true }); }
  if (u.includes('/rest/v1/whatsapp_conversations?')) return json(200, u.includes(CONV) ? [{ id: CONV, chat_id: '5511987654321@c.us', stores: { slug: 'loja-teste' } }] : []);
  if (u === 'https://waha.example.com/api/sendText') { sent.push(JSON.parse(opts.body)); return wahaFails ? json(500, { message: 'sessão desconectada' }) : json(201, { id: { _serialized: 'true_5511987654321@c.us_ABC' } }); }
  return json(404, {});
};
const mkRes = () => { const r = { code: 0, body: null, headers: {} }; r.status = (c) => { r.code = c; return r; }; r.setHeader = (k, v) => { r.headers[k] = v; }; r.json = (b) => { r.body = b; return r; }; return r; };
const handler = require('../api/waha/[action].js');
const run = async (action, req) => { const res = mkRes(); await handler({ headers: {}, method: 'POST', body: {}, ...req, query: { action } }, res); return res; };
const ok = (m) => console.log('  ok  ' + m);
const signed = (event) => { const raw = JSON.stringify(event); return { body: event, rawBody: raw, headers: { 'x-webhook-hmac': crypto.createHmac('sha512', 'segredo-webhook').update(raw).digest('hex'), 'x-webhook-hmac-algorithm': 'sha512' } }; };
const msg = (payload) => ({ event: 'message.any', session: 'default', payload: { id: 'false_5511987654321@c.us_X1', timestamp: 1765130000, from: '5511987654321@c.us', to: '5511900000000@c.us', fromMe: false, body: 'Oi, vocês entregam?', hasMedia: false, _data: { pushName: 'Maria' }, ...payload } });

(async () => {
  let r = await run('webhook', { body: msg({}) }); assert.equal(r.code, 401); ok('webhook: sem assinatura é recusado');
  r = await run('webhook', { ...signed(msg({})), headers: { 'x-webhook-hmac': 'errado', 'x-webhook-hmac-algorithm': 'sha512' } }); assert.equal(r.code, 401); ok('webhook: assinatura errada é recusada');
  r = await run('webhook', signed(msg({}))); assert.equal(r.code, 202);
  assert.deepEqual([ingests[0].p_direction, ingests[0].p_chat_id, ingests[0].p_phone, ingests[0].p_name, ingests[0].p_body, ingests[0].p_store_slug], ['in', '5511987654321@c.us', '5511987654321', 'Maria', 'Oi, vocês entregam?', 'loja-teste']); ok('webhook: mensagem do cliente entra na conversa');
  r = await run('webhook', { body: msg({}), headers: { 'x-webhook-secret': 'segredo-webhook' } }); assert.equal(r.code, 202); ok('webhook: aceita também o cabeçalho fixo');
  ingests = [];
  r = await run('webhook', signed(msg({ fromMe: true, from: '5511900000000@c.us', to: '5511987654321@c.us', body: 'Entregamos sim' }))); assert.equal(r.code, 202);
  assert.equal(ingests[0].p_direction, 'out'); assert.equal(ingests[0].p_chat_id, '5511987654321@c.us'); ok('webhook: resposta feita pelo celular da loja aparece como enviada');
  ingests = [];
  r = await run('webhook', signed(msg({ from: '120363000000@g.us' }))); assert.equal(r.body.ignored, true); assert.equal(ingests.length, 0); ok('webhook: grupo é ignorado');
  r = await run('webhook', signed(msg({ from: 'status@broadcast' }))); assert.equal(r.body.ignored, true); ok('webhook: status é ignorado');
  r = await run('webhook', signed(msg({ hasMedia: true, body: '', media: { mimetype: 'audio/ogg; codecs=opus' } }))); assert.equal(ingests[0].p_kind, 'audio'); ok('webhook: áudio é marcado como áudio');

  const auth = { authorization: 'Bearer token-valido', host: 'loja.example.com' };
  r = await run('reply', { headers: { host: 'loja.example.com' }, body: { conversationId: CONV, text: 'Olá!' } }); assert.equal(r.code, 401); ok('resposta: sem login é recusada');
  r = await run('reply', { headers: { ...auth, origin: 'https://invasor.com' }, body: { conversationId: CONV, text: 'Olá!' } }); assert.equal(r.code, 403); ok('resposta: outro site é recusado');
  r = await run('reply', { headers: auth, body: { conversationId: CONV, text: '   ' } }); assert.equal(r.code, 400); ok('resposta: texto vazio é recusado');
  r = await run('reply', { headers: auth, body: { conversationId: '33333333-3333-4333-8333-333333333333', text: 'Olá!' } }); assert.equal(r.code, 404); ok('resposta: conversa de outra loja não é encontrada');
  ingests = []; sent = [];
  r = await run('reply', { headers: auth, body: { conversationId: CONV, text: 'Olá! Entregamos sim.' } }); assert.equal(r.code, 200); assert.equal(r.body.sent, true);
  assert.deepEqual(sent[0], { session: 'default', chatId: '5511987654321@c.us', text: 'Olá! Entregamos sim.', linkPreview: false });
  assert.equal(ingests[0].p_direction, 'out'); assert.equal(ingests[0].p_external_id, 'true_5511987654321@c.us_ABC'); assert.equal(ingests[0].p_sent_by, 'u1'); ok('resposta: envia pelo WAHA e grava na conversa com o mesmo id do webhook');
  wahaFails = true; ingests = [];
  r = await run('reply', { headers: auth, body: { conversationId: CONV, text: 'Olá!' } }); assert.equal(r.code, 502); assert.match(r.body.error, /sessão desconectada/); assert.equal(ingests.length, 0); ok('resposta: falha do WAHA aparece para o operador e nada é gravado como enviado');
  console.log('waha-inbox: todos os testes passaram');
})().catch((e) => { console.error(e); process.exit(1); });
