<div align="center">

<img src="docs/assets/banner.svg" alt="OpenPDV: o PDV de delivery 100% open source" width="100%">

### Pedidos, catálogo online, caixa, entregadores e integrações em um só sistema.<br>Seu, de verdade. Para sempre.

[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-14B8A6?style=for-the-badge)](LICENSE)
[![Node 22.9+](https://img.shields.io/badge/node-22.9%2B-0F766E?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Supabase](https://img.shields.io/badge/banco-Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com)
[![Sem build](https://img.shields.io/badge/JavaScript-puro%2C%20sem%20build-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](#1-rodar-em-1-minuto-modo-local-sem-banco)
[![PRs bem-vindos](https://img.shields.io/badge/PRs-bem--vindos-8B5CF6?style=for-the-badge)](#-contribua)

[**Rodar em 1 minuto**](#1-rodar-em-1-minuto-modo-local-sem-banco) · [**Ganhar dinheiro com ele**](#-ganhe-dinheiro-com-o-openpdv) · [**Integrações**](docs/INTEGRACOES.md) · [**Apoiar o projeto (Pix)**](#-apoie-o-projeto)

</div>

---

## ⚡ O que é

O **OpenPDV** é um sistema de ponto de venda e gestão de pedidos para **qualquer negócio que vende com entrega ou retirada**: farmácia, pet shop, floricultura, mercadinho, loja de roupas, distribuidora, papelaria, alimentação e muito mais.

É aberto para que **qualquer pessoa possa instalar, colocar a própria marca, usar e até vender como serviço**, sem pagar licença para ninguém.

> **A ideia é simples:** o software que movimenta o pequeno comércio não precisa ser um aluguel eterno. Com o código aberto, a loja é dona do sistema e dos dados, e quem implanta é dono do próprio negócio.

## 🆚 Por que OpenPDV

| | PDV de mensalidade típico | **OpenPDV** |
|---|---|---|
| Custo de licença | Mensalidade por loja, para sempre | **R$ 0**. Licença MIT |
| Sua marca | Marca do fornecedor | **100% white label**: nome, logo, cores e domínio seus |
| Seus dados | No servidor do fornecedor | **No seu banco Supabase**, exporte quando quiser |
| Taxa sobre vendas do catálogo | Comum em vários fornecedores | **Nenhuma**. Você escolhe o meio de pagamento |
| Personalização | Só o que o fornecedor deixar | **Código aberto**: mude o que quiser |
| Revender ou oferecer como serviço | Proibido | **Permitido** (veja abaixo) |

## 📸 Telas

<table>
  <tr>
    <td colspan="2"><img src="docs/assets/tela-pedidos.png" alt="Kanban de pedidos do dia com etapas, tempos e entregadores"><br><sub><b>Pedidos em kanban</b>: etapas configuráveis, alerta de atraso, entregador e pagamento em cada card.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/tela-novo.png" alt="Tela de novo pedido"><br><sub><b>Novo pedido</b>: delivery, balcão, ficha, catálogo online e marketplaces.</sub></td>
    <td width="50%"><img src="docs/assets/tela-relatorios.png" alt="Relatório de vendas por período"><br><sub><b>Vendas por período</b>: faturamento, ticket médio, canal, pagamento e itens.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/tela-catalogo.png" alt="Cadastro do catálogo"><br><sub><b>Catálogo</b>: variações, complementos e disponibilidade por canal.</sub></td>
    <td width="50%"><img src="docs/assets/tela-impressoes.png" alt="Editor de comandas"><br><sub><b>Comandas</b>: editor de modelos e impressão automática ESC/POS.</sub></td>
  </tr>
</table>

### 🛵 Entregadores: app no celular, GPS e cadastro

<table>
  <tr>
    <td width="25%" align="center"><img src="docs/assets/tela-entregador-login.png" alt="Login do app do entregador" width="240"><br><sub><b>Login pelo celular</b>, com a senha criada pela loja.</sub></td>
    <td width="25%" align="center"><img src="docs/assets/tela-entregador-entregas.png" alt="Entregas no app do entregador" width="240"><br><sub><b>Minhas entregas</b>: rota no Maps, ligar, WhatsApp, valor a cobrar e "marcar como entregue".</sub></td>
    <td width="50%"><img src="docs/assets/tela-entregador-gps.png" alt="Acompanhamento do trajeto do entregador"><br><sub><b>Rastreio por GPS</b>: com a localização ligada, a posição é enviada a cada minuto e a loja acompanha o trajeto no mapa (OpenStreetMap, sem chave).</sub></td>
  </tr>
  <tr>
    <td colspan="3"><img src="docs/assets/tela-entregadores-cadastro.png" alt="Cadastro e equipe de entregadores"><br><sub><b>Cadastro da equipe</b>: veículo, placa, diária ou turno, entregador padrão, último GPS (abre no mapa) e criação do acesso ao app.</sub></td>
  </tr>
  <tr>
    <td colspan="3"><img src="docs/assets/tela-despacho-mapa.png" alt="Mapa do despacho com os pedidos numerados"><br><sub><b>Mapa do despacho</b>: pedidos pendentes coloridos por etapa, a loja e as paradas de cada rota numeradas na ordem de entrega. Sem chave do Google, usa OpenStreetMap; clique no pino para selecionar o pedido.</sub></td>
  </tr>
</table>

<sub>O app do entregador é um PWA: instala na tela inicial do celular, sem loja de aplicativos. Telas com dados fictícios.</sub>

### 🌐 Site do cliente: o catálogo online

O cliente pede pelo celular, sem baixar nada, num link só da loja (`sualoja.com.br/c/<endereço-da-loja>`). O pedido cai na hora no quadro de pedidos do PDV, com o selo **Site**, e o cliente acompanha cada etapa pelo mesmo link.

<table>
  <tr>
    <td width="20%" align="center"><img src="docs/assets/tela-site-cardapio.png" alt="Página inicial do catálogo online" width="200"><br><sub><b>Cardápio</b>: capa e logo da loja, aberto/fechado, tempos de entrega e retirada e categorias.</sub></td>
    <td width="20%" align="center"><img src="docs/assets/tela-site-produto.png" alt="Escolha do produto com adicionais" width="200"><br><sub><b>Produto</b>: tamanhos, complementos com mínimo e máximo, quantidade e observação.</sub></td>
    <td width="20%" align="center"><img src="docs/assets/tela-site-sacola.png" alt="Sacola do cliente" width="200"><br><sub><b>Sacola</b>: ajusta quantidades e remove itens antes de finalizar.</sub></td>
    <td width="20%" align="center"><img src="docs/assets/tela-site-checkout.png" alt="Finalização do pedido" width="200"><br><sub><b>Finalizar</b>: entrega ou retirada, endereço, taxa por bairro, pagamento e troco.</sub></td>
    <td width="20%" align="center"><img src="docs/assets/tela-site-acompanhar.png" alt="Acompanhamento do pedido" width="200"><br><sub><b>Acompanhar</b>: a etapa muda sozinha conforme a loja move o card no PDV.</sub></td>
  </tr>
</table>

<sub>Com o Supabase ligado, o cliente entra com celular e senha, pode agendar e pagar online (Pix ou cartão pelo Asaas). Sem Supabase, o catálogo abre em <b>modo demonstração</b> (veja a <a href="#1-rodar-em-1-minuto-modo-local-sem-banco">seção 1</a>).</sub>

## 🧰 Tudo o que vem na caixa

- 🗂️ **Pedidos em kanban** com etapas configuráveis, alerta sonoro, tempo limite e arrastar e soltar.
- 🛒 **Novo pedido**: busca de cliente, delivery/balcão/mesa/ficha, taxa por bairro, agendamento, variações e complementos, vários pagamentos, troco e fiado.
- 🌐 **Catálogo online público** (`/c/<slug-da-loja>`) com login do cliente, acompanhamento do pedido, agendamento e pagamento online opcional.
- 💵 **Caixa**: abertura, sangria, reforço, fechamento (às cegas opcional) e relatório de vendas.
- 🛵 **Despacho e entregadores**: cadastro da equipe (veículo, placa, diária ou turno), mapa e rotas, **rastreio por GPS**, acerto do dia e **app do entregador** (PWA, instala no celular) com rota no Maps, ligação, WhatsApp e confirmação de entrega.
- 🖨️ **Impressão** de comandas de 42 colunas com editor de modelos e agente local ESC/POS.
- 🏬 **Multi-loja** e **LGPD** (exportar/anonimizar cliente, retenção de dados).
- 💬 **WhatsApp no PDV**: as conversas dos clientes chegam no sistema e o atendente responde por ali, com respostas rápidas e contador de não lidas.
- 🔌 **Integrações opcionais**, todas desligadas por padrão e com a conta de quem instala: iFood, 99Food, WhatsApp (WAHA), Asaas (Pix/cartão), Google Maps, Meta Pixel/API de Conversões e Google Tag Manager. Quer outro banco, a API oficial do WhatsApp ou importar o catálogo do sistema atual? Veja o [guia de integrações](docs/INTEGRACOES.md).
- 🪶 **Leve e simples de manter**: JavaScript puro, sem build e sem dependências npm no navegador.

## 💰 Ganhe dinheiro com o OpenPDV

A licença **MIT** permite usar, copiar, modificar, **vender** e oferecer o OpenPDV como serviço, inclusive com a sua marca. A única exigência é manter o aviso de copyright e a licença junto do código. Ou seja: **você pode montar um negócio em cima dele.**

**Modelos que funcionam:**

| Modelo | Como funciona |
|---|---|
| 🏪 **PDV como serviço (SaaS) com a sua marca** | Hospede uma instalação por cliente (ou várias lojas no mesmo banco, com o multi-loja) e cobre uma mensalidade. Seu nome, seu domínio, seu preço. |
| 🛠️ **Implantação** | Cobre para instalar, configurar a marca, cadastrar o catálogo, ligar as integrações e treinar a equipe da loja. |
| 🤝 **Suporte e manutenção** | Plano mensal de suporte, atualizações, backup e acompanhamento. |
| 🔌 **Integrações sob medida** | Conecte o banco, o gateway, a plataforma de WhatsApp, o emissor de nota ou o ERP que o cliente já usa (o [guia](docs/INTEGRACOES.md) mostra o caminho). |
| 🎨 **Personalização** | Telas, relatórios e fluxos específicos de um segmento (farmácia, pet, moda, distribuidora…). |
| 🖨️ **Pacote completo** | Venda junto impressora térmica, computador ou tablet e a implantação, com o software sem custo de licença. |

**Comece em 5 passos:**

1. Rode localmente e conheça o sistema ([seção 1](#1-rodar-em-1-minuto-modo-local-sem-banco)).
2. Coloque a sua marca no [`config.js`](#2-sua-marca-configjs).
3. Crie o banco no Supabase ([seção 3](#3-banco-de-dados-supabase)); o plano gratuito serve para começar.
4. Publique com Docker ou Vercel no seu domínio ([seção 4](#4-publicar)).
5. Ligue as integrações que o cliente precisa, cada uma com a conta dele ([seção 5](#5-integrações)).

> ⚠️ **Responsabilidade de quem oferece o serviço:** o software é fornecido "no estado em que se encontra", sem garantia (veja a [licença](LICENSE)). Quem vende ou hospeda para terceiros responde pelo suporte, pela disponibilidade, pelos backups e pela proteção dos dados dos clientes (LGPD). Pagamentos, marketplaces e WhatsApp seguem as regras e taxas de cada fornecedor.

## 💚 Apoie o projeto

O OpenPDV é gratuito e vai continuar sendo. Se ele economizou a sua mensalidade, virou parte do seu negócio ou você só quer ver o projeto crescer, **considere fazer uma doação**. Cada contribuição ajuda a manter o código, criar novas integrações e responder a comunidade.

<div align="center">

![Doe via Pix](https://img.shields.io/badge/%F0%9F%92%9A%20Doe%20via-Pix-14B8A6?style=for-the-badge)

**Chave Pix (aleatória):**

```
439ff3d4-7242-46b5-b0a7-571e56d5d400
```

<sub>Abra o app do seu banco, escolha <b>Pix → Pagar com chave</b>, cole a chave acima e doe o valor que quiser. Obrigado!</sub>

</div>

Outras formas de ajudar: deixe uma ⭐ no repositório, compartilhe com quem tem uma loja, relate problemas e mande melhorias.

## 🙌 Contribua

Pull requests são bem-vindos! Boas primeiras contribuições:

- **Importador de planilha** para o catálogo ([detalhes](docs/INTEGRACOES.md#5-importar-o-catálogo-do-pdv-ou-sistema-atual)).
- **Novos meios de pagamento**: Mercado Pago, PagBank, API Pix dos bancos.
- **API oficial do WhatsApp** como alternativa ao WAHA.
- Emissão de **NFC-e** por API de um emissor.

Antes de abrir o PR, rode `npm test`. Integrações novas seguem o padrão do projeto: desligadas sem credenciais, chaves só no servidor e webhooks sempre validados.

Licença: [MIT](LICENSE) © 2026 HP Gestão Digital. Componentes de terceiros: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

# 📘 Guia de instalação

## 1. Rodar em 1 minuto (modo local, sem banco)

Requer Node.js 22.9 ou mais novo.

```bash
git clone https://github.com/hpgestaodigital/openpdv.git
cd openpdv
npm run dev
```

Abra http://localhost:5173. Com `url` e `key` vazios em `config.js`, o PDV abre em **modo local**: sem login, com a loja fictícia de exemplo e os dados guardados só no navegador. Serve para conhecer o sistema.

Para ver o **site do cliente**, abra http://localhost:5173/c/minha-loja no mesmo navegador (ou em **Catálogo online → Abrir catálogo real**, no PDV). Ele mostra os produtos cadastrados no PDV local; faça um pedido e ele aparece no quadro de pedidos na hora. Mova o card no PDV e a tela "Acompanhar meu pedido" do cliente acompanha. Nesse **modo demonstração** não há conta de cliente nem pagamento online, e tudo fica só neste navegador. Para receber pedidos de verdade (de outros aparelhos), configure o Supabase ([seção 3](#3-banco-de-dados-supabase)). O app do entregador precisa do Supabase.

Testes: `npm test`.

## 2. Sua marca (config.js)

Tudo o que identifica a loja fica em **[`config.js`](config.js)**:

| Campo | Para quê |
|---|---|
| `brand.name`, `brand.appName` | nome da loja (PDV, catálogo, comanda, app do entregador) e do sistema |
| `brand.logo`, `brand.cover` | logo e capa do catálogo. Coloque seus arquivos em `assets/brand/` |
| `brand.colors` | cor primária opcional (o padrão está em `styles.css` e `catalogo.css`) |
| `brand.website` | rodapé da comanda (vazio = não imprime) |
| `store.*` | endereço, bairro, cidade, CNPJ e telefone de exemplo, frete padrão de bairro novo e diária padrão do entregador (centavos) |
| `url`, `key` | conexão com o Supabase (seção 3) |
| `mapCity`, `storeAddress`, `googleMapsKey` | mapa do despacho |
| `mapTiles`, `mapAttribution` | mapa do trajeto do entregador e do despacho (padrão: OpenStreetMap, sem chave; `''` desliga). Para muitas lojas, use um provedor de mapas próprio: a política do OpenStreetMap não permite uso pesado dos servidores dele |
| `storeLatLng` | posição da loja no mapa do despacho sem Google, ex.: `{ lat: -22.97, lng: -43.18 }` (com chave do Google, a loja vem de `storeAddress`) |
| `publicMenuUrl`, `defaultMenuSlug` | endereço público do catálogo |
| `authEmailDomain` | domínio dos e-mails técnicos de clientes e entregadores |
| `seedUrl` | catálogo importado ao cadastrar a loja (padrão: [`seed/demo-catalog.json`](seed/demo-catalog.json), fictício) |

Os dados reais da loja (endereço, CNPJ, bairros, fretes, formas de pagamento, horários) são editados depois dentro do próprio PDV, em **Configurações**, **Entrega** e **Catálogo**.

Valores do `config.js` são públicos (vão para o navegador). **Segredos ficam só no `.env` do servidor** (veja [`.env.example`](.env.example)).

## 3. Banco de dados (Supabase)

1. Crie uma conta e um projeto em https://supabase.com/dashboard (o plano gratuito serve para começar). Escolha a região mais perto da loja.
2. Aplique as migrações de [`supabase/migrations`](supabase/migrations), **em ordem**:
   - pela CLI: `npx supabase login`, `npx supabase link --project-ref <ref-do-projeto>` e `npx supabase db push`; ou
   - pelo painel: **SQL Editor**, colando e executando cada arquivo na ordem do nome.
3. Em **Project Settings → Data API → Exposed schemas**, adicione o schema **`openpdv`**.
4. Em **Authentication → URL Configuration**, defina o **Site URL** (ex.: `http://localhost:5173` para testar, depois o seu domínio) e inclua o endereço do catálogo em **Redirect URLs**.
5. Em **Project Settings → API**, copie a **Project URL** e a chave **publishable** (ou `anon`) para `url` e `key` do `config.js`. A chave **service_role** vai só no `.env` do servidor (`SUPABASE_SERVICE_ROLE_KEY`).
6. Rode `npm run dev`, clique em **Criar conta**, confirme o e-mail e cadastre a loja. Deixe marcado *Importar o catálogo de exemplo* para começar com produtos fictícios.

Os dados de cada loja ficam isolados por regras de segurança por linha (RLS): cada usuário só vê as lojas de que é dono.

Horário de funcionamento, agendamento e numeração diária usam o fuso `America/Sao_Paulo` (definido nas funções do banco em `supabase/migrations`).

## 4. Publicar

O build gera `publish/out` com o catálogo na raiz e o PDV em `/pdv/`.

**Docker / servidor Node (recomendado: suporta todas as integrações)**

```bash
cp .env.example .env    # preencha
npm start               # build + servidor em PORT (padrão 3000)
# ou
docker build -t openpdv . && docker run --env-file .env -p 3000:3000 openpdv
```

Coloque um proxy HTTPS na frente (Caddy, Nginx, Traefik ou o do seu provedor).

**Vercel**: importe o repositório; `vercel.json` já define o build. Cadastre as variáveis do `.env` em *Settings → Environment Variables* e faça um novo deploy depois de mudar variáveis. Na Vercel não rodam a 99Food e o acesso do app do entregador (`.vercelignore`); para eles use o servidor Node.

No endereço publicado o cadastro de novas contas fica fechado (`ALLOW_SIGNUP=false`): convide usuários pelo painel do Supabase (**Authentication → Users → Invite**) ou use `ALLOW_SIGNUP=true`.

---

## 5. Integrações

Quer conectar outro banco ou gateway (Mercado Pago, Itaú, PagBank…), a API oficial do WhatsApp, outro marketplace ou importar o catálogo do seu sistema atual? Veja [docs/INTEGRACOES.md](docs/INTEGRACOES.md): o que já está pronto, o que é possível e como fazer.

Cada integração usa **a sua própria conta** e fica desligada até você preencher as variáveis dela no `.env` e ativá-la em **Integrações** no PDV. As rotas administrativas só atendem o dono da loja cujo slug está em `INTEGRATION_STORE_SLUG`.

### Google Maps (despacho e rotas)

1. Em https://console.cloud.google.com, crie um projeto e ative **Maps JavaScript API** e **Geocoding API** (exige conta de faturamento; há cota gratuita mensal).
2. Em **APIs e serviços → Credenciais**, crie uma chave de API e **restrinja** a *Referenciadores HTTP* do seu domínio.
3. Preencha `GOOGLE_MAPS_KEY` e `STORE_ADDRESS` no `.env` (ou `googleMapsKey`/`storeAddress` no `config.js`), e `mapCity` no `config.js`.

### Asaas (Pix e cartão online)

1. Crie uma conta de testes em https://sandbox.asaas.com e, quando for para produção, em https://www.asaas.com (a conta precisa ser aprovada).
2. Em **Integrações → Chave de API**, gere a chave e coloque em `ASAAS_API_KEY`; `ASAAS_ENV=sandbox` ou `production`.
3. Gere um segredo longo para `ASAAS_WEBHOOK_SECRET` (ex.: `openssl rand -hex 24`) e defina `PUBLIC_URL` (ou `ASAAS_WEBHOOK_URL`) e `SUPABASE_SERVICE_ROLE_KEY`.
4. Cadastre o webhook no Asaas em **Integrações → Webhooks**: URL `https://<seu-domínio>/api/payments/asaas/webhook`, *Token de autenticação* igual ao `ASAAS_WEBHOOK_SECRET` e os eventos de cobrança (`PAYMENT_*`). Alternativa automática: logado no PDV como dono da loja, faça `POST /api/integrations/status` (com o token de sessão); o servidor confere a aprovação da conta e cria ou corrige o webhook. Em **Integrações → Asaas** o PDV mostra se a API e o webhook estão prontos.
5. Teste no sandbox: faça um pedido agendado ou com pagamento online no catálogo e pague pelo painel do sandbox.

Pedidos agendados no catálogo pedem um sinal online de 50%; o restante fica como saldo a cobrar na entrega.

### iFood

1. Cadastre-se no Portal do Desenvolvedor do iFood (https://developer.ifood.com.br) e crie um **aplicativo centralizado** para a sua loja.
2. Copie `clientId` e `clientSecret` para `IFOOD_CLIENT_ID` e `IFOOD_CLIENT_SECRET`. Pegue o ID da loja (merchant) no Portal do Parceiro e coloque em `IFOOD_MERCHANT_ID`. Use `IFOOD_ENV=sandbox` até a homologação.
3. Autorize o aplicativo na sua loja conforme o fluxo do portal.
4. No PDV, em **Integrações → iFood**, ative, use **Verificar vínculo** e faça o ciclo de pedidos de teste (receber, confirmar, preparar, despachar). O PDV busca pedidos por *polling* a cada poucos segundos enquanto estiver aberto.
5. Para produção, conclua a homologação do iFood e troque para `IFOOD_ENV=production`.

### 99Food

1. Solicite acesso à plataforma aberta da 99Food (https://developer-food.99app.com) e crie o seu app.
2. Preencha `FOOD99_APP_ID`, `FOOD99_APP_SECRET` e `FOOD99_APP_SHOP_ID` (o identificador da sua loja que você cadastra na 99Food).
3. Cadastre o webhook `https://<seu-domínio>/api/integrations/food99/webhook`. A assinatura de cada chamada é conferida com o `app_secret`.
4. Requer o servidor Node (não roda na Vercel) e `SUPABASE_SERVICE_ROLE_KEY`, que guarda os eventos recebidos.
5. No PDV, em **Integrações → 99Food**, ative e defina a forma de pagamento padrão para pedidos pagos na entrega.

### WhatsApp (WAHA)

O WhatsApp da loja funciona por um servidor [WAHA](https://waha.devlike.pro) seu (API HTTP para o WhatsApp, autohospedada) e faz duas coisas:

- **Conversas (menu WhatsApp):** as mensagens dos clientes chegam no PDV e o operador **responde por ali mesmo**, com respostas rápidas (saudação, status do último pedido do cliente, link do catálogo, Pix, despedida). Contador de não lidas no menu, arquivar e reabrir, e o que a loja responder pelo celular também aparece na conversa.
- **Avisos de andamento:** mensagens automáticas por etapa do pedido (em preparo, saiu para entrega…).

<img src="docs/assets/tela-whatsapp.png" alt="Conversas do WhatsApp no PDV com resposta pelo próprio sistema">

1. Suba o WAHA (ex.: `docker run -d -p 3001:3000 -e WAHA_API_KEY=<chave> devlikeapro/waha`) em um endereço HTTPS ou na mesma rede privada do servidor do PDV.
2. Preencha `WAHA_URL`, `WAHA_API_KEY`, `WAHA_SESSION` (se não for `default`), `INTEGRATION_STORE_SLUG` (o endereço da loja que recebe as conversas) e `WAHA_WEBHOOK_SECRET` (uma senha longa que você inventa).
3. Aplique a migração `supabase/migrations/20261207150000_whatsapp_caixa_de_entrada.sql` (ou rode `supabase db push`).
4. No PDV, em **Integrações → WhatsApp**, clique em conectar e leia o QR Code em *WhatsApp → Aparelhos conectados*.
5. No WAHA, cadastre o webhook da sessão: URL `https://SEU-SITE/api/waha/webhook`, evento **`message.any`** e, em *HMAC*, a mesma senha de `WAHA_WEBHOOK_SECRET` (SHA-512). Publicou na Vercel? Use o cabeçalho personalizado `X-Webhook-Secret` com essa senha (a Vercel não repassa o corpo original que o HMAC assina); com Docker os dois jeitos funcionam.
6. Edite os textos das mensagens por etapa e das respostas rápidas em **Integrações → Atendimento e acompanhamento**.

O navegador nunca recebe a chave do WAHA: o PDV responde por `/api/waha/reply` e avisa por `/api/waha/send`, que exigem login. Só conversas individuais entram (grupos, canais e status são ignorados). Áudios, fotos e arquivos aparecem como aviso na conversa; abra no celular para ver. Sem Supabase, o menu WhatsApp abre em modo local, com um botão para simular mensagens de clientes.

### Meta (Pixel e API de Conversões) e Google Tag Manager

1. No Gerenciador de Eventos da Meta (https://business.facebook.com/events_manager), crie um Pixel e gere um token da **API de Conversões**.
2. Preencha `META_PIXEL_ID`, `META_ACCESS_TOKEN` e `META_GRAPH_VERSION` (ex.: `v21.0`).
3. No PDV, em **Configurações → Medição do catálogo**, informe o Pixel ID e, se usar, o ID do Google Tag Manager (`GTM-…`).
4. Os eventos só são enviados quando o visitante aceita no aviso de privacidade do catálogo.

### App do entregador

Cada motoboy entra em `/pdv/entregador/` com celular e senha criados pela loja em **Despacho e motoboys → Acesso ao app**. Requer o servidor Node e `SUPABASE_SERVICE_ROLE_KEY`. A conta usa um e-mail técnico `<celular>@entregador.<AUTH_EMAIL_DOMAIN>`, que nunca recebe mensagens; use um domínio seu ou mantenha `example.com`.

### Impressoras

O editor em **Impressões** gera os modelos por setor e pode imprimir pelo diálogo do navegador. Para impressão automática ESC/POS, rode o agente local no computador ligado às impressoras: veja [`print-agent/README.md`](print-agent/README.md).

---

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `index.html`, `app.js`, `features.js`, `dispatch.js`, `styles.css` | PDV |
| `cloud.js`, `cloud-map.js` | login, sincronização e mapeamento com o Supabase |
| `catalogo.html`, `catalogo.js`, `catalogo.css` | catálogo online público |
| `whatsapp.js` | conversas do WhatsApp com resposta pelo PDV |
| `catalogo-demo.js`, `demo-store.js` | modo demonstração do catálogo (sem Supabase) e loja de exemplo do modo local |
| `entregador.*` | app do entregador (PWA) |
| `print-layout.js`, `print-agent/` | comandas e agente de impressão |
| `api/`, `lib/` | funções de servidor (formato Vercel, também servidas por `prod-server.mjs`) |
| `supabase/migrations/` | schema `openpdv`, RLS e funções do banco |
| `seed/demo-catalog.json` | catálogo fictício de exemplo |
| `publish/` | build para publicação |

## Segurança

- Nunca coloque a chave `service_role`, tokens ou senhas em `config.js` nem no Git.
- O catálogo público não acessa tabelas: tudo passa por funções do banco que recalculam preço, taxa e total.
- Relate vulnerabilidades abrindo uma issue sem detalhes sensíveis e pedindo um canal privado.
