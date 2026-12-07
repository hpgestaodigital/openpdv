'use strict';

let tokenCache = { value: '', expiresAt: 0 };
const ifoodConfigured = () => Boolean(process.env.IFOOD_CLIENT_ID && process.env.IFOOD_CLIENT_SECRET && process.env.IFOOD_MERCHANT_ID);
const ifoodEnv = () => (process.env.IFOOD_ENV === 'production' ? 'production' : 'sandbox');
const base = 'https://merchant-api.ifood.com.br';

async function json(response) { try { return await response.json(); } catch { return {}; } }

async function token() {
  if (!ifoodConfigured()) { const error = new Error('iFood não configurado no servidor'); error.status = 503; throw error; }
  if (tokenCache.value && tokenCache.expiresAt > Date.now() + 60000) return tokenCache.value;
  const body = new URLSearchParams({ grantType: 'client_credentials', clientId: process.env.IFOOD_CLIENT_ID, clientSecret: process.env.IFOOD_CLIENT_SECRET });
  const response = await fetch(`${base}/authentication/v1.0/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const data = await json(response);
  if (!response.ok || !data.accessToken) { const error = new Error(data.error?.message || data.message || 'Falha ao autenticar no iFood'); error.status = response.status || 502; throw error; }
  tokenCache = { value: data.accessToken, expiresAt: Date.now() + Math.max(300, Number(data.expiresIn) || 3600) * 1000 };
  return tokenCache.value;
}

async function ifoodFetch(path, options = {}) {
  const accessToken = await token();
  return fetch(base + path, { ...options, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', 'x-polling-merchants': process.env.IFOOD_MERCHANT_ID, ...(options.headers || {}) } });
}

module.exports = { ifoodConfigured, ifoodEnv, ifoodFetch, ifoodJson: json, ifoodMerchantId: () => process.env.IFOOD_MERCHANT_ID || '' };

