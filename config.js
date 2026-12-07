/* OpenPDV: configuração única da marca, da loja e da conexão com o Supabase.
 * Troque os valores abaixo pelos da sua loja. Tudo aqui é público (vai para o navegador):
 * NUNCA coloque aqui a chave service_role nem senhas. Segredos ficam só no .env do servidor.
 * Os dados de exemplo são fictícios. */
window.OPENPDV_CONFIG = {
  brand: {
    name: 'Loja Exemplo',          // nome mostrado no PDV, no catálogo, na comanda e no app do entregador
    appName: 'OpenPDV',                  // nome do sistema (tela de login do PDV)
    description: 'Peça online para entrega ou retirada.',
    logo: 'assets/brand/logo.svg',       // troque por um arquivo seu em assets/brand/
    cover: 'assets/brand/cover.svg',     // imagem de capa do catálogo online
    website: '',                         // ex.: 'www.sualoja.com.br' (rodapé da comanda; vazio = não imprime)
    // Cores opcionais. Vazio = usa a paleta padrão de styles.css/catalogo.css.
    colors: { primary: '', primaryHover: '', onPrimary: '' },
  },
  store: {                               // dados de exemplo usados na comanda e no mapa até a loja preencher os seus
    address: 'Rua Exemplo, 100',
    district: 'Centro',
    city: 'Cidade Exemplo',
    state: 'UF',
    cnpj: '',
    phonePlaceholder: '(11) 90000-0000',
    defaultDeliveryFee: 600,             // frete padrão de um bairro novo, em centavos
    courierDailyRate: 5000,              // diária padrão do entregador, em centavos
  },

  // Supabase (Project Settings > API). A chave "publishable"/"anon" é pública por desenho:
  // quem protege os dados são as regras de segurança por linha (RLS) das migrações.
  // Vazio = o PDV abre em modo local (sem login, dados só neste navegador).
  url: '',
  key: '',

  googleMapsKey: '',                     // opcional: Maps JavaScript API + Geocoding API, restrita ao seu domínio
  mapCity: 'Cidade Exemplo, UF',         // cidade usada para localizar os endereços no mapa
  mapTiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', // mapa do trajeto do entregador; '' = só a linha. Muitas lojas? use um provedor próprio
  mapAttribution: '© OpenStreetMap',     // crédito exigido pelo provedor do mapa
  storeLatLng: null,                     // posição da loja no mapa sem Google, ex.: { lat: -22.97, lng: -43.18 }
  storeAddress: '',                      // endereço da loja (ponto de partida das rotas)
  allowSignup: true,                     // false = esconde "Criar conta" (feche também o cadastro no Supabase)
  publicMenuUrl: '',                    // endereço público do catálogo, ex.: 'https://pedidos.sualoja.com.br' (vazio = este mesmo site)
  defaultMenuSlug: 'minha-loja',         // loja aberta em / do catálogo público (o slug cadastrado no PDV)
  authEmailDomain: 'example.com',        // domínio dos e-mails técnicos de clientes/entregadores (precisa ser igual a AUTH_EMAIL_DOMAIN no .env)
  seedUrl: 'seed/demo-catalog.json',     // catálogo de exemplo importado ao cadastrar a loja
};

/* Aplica a marca: cores opcionais, título da página ({marca}), textos [data-brand] e imagens [data-brand-src]. */
(function () {
  const c = (window.OPENPDV_CONFIG.brand || {}).colors || {};
  const root = document.documentElement.style;
  if (c.primary) root.setProperty('--primary', c.primary);
  if (c.primaryHover) root.setProperty('--primary-hover', c.primaryHover);
  if (c.onPrimary) root.setProperty('--on-primary', c.onPrimary);
  const brand = window.OPENPDV_CONFIG.brand || {};
  const apply = () => {
    document.title = document.title.replace('{marca}', brand.name || 'OpenPDV');
    document.querySelectorAll('[data-brand]').forEach((el) => { el.textContent = brand[el.dataset.brand] || el.textContent; });
    document.querySelectorAll('[data-brand-src]').forEach((el) => { const v = brand[el.dataset.brandSrc]; if (v) el.setAttribute(el.tagName === 'LINK' ? 'href' : 'src', (el.dataset.prefix || '') + v); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
})();
