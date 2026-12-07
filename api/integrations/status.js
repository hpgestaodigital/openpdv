'use strict';
// GET /api/integrations/status -> diz ao PDV quais integrações do servidor estão configuradas (só sim/não, nunca os valores).
const { send, sameOrigin, requireUser, asaasConfigured, asaasEnv } = require('../../lib/server.js');
const { setupAsaas } = require('../../lib/asaas-setup.js');
const { ifoodConfigured, ifoodEnv } = require('../../lib/ifood.js');

async function remoteStatus(req) {
  if (!process.env.INTEGRATIONS_PROXY_URL || (asaasConfigured() && ifoodConfigured())) return {};
  try {
    const base = new URL(process.env.INTEGRATIONS_PROXY_URL);
    if (base.protocol !== 'https:') return {};
    const response = await fetch(new URL('/api/integrations/status', base), {
      headers: { Authorization: req.headers.authorization || '' },
      signal: AbortSignal.timeout(10000),
    });
    return response.ok ? await response.json() : {};
  } catch { return {}; }
}

module.exports = async (req, res) => {
  if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV' });
  if (req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
    try { return send(res, 200, await setupAsaas()); }
    catch (error) { return send(res, error.status || 502, { error: String(error.message || error).slice(0, 200) }); }
  }
  const remote = await remoteStatus(req);
  return send(res, 200, {
    asaasConfigured: asaasConfigured() || Boolean(remote.asaasConfigured),
    asaasEnv: asaasConfigured() ? asaasEnv() : (remote.asaasEnv || asaasEnv()),
    asaasWebhookConfigured: Boolean(process.env.ASAAS_WEBHOOK_SECRET) || Boolean(remote.asaasWebhookConfigured),
    asaasPersistenceConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) || Boolean(remote.asaasPersistenceConfigured),
    ifoodConfigured: ifoodConfigured() || Boolean(remote.ifoodConfigured),
    ifoodEnv: ifoodConfigured() ? ifoodEnv() : (remote.ifoodEnv || ifoodEnv()),
    ifoodMerchantConfigured: Boolean(process.env.IFOOD_MERCHANT_ID) || Boolean(remote.ifoodMerchantConfigured),
    wahaConfigured: Boolean(process.env.WAHA_URL && process.env.WAHA_API_KEY),
    printAgentConfigured: false,
  });
};
