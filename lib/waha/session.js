'use strict';

const { send, sameOrigin, requireUser } = require('../server.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV para conectar o WhatsApp' });
  const base = (process.env.WAHA_URL || '').replace(/\/+$/, '');
  const key = process.env.WAHA_API_KEY;
  const sessionName = process.env.WAHA_SESSION || 'default';
  if (!base || !key) return send(res, 503, { error: 'WAHA não configurado no servidor' });
  const headers = { 'X-Api-Key': key, Accept: 'application/json', 'Content-Type': 'application/json' };
  const sessionPath = '/api/sessions/' + encodeURIComponent(sessionName);
  const call = (endpoint, options = {}) => fetch(base + endpoint, {
    headers, redirect: 'error', signal: AbortSignal.timeout(7000), ...options,
  });
  try {
    const response = await call(sessionPath);
    if (response.status === 404) {
      const created = await call('/api/sessions', { method: 'POST', body: JSON.stringify({ name: sessionName, start: true }) });
      if (!created.ok) return send(res, 502, { error: 'O WAHA não criou a sessão configurada' });
      return send(res, 200, { status: 'STARTING' });
    }
    if (!response.ok) return send(res, 502, { error: 'O WAHA não retornou a sessão' });
    const { status } = await response.json();
    if (status === 'STOPPED' || status === 'FAILED') {
      const restarted = await call(sessionPath + (status === 'FAILED' ? '/restart' : '/start'), { method: 'POST' });
      if (!restarted.ok) return send(res, 502, { error: 'O WAHA não iniciou a sessão' });
      return send(res, 200, { status: 'STARTING' });
    }
    if (status !== 'SCAN_QR_CODE') return send(res, 200, { status });
    const qrResponse = await call('/api/' + encodeURIComponent(sessionName) + '/auth/qr?format=image');
    const qr = await qrResponse.json().catch(() => ({}));
    if (!qrResponse.ok || qr.mimetype !== 'image/png' || !/^[A-Za-z0-9+/]+={0,2}$/.test(qr.data || '')) {
      return send(res, 502, { error: 'O QR Code expirou. Consulte a sessão novamente.' });
    }
    return send(res, 200, { status, qr: qr.data });
  } catch {
    return send(res, 502, { error: 'Não foi possível consultar o WAHA' });
  }
};
