'use strict';

const sendMessage = require('../../lib/waha/send.js');
const session = require('../../lib/waha/session.js');
const inbound = require('../../lib/waha/inbound.js');
const reply = require('../../lib/waha/reply.js');

module.exports = async (req, res) => {
  if (req.query?.action === 'send') return sendMessage(req, res);
  if (req.query?.action === 'session') return session(req, res);
  if (req.query?.action === 'webhook') return inbound(req, res);   // mensagens que chegam (WAHA -> PDV)
  if (req.query?.action === 'reply') return reply(req, res);       // resposta do operador (PDV -> cliente)
  res.status(404).json({ error: 'Rota não encontrada' });
};
