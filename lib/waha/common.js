'use strict';
// Peças comuns da caixa de entrada do WhatsApp (webhook e resposta pelo PDV).

const text = (value, max) => String(value ?? '').trim().slice(0, max);

// conversa individual: número@c.us, número@s.whatsapp.net ou o identificador novo @lid
const PRIVATE_CHAT = /^[\w.+-]{5,80}@(c\.us|s\.whatsapp\.net|lid)$/;

// número de telefone de um identificador do WhatsApp (o formato @lid não traz o número)
const jidPhone = (jid) => (/@(c\.us|s\.whatsapp\.net)$/.test(String(jid || '')) ? String(jid).replace(/@.*/, '').replace(/\D/g, '').slice(-13) : '');

function messageKind(message) {
  const mime = text(message.media?.mimetype, 160).toLowerCase();
  if (!message.hasMedia && !mime) return 'text';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  if (mime) return 'document';
  return 'other';
}

function occurredAt(timestamp) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return new Date().toISOString();
  const date = new Date(value < 1e12 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

// o WAHA devolve o id como texto ou como objeto, conforme o motor (WEBJS, NOWEB, GOWS)
const messageId = (value) => text(typeof value === 'object' && value ? (value._serialized || value.id) : value, 240);

const wahaConfig = () => ({
  base: String(process.env.WAHA_URL || '').replace(/\/+$/, ''),
  key: process.env.WAHA_API_KEY || '',
  session: String(process.env.WAHA_SESSION || 'default'),
});

module.exports = { text, PRIVATE_CHAT, jidPhone, messageKind, occurredAt, messageId, wahaConfig };
