// Servidor de produção (Docker ou qualquer host Node): alternativa à Vercel.
// - Serve publish/out (gerado por publish/build.mjs) com os mesmos redirects, rewrites e cabeçalhos do vercel.json.
// - Executa as funções de api/ (formato Vercel: module.exports = async (req, res)) com um adaptador mínimo.
// Uso: node publish/build.mjs && node prod-server.mjs   (PORT, HOST opcionais)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'publish', 'out');
const apiDir = path.join(root, 'api');
const require = createRequire(import.meta.url);
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';
const MAX_BODY = 1024 * 1024;
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
let integrationsProxy = null;
try {
  const candidate = new URL(process.env.INTEGRATIONS_PROXY_URL || '');
  if (candidate.protocol === 'https:') integrationsProxy = candidate;
} catch {}

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};

// "/c/:slug" -> regex; "/((?!pdv).*)" já é regex no formato da Vercel
const toRegex = (source) => new RegExp('^' + source.replace(/:(\w+)/g, '([^/]+)') + '$');
const hostOf = (req) => String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();
const matchHas = (rule, req) => !rule.has || rule.has.every((h) => h.type !== 'host' || h.value.toLowerCase() === hostOf(req));
const redirects = (vercel.redirects || []).map((r) => ({ ...r, re: toRegex(r.source) }));
const rewrites = (vercel.rewrites || []).map((r) => ({ ...r, re: toRegex(r.source) }));
const headerRules = (vercel.headers || []).map((r) => ({ ...r, re: toRegex(r.source) }));

function applyHeaders(res, urlPath) {
  for (const rule of headerRules) if (rule.re.test(urlPath)) for (const h of rule.headers) res.setHeader(h.key, h.value);
}

// ---------- adaptador das funções da Vercel ----------
const handlers = new Map();
function loadHandler(urlPath) {
  const rel = urlPath.replace(/^\/api\//, '').replace(/\/+$/, '');
  if (!/^[a-z0-9/_-]+$/i.test(rel) || rel.includes('..')) return null;
  let file = path.join(apiDir, rel + '.js');
  let routeParam = null;
  if (!fs.existsSync(file)) {
    const parts = rel.split('/');
    routeParam = parts.pop();
    file = path.join(apiDir, ...parts, '[action].js');
  }
  if (!file.startsWith(apiDir + path.sep) || !fs.existsSync(file)) return null;
  if (!handlers.has(file)) handlers.set(file, require(file));
  const mod = handlers.get(file);
  const handler = typeof mod === 'function' ? mod : mod.default;
  if (!routeParam || typeof handler !== 'function') return handler;
  return (req, res) => {
    req.query = { ...(req.query || {}), action: routeParam };
    return handler(req, res);
  };
}

async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) { const e = new Error('Payload muito grande'); e.status = 413; throw e; }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  req.rawBody = raw; // webhooks que assinam o corpo bruto (99Food) precisam do texto original
  const type = String(req.headers['content-type'] || '');
  if (!raw) return undefined;
  if (type.includes('application/json')) { try { return JSON.parse(raw); } catch { const e = new Error('JSON inválido'); e.status = 400; throw e; } }
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  return raw;
}

function shouldProxy(urlPath) {
  if (!integrationsProxy) return false;
  if (urlPath === '/api/integrations/public') return true;
  if (urlPath.startsWith('/api/payments/asaas/')) return !process.env.ASAAS_API_KEY;
  if (urlPath.startsWith('/api/integrations/ifood/')) return !(process.env.IFOOD_CLIENT_ID && process.env.IFOOD_CLIENT_SECRET);
  return false;
}

async function proxyIntegration(req, res, url) {
  const target = new URL(url.pathname + url.search, integrationsProxy);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value == null || ['host', 'connection', 'content-length', 'transfer-encoding'].includes(name.toLowerCase())) continue;
    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  // Mantém as validações same-origin das funções publicadas sem expor segredos no proxy.
  if (headers.has('origin')) headers.set('origin', integrationsProxy.origin);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    let body;
    if (!['GET', 'HEAD'].includes(req.method)) {
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) { const error = new Error('Payload muito grande'); error.status = 413; throw error; }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    const upstream = await fetch(target, { method: req.method, headers, body, signal: controller.signal, redirect: 'manual' });
    res.statusCode = upstream.status;
    for (const name of ['content-type', 'cache-control', 'location']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } finally {
    clearTimeout(timeout);
  }
}

function decorate(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (value) => { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); return res; };
  res.send = (value) => {
    if (value && typeof value === 'object' && !Buffer.isBuffer(value)) return res.json(value);
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(value); return res;
  };
  return res;
}

async function runApi(req, res, url) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (shouldProxy(url.pathname)) {
    try { return await proxyIntegration(req, res, url); }
    catch (error) {
      console.error('[integration-proxy]', url.pathname, error?.message || error);
      if (!res.headersSent) { res.writeHead(error.status || 502, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: error.status ? error.message : 'Integração temporariamente indisponível' })); }
      return;
    }
  }
  const handler = loadHandler(url.pathname);
  if (!handler) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end('{"error":"Rota não encontrada"}'); }
  try {
    req.query = Object.fromEntries(url.searchParams);
    req.body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
    await handler(req, decorate(res));
  } catch (error) {
    console.error('[api]', url.pathname, error?.message || error);
    if (!res.headersSent) { res.writeHead(error.status || 500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: error.status ? error.message : 'Erro interno' })); }
  }
}

// ---------- arquivos estáticos ----------
function resolveStatic(urlPath) {
  let p = urlPath.endsWith('/') ? urlPath + 'index.html' : urlPath;
  let file = path.normalize(path.join(out, p));
  if (!file.startsWith(out)) return null;
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  return fs.existsSync(file) ? file : null;
}

function serveFile(res, file, status = 200) {
  res.writeHead(status, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://local'); decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  const urlPath = url.pathname;
  if (urlPath === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (urlPath.startsWith('/api/')) return runApi(req, res, url);
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }

  for (const r of redirects) {
    if (r.re.test(urlPath) && matchHas(r, req)) { res.writeHead(r.permanent ? 308 : 307, { Location: r.destination + url.search }); return res.end(); }
  }
  applyHeaders(res, urlPath);
  // como na Vercel: arquivo existente vence; senão aplica os rewrites
  let file = resolveStatic(decodeURIComponent(urlPath));
  if (!file || urlPath === '/') {
    for (const r of rewrites) if (r.re.test(urlPath) && matchHas(r, req)) { file = resolveStatic(r.destination); break; }
  }
  if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
  serveFile(res, file);
});

// "localhost" no container pode ser ::1: escuta em IPv4 e IPv6 quando possível, senão só IPv4
const listen = (h) => server.listen(port, h, () => console.log(`OpenPDV (produção) em ${h}:${port}`));
server.once('error', (error) => {
  if (host === '0.0.0.0' && ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) return listen('0.0.0.0');
  throw error;
});
listen(host === '0.0.0.0' ? '::' : host);
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop); process.on('SIGINT', stop);
