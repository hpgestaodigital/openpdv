'use strict';
// POST /api/waha/reply { conversationId, text }: o operador responde o cliente pelo PDV.
// O servidor confere que a conversa é da loja, envia pelo WAHA e grava a resposta na conversa.
const crypto = require('node:crypto');
const { send, sameOrigin, requireUser, supabaseAdminFetch, INTEGRATION_STORE_SLUG } = require('../server.js');
const { text, PRIVATE_CHAT, messageId, wahaConfig } = require('./common.js');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  const user = await requireUser(req);
  if (!user) return send(res, 401, { error: 'Entre no PDV para responder' });
  const { base, key, session } = wahaConfig();
  if (!base || !key) return send(res, 503, { error: 'WAHA não configurado no servidor' });
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const conversationId = String(input.conversationId || ''); const body = text(input.text, 4000);
  if (!UUID.test(conversationId) || !body) return send(res, 400, { error: 'Conversa ou mensagem inválida' });
  try {
    const found = await supabaseAdminFetch(`whatsapp_conversations?id=eq.${conversationId}&select=id,chat_id,stores!inner(slug)&stores.slug=eq.${encodeURIComponent(INTEGRATION_STORE_SLUG)}&limit=1`);
    const rows = found.ok ? await found.json() : [];
    const conversation = rows[0];
    if (!conversation || !PRIVATE_CHAT.test(conversation.chat_id)) return send(res, 404, { error: 'Conversa não encontrada' });

    const response = await fetch(`${base}/api/sendText`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Api-Key': key },
      body: JSON.stringify({ session, chatId: conversation.chat_id, text: body, linkPreview: false }), signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return send(res, 502, { error: text(result.message || result.error || 'O WhatsApp não aceitou a mensagem', 200) });

    // o mesmo id volta depois pelo webhook ("message.any"); a gravação ignora a repetição
    const externalId = messageId(result.id) || messageId(result.key?.id) || `pdv-${crypto.randomUUID()}`;
    const saved = await supabaseAdminFetch('rpc/ingest_whatsapp_message', {
      method: 'POST',
      body: JSON.stringify({ p_store_slug: INTEGRATION_STORE_SLUG, p_chat_id: conversation.chat_id, p_phone: '', p_name: '', p_external_id: externalId,
        p_direction: 'out', p_kind: 'text', p_body: body, p_media_mimetype: '', p_occurred_at: new Date().toISOString(), p_status: 'sent', p_sent_by: user.id }),
    });
    const data = await saved.json().catch(() => ({}));
    return send(res, 200, { sent: true, id: externalId, message_id: data.message_id || null, stored: saved.ok });
  } catch (error) { return send(res, error.status || 502, { error: text(error.message || error, 200) }); }
};
