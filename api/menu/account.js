'use strict';
// POST /api/menu/account -> cria a conta do cliente do cardápio com celular + senha, sem SMS e sem e-mail.
// O Supabase Auth exige um e-mail: usamos um endereço interno derivado do celular (nunca recebe mensagens)
// e criamos o usuário já confirmado com a chave de servidor. O login depois é feito no navegador com
// signInWithPassword usando o mesmo endereço interno (accountEmail no cardapio.js).
const { send, sameOrigin, SUPABASE_URL, AUTH_EMAIL_DOMAIN } = require('../../lib/server.js');

const DOMAIN = 'cliente.' + AUTH_EMAIL_DOMAIN;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const attempts = new Map(); // ip -> [timestamps]

function clientIp(req) {
  // o último endereço é o que o proxy reverso viu; os anteriores podem ter sido enviados pelo próprio cliente
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return chain[chain.length - 1] || req.socket?.remoteAddress || 'desconhecido';
}

function rateLimited(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now); attempts.set(ip, list);
  if (attempts.size > 5000) for (const [k, v] of attempts) if (!v.some((t) => now - t < WINDOW_MS)) attempts.delete(k);
  return list.length > MAX_PER_WINDOW;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return send(res, 503, { error: 'Cadastro indisponível no momento. Fale com a loja pelo WhatsApp.' });

  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const name = String(input.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const phone = String(input.phone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  const password = String(input.password || '');
  if (name.length < 2) return send(res, 400, { error: 'Informe seu nome.', field: 'name' });
  if (!/^[1-9]{2}9?\d{8}$/.test(phone)) return send(res, 400, { error: 'Informe o celular com DDD.', field: 'phone' });
  if (password.length < 6 || password.length > 72) return send(res, 400, { error: 'A senha precisa ter de 6 a 72 caracteres.', field: 'password' });
  if (rateLimited(clientIp(req))) return send(res, 429, { error: 'Muitas tentativas. Tente de novo mais tarde.' });

  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${phone}@${DOMAIN}`, password, email_confirm: true, user_metadata: { full_name: name, phone, origem: 'cardapio' } }),
    });
    if (r.ok) return send(res, 201, { ok: true });
    const data = await r.json().catch(() => ({}));
    const msg = String(data.msg || data.message || data.error_description || data.error || '');
    if (r.status === 422 || /already|registered|exists/i.test(msg)) return send(res, 409, { error: 'Este celular já tem conta. Entre com sua senha.' });
    if (/password/i.test(msg)) return send(res, 400, { error: 'Escolha uma senha mais forte.', field: 'password' });
    console.error('[menu/account] supabase', r.status, msg.slice(0, 160));
    return send(res, 502, { error: 'Não foi possível criar a conta agora. Tente novamente.' });
  } catch (error) {
    console.error('[menu/account]', error?.message || error);
    return send(res, 502, { error: 'Não foi possível criar a conta agora. Tente novamente.' });
  }
};
