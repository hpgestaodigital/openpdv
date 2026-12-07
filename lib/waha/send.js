'use strict';
const { send, sameOrigin, requireUser } = require('../server.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV para enviar mensagens' });
  const base = String(process.env.WAHA_URL || '').replace(/\/+$/, ''); const key = process.env.WAHA_API_KEY;
  if (!base || !key) return send(res, 503, { error: 'WAHA não configurado no servidor' });
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const configuredSession = String(process.env.WAHA_SESSION || 'default');
  const requestedSession = String(input.session || configuredSession).slice(0, 80);
  const sessionName = requestedSession === configuredSession ? requestedSession : configuredSession;
  const chatId = String(input.chatId || ''); const text = String(input.text || '').trim().slice(0, 4000);
  if (!/^\d{10,15}@c\.us$/.test(chatId) || !text) return send(res, 400, { error: 'Destino ou mensagem inválidos' });
  try {
    const response = await fetch(`${base}/api/sendText`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Api-Key': key }, body: JSON.stringify({ session: sessionName, chatId, text, linkPreview: false }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return send(res, response.status, { error: String(body.message || body.error || 'Falha ao enviar pelo WAHA').slice(0, 200) });
    return send(res, 200, { sent: true, id: body.id || body.key?.id || null });
  } catch (error) { return send(res, 502, { error: String(error.message || error).slice(0, 200) }); }
};
