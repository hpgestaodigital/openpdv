'use strict';
// POST /api/waha/webhook: o WAHA avisa cada mensagem; gravamos na caixa de entrada do PDV.
// Configure no WAHA: URL https://SEU-SITE/api/waha/webhook, eventos "message.any" e a mesma chave HMAC (SHA-512)
// de WAHA_WEBHOOK_SECRET. Com "message.any", o que a loja responder pelo próprio celular também aparece no PDV.
const crypto = require('node:crypto');
const { send, safeEqual, supabaseAdminFetch, INTEGRATION_STORE_SLUG } = require('../server.js');
const { text, PRIVATE_CHAT, jidPhone, messageKind, occurredAt, messageId } = require('./common.js');

function verifyWebhook(req) {
  const secret = process.env.WAHA_WEBHOOK_SECRET;
  if (!secret) return false;
  if (safeEqual(req.headers['x-webhook-secret'], secret)) return true;   // cabeçalho fixo (configuração simples)
  const supplied = text(req.headers['x-webhook-hmac'], 256).toLowerCase();
  const algorithm = text(req.headers['x-webhook-hmac-algorithm'], 20).toLowerCase();
  if (!supplied || algorithm !== 'sha512' || typeof req.rawBody !== 'string') return false;
  const expected = crypto.createHmac('sha512', secret).update(req.rawBody).digest('hex');
  return safeEqual(supplied, expected);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!verifyWebhook(req)) return send(res, 401, { error: 'Webhook não autorizado' });
  if (!INTEGRATION_STORE_SLUG) return send(res, 503, { error: 'INTEGRATION_STORE_SLUG não configurado no servidor' });
  const event = req.body && typeof req.body === 'object' ? req.body : {};
  const message = event.payload && typeof event.payload === 'object' ? event.payload : event;
  const raw = message._data || {};
  const fromMe = Boolean(message.fromMe);
  // conversa = o outro lado: em mensagem recebida é "from"; na enviada pela loja é "to"
  const chatId = text(fromMe ? (message.to || message.chatId || raw.key?.remoteJid) : (message.from || message.chatId || raw.key?.remoteJid), 180);
  // só conversas individuais: ignora grupos, canais, status e listas de transmissão
  if (!['message', 'message.any'].includes(event.event || 'message') || !PRIVATE_CHAT.test(chatId)) return send(res, 202, { ignored: true });
  const externalId = messageId(message.id) || messageId(raw.key?.id) || text(req.headers['x-webhook-request-id'], 240);
  if (!externalId) return send(res, 400, { error: 'Mensagem sem identificador' });
  const phone = jidPhone(chatId) || jidPhone(raw.key?.remoteJidAlt) || jidPhone(raw.key?.senderPn) || jidPhone(message.fromAlt) || '';
  const name = fromMe ? '' : text(raw.pushName || raw.notifyName || message.notifyName || message.pushName, 120);
  try {
    const r = await supabaseAdminFetch('rpc/ingest_whatsapp_message', {
      method: 'POST',
      body: JSON.stringify({
        p_store_slug: INTEGRATION_STORE_SLUG, p_chat_id: chatId, p_phone: phone, p_name: name, p_external_id: externalId,
        p_direction: fromMe ? 'out' : 'in', p_kind: messageKind(message), p_body: text(message.body || message.text || raw.message?.conversation, 4000),
        p_media_mimetype: text(message.media?.mimetype, 160), p_occurred_at: occurredAt(message.timestamp),
      }),
    });
    const saved = await r.json().catch(() => ({}));
    if (!r.ok) return send(res, 502, { error: text(saved.message || saved.error || 'Não foi possível guardar a mensagem', 200) });
    return send(res, 202, { received: true, duplicate: !saved.inserted });
  } catch (error) { return send(res, error.status || 502, { error: text(error.message || error, 200) }); }
};
