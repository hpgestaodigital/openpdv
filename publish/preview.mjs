// Servidor de conferência: serve publish/out com as MESMAS regras e cabeçalhos do vercel.json (inclui a política de segurança CSP).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out'); const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'vercel.json'), 'utf8'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/' || /^\/c\/[^/]+\/?$/.test(p)) p = '/catalogo.html';
  const f = path.join(dir, p); const h = { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' };
  for (const r of cfg.headers) for (const x of r.headers) h[x.key] = x.value;
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('404'); } res.writeHead(200, h); res.end(d); });
}).listen(4000, '127.0.0.1', () => console.log('conferência em http://localhost:4000'));
