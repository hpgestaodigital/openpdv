'use strict';
// POST /api/couriers/access { courierId, phone, password }  -> cria (ou troca a senha) da conta do motoboy no app do entregador.
// Só o dono da loja logado no PDV pode chamar; a conta usa um e-mail interno derivado do celular
// (<celular>@entregador.<AUTH_EMAIL_DOMAIN>), que nunca recebe mensagens. Roda no servidor Node (Docker), não na Vercel (.vercelignore).
const { send, sameOrigin, requireUser, SUPABASE_URL, SUPABASE_KEY, AUTH_EMAIL_DOMAIN } = require('../../lib/server.js');

const DOMAIN = 'entregador.' + AUTH_EMAIL_DOMAIN;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function admin(path, method, body) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`${SUPABASE_URL}${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Accept-Profile': 'openpdv', 'Content-Profile': 'openpdv', Prefer: 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  return { r, data };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Método não permitido' }); }
  if (!sameOrigin(req)) return send(res, 403, { error: 'Origem não permitida' });
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return send(res, 503, { error: 'Cadastro de acesso indisponível no servidor' });
  if (!(await requireUser(req))) return send(res, 401, { error: 'Entre no PDV como dono da loja' });
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const courierId = String(input.courierId || '');
  const phone = String(input.phone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  const password = String(input.password || '');
  if (!UUID.test(courierId)) return send(res, 400, { error: 'Motoboy ainda não sincronizado com a nuvem. Aguarde alguns segundos.' });
  if (!/^[1-9]{2}9?\d{8}$/.test(phone)) return send(res, 400, { error: 'Cadastre o celular do motoboy com DDD.' });
  if (password.length < 6 || password.length > 72) return send(res, 400, { error: 'A senha precisa ter de 6 a 72 caracteres.' });

  // O motoboy precisa ser da loja do usuário logado: a consulta usa o token dele, então a regra de segurança do banco decide.
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')[1];
  const own = await fetch(`${SUPABASE_URL}/rest/v1/couriers?id=eq.${courierId}&select=id,name,auth_user_id`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Accept-Profile': 'openpdv' } });
  const rows = own.ok ? await own.json() : [];
  if (!rows.length) return send(res, 404, { error: 'Motoboy não encontrado nesta loja' });
  const courier = rows[0];

  try {
    let userId = courier.auth_user_id;
    if (userId) {
      const { r, data } = await admin(`/auth/v1/admin/users/${userId}`, 'PUT', { email: `${phone}@${DOMAIN}`, password, email_confirm: true });
      if (!r.ok) { console.error('[couriers/access] update', r.status, String(data.msg || data.message || '').slice(0, 120)); return send(res, 502, { error: 'Não foi possível atualizar o acesso' }); }
    } else {
      const { r, data } = await admin('/auth/v1/admin/users', 'POST', { email: `${phone}@${DOMAIN}`, password, email_confirm: true, user_metadata: { full_name: courier.name, phone, origem: 'entregador' } });
      const msg = String(data.msg || data.message || data.error_description || '');
      if (!r.ok) {
        if (r.status === 422 || /already|registered|exists/i.test(msg)) return send(res, 409, { error: 'Este celular já tem acesso de entregador em outro cadastro.' });
        console.error('[couriers/access] create', r.status, msg.slice(0, 120)); return send(res, 502, { error: 'Não foi possível criar o acesso' });
      }
      userId = data.id;
      const link = await admin(`/rest/v1/couriers?id=eq.${courierId}`, 'PATCH', { auth_user_id: userId });
      if (!link.r.ok) { await admin(`/auth/v1/admin/users/${userId}`, 'DELETE'); return send(res, 502, { error: 'Não foi possível vincular o acesso ao motoboy' }); }
    }
    return send(res, 200, { ok: true, login: phone });
  } catch (error) {
    console.error('[couriers/access]', error?.message || error);
    return send(res, 502, { error: 'Falha ao configurar o acesso' });
  }
};
