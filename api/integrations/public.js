'use strict';
const { send, asaasConfigured, asaasEnv, INTEGRATION_STORE_SLUG } = require('../../lib/server.js');

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Método não permitido' }); }
  return send(res, 200, {
    asaas: asaasConfigured(),
    metaPixelId: process.env.META_PIXEL_ID || '',
    metaStore: process.env.META_PIXEL_ID && process.env.META_ACCESS_TOKEN && process.env.META_GRAPH_VERSION ? INTEGRATION_STORE_SLUG : '',
    environment: asaasEnv(),
    // Chaves do Maps JavaScript são públicas por desenho e devem estar restritas
    // ao domínio no Google Cloud. Segredos de servidor nunca entram nesta rota.
    googleMapsKey: process.env.GOOGLE_MAPS_KEY || '',
    storeAddress: process.env.STORE_ADDRESS || '',
  });
};
