// Minimal static server for OpenPDV: node serve.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2]) || 5173;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 65536) throw new Error('Payload muito grande');
  }
  return JSON.parse(body || '{}');
}

async function sendWaha({ session = 'default', chatId, text }) {
  const baseUrl = (process.env.WAHA_URL || process.env.WAHA_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.WAHA_API_KEY) headers['X-Api-Key'] = process.env.WAHA_API_KEY;
  return fetch(`${baseUrl}/api/sendText`, { method: 'POST', headers, body: JSON.stringify({ session, chatId, text }) });
}

async function asaasFetch(endpoint, options = {}) {
  if (!process.env.ASAAS_API_KEY) throw new Error('Asaas não configurado no servidor');
  const baseUrl = process.env.ASAAS_ENV === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';
  return fetch(`${baseUrl}${endpoint}`, { ...options, headers: { 'Content-Type': 'application/json', access_token: process.env.ASAAS_API_KEY, 'User-Agent': 'OpenPDV/1.0', ...(options.headers || {}) } });
}

async function responseJson(response) {
  const text = await response.text(); try { return JSON.parse(text); } catch { return { raw: text }; }
}

http.createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (req.method === 'GET' && urlPath === '/api/integrations/status') {
    return json(res, 200, { wahaConfigured: Boolean(process.env.WAHA_URL || process.env.WAHA_BASE_URL), printAgentConfigured: Boolean(process.env.PRINT_AGENT_URL), asaasConfigured: Boolean(process.env.ASAAS_API_KEY), supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) });
  }
  if (req.method === 'GET' && urlPath === '/api/integrations/public') {
    return json(res, 200, { asaas: Boolean(process.env.ASAAS_API_KEY), metaPixelId: '', metaStore: '', environment: process.env.ASAAS_ENV === 'production' ? 'production' : 'sandbox', googleMapsKey: process.env.GOOGLE_MAPS_KEY || '', storeAddress: process.env.STORE_ADDRESS || '' });
  }
  if (req.method === 'POST' && urlPath === '/api/print/jobs') {
    try {
      if (!process.env.PRINT_AGENT_URL) return json(res, 503, { error: 'Agente de impressão não configurado' });
      const job = await readJson(req); const headers = { 'Content-Type': 'application/json' }; if (process.env.PRINT_AGENT_KEY) headers.Authorization = `Bearer ${process.env.PRINT_AGENT_KEY}`;
      const upstream = await fetch(`${process.env.PRINT_AGENT_URL.replace(/\/$/, '')}/jobs`, { method: 'POST', headers, body: JSON.stringify(job) });
      return json(res, upstream.ok ? 202 : 502, { accepted: upstream.ok });
    } catch (error) { return json(res, 502, { error: String(error.message || error).slice(0, 200) }); }
  }
  if (req.method === 'POST' && urlPath === '/api/payments/asaas/pix') {
    try {
      const input = await readJson(req); const cpfCnpj = String(input.cpfCnpj || '').replace(/\D/g, '');
      if (!input.name || ![11, 14].includes(cpfCnpj.length) || !(Number(input.value) > 0)) return json(res, 400, { error: 'Nome, CPF/CNPJ e valor são obrigatórios' });
      const customerResponse = await asaasFetch('/customers', { method: 'POST', body: JSON.stringify({ name: input.name, cpfCnpj, mobilePhone: String(input.mobilePhone || '').replace(/\D/g, ''), externalReference: input.externalReference, notificationDisabled: true }) });
      const customer = await responseJson(customerResponse); if (!customerResponse.ok) return json(res, customerResponse.status, { error: customer.errors?.[0]?.description || 'Falha ao criar cliente Asaas' });
      const dueDate = new Date().toLocaleDateString('sv-SE');
      const paymentResponse = await asaasFetch('/payments', { method: 'POST', body: JSON.stringify({ customer: customer.id, billingType: 'PIX', value: Number(input.value), dueDate, description: input.description, externalReference: input.externalReference }) });
      const payment = await responseJson(paymentResponse); if (!paymentResponse.ok) return json(res, paymentResponse.status, { error: payment.errors?.[0]?.description || 'Falha ao criar cobrança Pix' });
      const qrResponse = await asaasFetch(`/payments/${encodeURIComponent(payment.id)}/pixQrCode`); const qr = await responseJson(qrResponse);
      if (!qrResponse.ok) return json(res, qrResponse.status, { error: qr.errors?.[0]?.description || 'Falha ao obter QR Code Pix' });
      return json(res, 201, { paymentId: payment.id, status: payment.status, encodedImage: qr.encodedImage, payload: qr.payload, expirationDate: qr.expirationDate });
    } catch (error) { return json(res, 502, { error: String(error.message || error).slice(0, 200) }); }
  }
  if (req.method === 'POST' && urlPath === '/api/payments/asaas/webhook') {
    try {
      if (!process.env.ASAAS_WEBHOOK_SECRET || req.headers['asaas-access-token'] !== process.env.ASAAS_WEBHOOK_SECRET) return json(res, 401, { error: 'Webhook não autorizado' });
      const event = await readJson(req); return json(res, 202, { received: true, event: event.event || 'unknown', paymentId: event.payment?.id || null });
    } catch (error) { return json(res, 400, { error: String(error.message || error).slice(0, 200) }); }
  }
  if (req.method === 'POST' && urlPath === '/api/waha/send') {
    try {
      const { session = 'default', chatId, text } = await readJson(req);
      if (!chatId || !text) return json(res, 400, { error: 'chatId e text são obrigatórios' });
      const upstream = await sendWaha({ session, chatId, text });
      const responseText = await upstream.text();
      res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8' });
      return res.end(responseText);
    } catch (error) { return json(res, 502, { error: String(error.message || error).slice(0, 200) }); }
  }
  if (req.method === 'POST' && urlPath === '/api/waha/webhook') {
    try {
      if (!process.env.WAHA_WEBHOOK_SECRET) return json(res, 503, { error: 'Webhook automático não configurado' });
      if (req.headers['x-webhook-secret'] !== process.env.WAHA_WEBHOOK_SECRET) return json(res, 401, { error: 'Webhook não autorizado' });
      const event = await readJson(req); const message = event.payload || event;
      const chatId = message.from || message.chatId || message.key?.remoteJid;
      const body = message.body || message.text || message.message?.conversation;
      if (message.fromMe || !chatId || !body || String(chatId).endsWith('@g.us')) return json(res, 202, { ignored: true });
      if (process.env.BOT_AUTO_REPLY !== 'true') return json(res, 202, { queued: false, reason: 'BOT_AUTO_REPLY desativado' });
      const text = process.env.BOT_GREETING || 'Olá! Recebemos sua mensagem. Em instantes continuamos seu atendimento.';
      const upstream = await sendWaha({ session: event.session || message.session || 'default', chatId, text });
      return json(res, upstream.ok ? 202 : 502, { replied: upstream.ok });
    } catch (error) { return json(res, 502, { error: String(error.message || error).slice(0, 200) }); }
  }
  const route = /^\/c\/[^/]+\/?$/.test(urlPath) ? '/cardapio.html' : urlPath;   // link público: /c/<endereço-do-cardápio>
  const file = path.normalize(path.join(root, route === '/' ? 'index.html' : route));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`OpenPDV em http://localhost:${port}`));
