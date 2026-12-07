// Monta publish/out com o catálogo público (raiz) e o PDV (/pdv/). Uso: node publish/build.mjs
// Não inclui: testes, SQL, servidor local (serve.mjs).
// Valores públicos de config.js podem vir de variáveis de ambiente no build (assim não ficam no Git):
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, GOOGLE_MAPS_KEY, STORE_ADDRESS, PUBLIC_MENU_URL, DEFAULT_MENU_SLUG,
//   AUTH_EMAIL_DOMAIN e ALLOW_SIGNUP (padrão "false" no endereço publicado: só entra quem você convidar no Supabase).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'publish', 'out');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'pdv'), { recursive: true });
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true }); fs.writeFileSync(path.join(out, f), s); };

// biblioteca do Supabase por CDN, com SRI calculado sobre o arquivo local de mesma versão (2.45.4)
const sri = 'sha384-' + crypto.createHash('sha384').update(fs.readFileSync(path.join(root, 'vendor/supabase.js'))).digest('base64');
const CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
const CDN_TAG = `<script src="${CDN}" integrity="${sri}" crossorigin="anonymous"></script>`;

// ---------- config.js com valores do ambiente ----------
const q = (v) => JSON.stringify(String(v || '').trim());
const env = process.env;
function config({ signup }) {
  let s = read('config.js');
  const set = (key, value) => { if (value === undefined || value === '') return; const re = new RegExp(`(\n  ${key}: )[^\n,]*,`); if (!re.test(s)) throw new Error('config.js mudou: ' + key); s = s.replace(re, `$1${value},`); };
  set('url', env.SUPABASE_URL && q(env.SUPABASE_URL));
  set('key', env.SUPABASE_PUBLISHABLE_KEY && q(env.SUPABASE_PUBLISHABLE_KEY));
  set('googleMapsKey', env.GOOGLE_MAPS_KEY && q(env.GOOGLE_MAPS_KEY));
  set('storeAddress', env.STORE_ADDRESS && q(env.STORE_ADDRESS));
  set('publicMenuUrl', env.PUBLIC_MENU_URL && q(env.PUBLIC_MENU_URL));
  set('defaultMenuSlug', env.DEFAULT_MENU_SLUG && q(env.DEFAULT_MENU_SLUG));
  set('authEmailDomain', env.AUTH_EMAIL_DOMAIN && q(env.AUTH_EMAIL_DOMAIN));
  if (signup !== undefined) set('allowSignup', String(signup));
  return s;
}
const allowSignup = String(env.ALLOW_SIGNUP || 'false').toLowerCase() === 'true';

// ---------- catálogo público (raiz) ----------
let html = read('catalogo.html');
html = html.replace('<script src="/vendor/supabase.js"></script>', CDN_TAG);
if (html.includes('/vendor/')) throw new Error('sobrou referência local ao vendor no catálogo');
html = html.replace('<meta name="openpdv-pdv" content="/">', '<meta name="openpdv-pdv" content="/pdv/">');   // no site publicado o PDV fica em /pdv/
write('catalogo.html', html);
write('catalogo.css', read('catalogo.css'));
write('catalogo.js', read('catalogo.js'));
write('demo-store.js', read('demo-store.js'));          // modo demonstração (sem Supabase)
write('catalogo-demo.js', read('catalogo-demo.js'));
write('config.js', config({}));
fs.cpSync(path.join(root, 'assets'), path.join(out, 'assets'), { recursive: true });

// ---------- PDV (/pdv/) ----------
let pdv = read('index.html');
if (!pdv.includes('<script src="vendor/supabase.js"></script>')) throw new Error('index.html mudou: script do Supabase não encontrado');
pdv = pdv.replace('<script src="vendor/supabase.js"></script>', CDN_TAG);
write('pdv/index.html', pdv);
for (const f of ['demo-store.js', 'app.js', 'dispatch.js', 'features.js', 'whatsapp.js', 'cloud.js', 'cloud-map.js', 'print-layout.js', 'styles.css']) write('pdv/' + f, read(f));
write('pdv/config.js', config({ signup: allowSignup }));
console.log('PDV:', env.SUPABASE_URL ? 'Supabase definido' : 'sem SUPABASE_URL (modo local)', '| mapa:', env.GOOGLE_MAPS_KEY ? 'chave definida' : 'sem chave', '| cadastro:', allowSignup ? 'aberto' : 'fechado');
fs.cpSync(path.join(root, 'assets'), path.join(out, 'pdv', 'assets'), { recursive: true });
fs.mkdirSync(path.join(out, 'pdv', 'seed'), { recursive: true });
fs.copyFileSync(path.join(root, 'seed', 'demo-catalog.json'), path.join(out, 'pdv', 'seed', 'demo-catalog.json'));

// ---------- app do entregador (/pdv/entregador/) ----------
let driver = read('entregador.html');
if (!driver.includes('<script src="../vendor/supabase.js"></script>')) throw new Error('entregador.html mudou: script do Supabase não encontrado');
write('pdv/entregador/index.html', driver.replace('<script src="../vendor/supabase.js"></script>', CDN_TAG));
write('pdv/entregador/entregador.js', read('entregador.js'));
write('pdv/entregador/entregador.css', read('entregador.css'));
write('pdv/entregador/manifest.webmanifest', read('entregador.webmanifest'));
write('vercel.json', read('vercel.json'));

const count = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(d, e.name)) : 1), 0);
console.log('arquivos em publish/out:', count(out), '| SRI:', sri);
