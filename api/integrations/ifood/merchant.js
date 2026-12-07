'use strict';

const { send, requireUser } = require('../../../lib/server.js');
const { ifoodConfigured, ifoodEnv, ifoodFetch, ifoodJson, ifoodMerchantId } = require('../../../lib/ifood.js');

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV da loja vinculada' });
  if (!ifoodConfigured()) return send(res, 503, { error: 'Credenciais iFood não configuradas' });
  try {
    const merchant = ifoodMerchantId();
    const response = await ifoodFetch('/merchant/v1.0/merchants/' + encodeURIComponent(merchant), { signal: AbortSignal.timeout(8000) });
    const data = await ifoodJson(response);
    if (!response.ok || data.id !== merchant) return send(res, 502, { error: 'O iFood não confirmou acesso à loja configurada' });
    return send(res, 200, { id: data.id, name: data.name, environment: ifoodEnv() });
  } catch {
    return send(res, 502, { error: 'Não foi possível consultar o iFood agora' });
  }
};
