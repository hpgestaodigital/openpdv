import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const host = '127.0.0.1';
const port = Number(process.env.PRINT_AGENT_PORT || 43120);
const key = String(process.env.PRINT_AGENT_KEY || '');
const allowed = new Set(String(process.env.PRINT_AGENT_ORIGINS || 'http://localhost:5173,http://localhost:3000').split(',').map((x) => x.trim()).filter(Boolean));
if (key.length < 24) throw new Error('Defina PRINT_AGENT_KEY com pelo menos 24 caracteres');

const equal = (a, b) => { const A = Buffer.from(String(a || '')); const B = Buffer.from(String(b || '')); return A.length === B.length && timingSafeEqual(A, B); };
const reply = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((resolve, reject) => { let raw = ''; req.on('data', (chunk) => { raw += chunk; if (raw.length > 200000) reject(new Error('Corpo muito grande')); }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('JSON inválido')); } }); req.on('error', reject); });

function styledReceipt(text, markup = '') {
  const parts = []; const state = { b: false, big: false, small: false, align: 0 };
  String(markup || text).split('\n').forEach((raw, index) => {
    if (/<barcode>/i.test(raw)) return;
    let line = raw.replace(/<line\s*\/>/gi, '-'.repeat(42));
    const opens = { b: /<b>/i.test(line), big: /<big>/i.test(line), small: /<small>/i.test(line), center: /<center>/i.test(line), right: /<right>/i.test(line) };
    if (opens.b) state.b = true; if (opens.big) state.big = true; if (opens.small) state.small = true; if (opens.center) state.align = 1; if (opens.right) state.align = 2;
    line = line.replace(/<\/?(?:b|big|small|center|right)>/gi, '');
    const value = line.trim(); const kind = /^(ENTREGA|RETIRADA|MESA|FICHA)$/.test(value); const fallback = !markup;
    const bold = state.b || (fallback && (index === 0 || kind || /^Pedido: #|^TOTAL\s|^Forma de pagamento$|^\d+\s{2}\S/.test(value)));
    const align = state.align || (fallback && (kind || index === 0) ? 1 : 0);
    parts.push(Buffer.from([0x1b, 0x61, align]));
    parts.push(Buffer.from([0x1b, 0x45, bold ? 0x01 : 0x00]));
    parts.push(Buffer.from([0x1b, 0x4d, state.small ? 0x01 : 0x00]));
    parts.push(Buffer.from([0x1d, 0x21, state.big ? 0x11 : 0x00]));
    parts.push(Buffer.from((align ? value : line) + '\n', 'utf8'));
    if (/<\/b>/i.test(raw)) state.b = false; if (/<\/big>/i.test(raw)) state.big = false; if (/<\/small>/i.test(raw)) state.small = false; if (/<\/(?:center|right)>/i.test(raw)) state.align = 0;
  });
  parts.push(Buffer.from([0x1b, 0x61, 0x00, 0x1b, 0x45, 0x00, 0x1b, 0x4d, 0x00, 0x1d, 0x21, 0x00]));
  return Buffer.concat(parts);
}

async function printTcp(text, markup, printerHost, printerPort, barcode, cut) {
  const parts = [Buffer.from([0x1b, 0x40]), styledReceipt(text, markup)];
  if (barcode) {
    const value = String(barcode).replace(/[^0-9A-Za-z .$/+%-]/g, '').slice(0, 48);
    const payload = Buffer.from(`{B${value}`, 'ascii');
    parts.push(Buffer.from([0x1d, 0x48, 0x02, 0x1d, 0x68, 0x50, 0x1d, 0x77, 0x02, 0x1d, 0x6b, 0x49, payload.length]), payload, Buffer.from('\n\n'));
  }
  if (cut === 'partial') parts.push(Buffer.from([0x1d, 0x56, 0x01]));
  if (cut === 'total') parts.push(Buffer.from([0x1d, 0x56, 0x00]));
  const data = Buffer.concat(parts);
  await new Promise((resolve, reject) => { const socket = net.createConnection({ host: printerHost, port: printerPort }, () => socket.end(data)); socket.setTimeout(10000); socket.on('timeout', () => socket.destroy(new Error('Tempo esgotado'))); socket.on('error', reject); socket.on('close', (hadError) => { if (!hadError) resolve(); }); });
}

async function printWindows(text, printer) {
  const dir = join(tmpdir(), 'openpdv-print-agent'); await mkdir(dir, { recursive: true }); const file = join(dir, `${randomUUID()}.txt`); await writeFile(file, text + '\r\n', 'utf8');
  await new Promise((resolve, reject) => { const args = printer ? [`/D:${printer}`, file] : [file]; const child = spawn('print.exe', args, { windowsHide: true, stdio: 'ignore' }); child.on('error', reject); child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`print.exe retornou ${code}`))); });
  await unlink(file).catch(() => {});
}

const server = http.createServer(async (req, res) => {
  const origin = String(req.headers.origin || ''); if (origin && allowed.has(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Print-Agent-Key'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); }
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  if (origin && !allowed.has(origin)) return reply(res, 403, { error: 'Origem não permitida' });
  if (!equal(req.headers['x-print-agent-key'], key)) return reply(res, 401, { error: 'Agente não autorizado' });
  if (req.method === 'GET' && req.url === '/health') return reply(res, 200, { ready: true, version: 3 });
  if (req.method !== 'POST' || req.url !== '/print') return reply(res, 404, { error: 'Rota não encontrada' });
  try {
    const body = await readBody(req); const text = String(body.text || '').slice(0, 50000); const markup = String(body.markup || '').slice(0, 60000); if (!text) return reply(res, 400, { error: 'Impressão vazia' });
    const printerHost = String(body.printerHost || process.env.PRINTER_HOST || ''); const printerPort = Number(body.printerPort || process.env.PRINTER_PORT || 9100); const printer = String(body.printer || process.env.WINDOWS_PRINTER || '');
    const barcode = String(body.barcode || '').slice(0, 48); const cut = ['total', 'partial', 'none'].includes(body.cut) ? body.cut : 'total';
    if (printerHost) await printTcp(text, markup, printerHost, printerPort, barcode, cut); else await printWindows(text, printer);
    return reply(res, 200, { printed: true, at: new Date().toISOString() });
  } catch (error) { return reply(res, 502, { error: String(error.message || error).slice(0, 200) }); }
});
server.listen(port, host, () => console.log(`OpenPDV Print Agent em http://${host}:${port}`));
