'use strict';
// Utilidades das funções de servidor da Vercel (pasta api/). Nada aqui roda no navegador.
// Segredos vêm SÓ de variáveis de ambiente da Vercel: ASAAS_API_KEY, ASAAS_WEBHOOK_SECRET, ASAAS_ENV.
const crypto = require('node:crypto');

// o Supabase "publishable" é público por desenho; serve aqui só para perguntar "este token é de alguém logado?"
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/[/]$/, '');
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || '';
// Loja dona das credenciais de integração deste servidor (o slug cadastrado no PDV). Vazio = rotas administrativas fechadas.
const INTEGRATION_STORE_SLUG = String(process.env.INTEGRATION_STORE_SLUG || '').trim().toLowerCase();
const BRAND_NAME = String(process.env.BRAND_NAME || 'OpenPDV').trim();
const AUTH_EMAIL_DOMAIN = String(process.env.AUTH_EMAIL_DOMAIN || 'example.com').trim().toLowerCase();

function send(res, status, body) {
  res.status(status);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.json(body);
}

// aceita só chamadas vindas do próprio site (o navegador envia Origin em POST)
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// Os segredos de integração pertencem à loja configurada no servidor.
async function requireUser(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m || !SUPABASE_URL || !SUPABASE_KEY || !INTEGRATION_STORE_SLUG) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${m[1]}` } });
    if (!r.ok) return null;
    const u = await r.json();
    if (!u?.id) return null;
    const stores = await fetch(`${SUPABASE_URL}/rest/v1/stores?select=id&owner_id=eq.${encodeURIComponent(u.id)}&slug=eq.${encodeURIComponent(INTEGRATION_STORE_SLUG)}&limit=1`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${m[1]}`, 'Accept-Profile': 'openpdv' },
    });
    return stores.ok && (await stores.json()).length ? u : null;
  } catch { return null; }
}

async function supabaseRpc(name, body) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', 'Accept-Profile': 'openpdv', 'Content-Profile': 'openpdv' },
    body: JSON.stringify(body || {}),
  });
  const data = await asaasJson(response);
  return { response, data };
}

async function resolvePaymentActor(req, input) {
  const user = await requireUser(req);
  if (user) return { user, publicOrder: false };
  const orderId = String(input.orderId || ''); const token = String(input.orderToken || '');
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^[a-f0-9]{48}$/.test(token)) { const e = new Error('Pedido público não autorizado'); e.status = 401; throw e; }
  const { response, data } = await supabaseRpc('public_payment_context', { p_order: orderId, p_token: token });
  if (!response.ok || !data || !data.order_id) { const e = new Error('Pedido público não autorizado'); e.status = 401; throw e; }
  return { publicOrder: true, orderId, orderToken: token, context: data };
}

async function attachPublicPayment(actor, paymentId, method) {
  if (!actor.publicOrder) return;
  const { response, data } = await supabaseRpc('public_attach_asaas_payment', { p_order: actor.orderId, p_token: actor.orderToken, p_payment: paymentId, p_method: method });
  if (!response.ok || data !== true) { const e = new Error('Não foi possível vincular a cobrança ao pedido'); e.status = 502; throw e; }
}

const safeEqual = (a, b) => {
  const A = Buffer.from(String(a || '')); const B = Buffer.from(String(b || ''));
  return A.length === B.length && A.length > 0 && crypto.timingSafeEqual(A, B);
};

const asaasConfigured = () => Boolean(process.env.ASAAS_API_KEY);
const asaasEnv = () => (process.env.ASAAS_ENV === 'production' ? 'production' : 'sandbox');

async function supabaseAdminFetch(resource, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) { const e = new Error('Persistência no Supabase não configurada'); e.status = 503; throw e; }
  return fetch(`${SUPABASE_URL}/rest/v1/${resource}`, { ...options, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Profile': 'openpdv', 'Content-Profile': 'openpdv', ...(options.headers || {}) } });
}

async function asaasFetch(endpoint, options = {}) {
  if (!process.env.ASAAS_API_KEY) { const e = new Error('Asaas não configurado no servidor'); e.status = 503; throw e; }
  const base = asaasEnv() === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';
  return fetch(base + endpoint, { ...options, headers: { 'Content-Type': 'application/json', access_token: process.env.ASAAS_API_KEY, 'User-Agent': 'OpenPDV/1.0', ...(options.headers || {}) } });
}

async function findAsaasPayment(externalReference, billingType, value) {
  if (!externalReference) return null;
  const endpoint = `/payments?externalReference=${encodeURIComponent(externalReference)}&limit=10`;
  const response = await asaasFetch(endpoint);
  const body = await asaasJson(response);
  if (!response.ok) return null;
  const expected = Math.round(Number(value) * 100);
  return (Array.isArray(body.data) ? body.data : []).find((payment) =>
    payment.externalReference === externalReference &&
    payment.billingType === billingType &&
    Math.round(Number(payment.value) * 100) === expected &&
    !['DELETED', 'REFUNDED', 'CHARGEBACK_REQUESTED'].includes(payment.status)
  ) || null;
}

async function asaasJson(response) { try { return await response.json(); } catch { return {}; } }
const asaasError = (data, fallback) => (data && data.errors && data.errors[0] && data.errors[0].description) || fallback;

module.exports = { SUPABASE_URL, SUPABASE_KEY, INTEGRATION_STORE_SLUG, BRAND_NAME, AUTH_EMAIL_DOMAIN, send, sameOrigin, requireUser, safeEqual, asaasConfigured, asaasEnv, asaasFetch, asaasJson, asaasError, findAsaasPayment, supabaseAdminFetch, supabaseRpc, resolvePaymentActor, attachPublicPayment };
