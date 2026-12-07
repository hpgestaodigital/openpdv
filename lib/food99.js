'use strict';
// Conector 99Food (protocolo 99Food, https://developer-food.99app.com/pt-BR/openapi). Roda só no servidor.
// Variáveis: FOOD99_APP_ID, FOOD99_APP_SECRET, FOOD99_APP_SHOP_ID (id da loja no NOSSO sistema, cadastrado na 99Food)
// e, opcionalmente, FOOD99_BASE_URL (padrão https://openapi.99food.com).
// IDs da 99Food são inteiros de 64 bits: nunca passam por Number. Tratamos sempre como texto de dígitos.
const crypto = require('node:crypto');

const ID = /^\d{1,20}$/;
const food99Configured = () => Boolean(process.env.FOOD99_APP_ID && process.env.FOOD99_APP_SECRET && process.env.FOOD99_APP_SHOP_ID);
const base = () => String(process.env.FOOD99_BASE_URL || 'https://openapi.99food.com').replace(/\/+$/, '');
const appShopId = () => String(process.env.FOOD99_APP_SHOP_ID || '');

// JSON.parse que preserva inteiros grandes (>= 16 dígitos) como texto, ex.: order_id 1234567890123456789.
function parseJson(raw) {
  const text = String(raw || '');
  if (!text) return {};
  return JSON.parse(text.replace(/([:[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"'));
}

// Assinatura dos webhooks: MD5(corpo bruto + app_secret) no cabeçalho didi-header-sign.
function validWebhookSign(rawBody, header) {
  const secret = process.env.FOOD99_APP_SECRET;
  if (!secret || !header || typeof rawBody !== 'string') return false;
  const expected = crypto.createHash('md5').update(rawBody + secret).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(String(header).trim().toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function apiError(data, fallback, status = 502) {
  const error = new Error(data?.errmsg ? `99Food: ${data.errmsg} (${data.errno})` : fallback);
  error.status = status; error.errno = data?.errno; return error;
}

async function call(path, { method = 'GET', params = {}, body = null } = {}) {
  const url = new URL(base() + path);
  if (method === 'GET') for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : body,
    signal: AbortSignal.timeout(10000),
  });
  let data = {};
  try { data = parseJson(await response.text()); } catch { data = {}; }
  if (!response.ok) throw apiError(data, `99Food respondeu HTTP ${response.status}`, response.status);
  return data;
}

// Monta o corpo JSON com os IDs de 64 bits como número sem perder precisão.
function rawBody(fields) {
  return '{' + Object.entries(fields).map(([key, value]) => {
    if (value && typeof value === 'object' && value.long) return `${JSON.stringify(key)}:${value.long}`;
    return `${JSON.stringify(key)}:${JSON.stringify(value)}`;
  }).join(',') + '}';
}

let tokenCache = { value: '', expiresAt: 0 };
let refreshedAt = 0;
async function authToken(force = false) {
  if (!food99Configured()) { const e = new Error('99Food não configurada no servidor'); e.status = 503; throw e; }
  if (!force && tokenCache.value && tokenCache.expiresAt > Date.now() + 5 * 60000) return tokenCache.value;
  const params = { app_id: process.env.FOOD99_APP_ID, app_secret: process.env.FOOD99_APP_SECRET, app_shop_id: appShopId() };
  let data = await call('/v1/auth/authtoken/get', { params });
  // 10102 = token expirado: renova (cooldown de 2 min na 99Food) e busca de novo.
  if (data.errno === 10102 && Date.now() - refreshedAt > 120000) {
    refreshedAt = Date.now();
    const refreshed = await call('/v1/auth/authtoken/refresh', { params });
    if (refreshed.errno !== 0) throw apiError(refreshed, 'Falha ao renovar o token da 99Food');
    data = await call('/v1/auth/authtoken/get', { params });
  }
  if (data.errno !== 0 || !data.data?.auth_token) throw apiError(data, 'Falha ao obter o token da 99Food');
  const exp = Number(data.data.token_expiration_time) * 1000;
  tokenCache = { value: data.data.auth_token, expiresAt: Number.isFinite(exp) && exp > Date.now() ? exp : Date.now() + 3600000 };
  return tokenCache.value;
}

// Chamada autenticada a um endpoint de pedido. orderId: texto de dígitos.
async function orderCall(path, orderId, extra = {}, method = 'POST') {
  if (!ID.test(String(orderId))) { const e = new Error('Pedido inválido'); e.status = 400; throw e; }
  const run = async (token) => (method === 'GET'
    ? call(path, { params: { auth_token: token, order_id: orderId } })
    : call(path, { method, body: rawBody({ auth_token: token, order_id: { long: orderId }, ...extra }) }));
  let data = await run(await authToken());
  if (data.errno === 10102) data = await run(await authToken(true));
  if (data.errno !== 0) throw apiError(data, 'Ação recusada pela 99Food', 422);
  return data.data;
}

const CANCEL_REASONS = [
  { id: 1010, label: 'Item esgotado' },
  { id: 1020, label: 'Loja fechada hoje' },
  { id: 1030, label: 'Loja muito ocupada' },
  { id: 1040, label: 'Acidente ou falta de energia/água' },
  { id: 1050, label: 'Problema com o cliente' },
  { id: 1060, label: 'Sem entregador (entrega própria)' },
  { id: 1070, label: 'Catálogo precisa ser atualizado' },
  { id: 1071, label: 'Fora da área de entrega (entrega própria)' },
  { id: 1072, label: 'Endereço em área insegura (entrega própria)' },
  { id: 1073, label: 'Suspeita de fraude ou trote' },
  { id: 1074, label: 'Dúvida sobre taxas ou promoções' },
  { id: 1080, label: 'Outro motivo (descreva)' },
];

module.exports = { food99Configured, food99AppShopId: appShopId, parseFood99Json: parseJson, validWebhookSign, orderCall, authToken, CANCEL_REASONS, FOOD99_ID: ID, _rawBody: rawBody };
