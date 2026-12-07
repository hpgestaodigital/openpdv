'use strict';

const sendMessage = require('../../lib/waha/send.js');
const session = require('../../lib/waha/session.js');

module.exports = async (req, res) => {
  if (req.query?.action === 'send') return sendMessage(req, res);
  if (req.query?.action === 'session') return session(req, res);
  res.status(404).json({ error: 'Rota não encontrada' });
};
