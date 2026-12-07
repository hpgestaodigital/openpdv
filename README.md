# OpenPDV

PDV web para qualquer tipo de loja com delivery ou retirada (comércio, farmácia, pet shop, floricultura, alimentação e outros), em JavaScript puro (sem build, sem dependências npm), com banco no [Supabase](https://supabase.com).

- **Pedidos em kanban** com etapas configuráveis, alerta sonoro, tempo limite e arrastar e soltar.
- **Novo pedido**: busca de cliente, delivery/balcão/mesa/ficha, taxa por bairro, agendamento, variações e complementos, vários pagamentos, troco e fiado.
- **Catálogo online público** (`/c/<slug-da-loja>`) com login do cliente, agendamento e pagamento online opcional.
- **Caixa**: abertura, sangria, reforço, fechamento (às cegas opcional) e relatório de vendas.
- **Despacho e motoboys**: mapa, rotas, acerto do dia (diária ou por turno) e **app do entregador** (PWA).
- **Impressão** de comandas de 42 colunas com editor de modelos e agente local ESC/POS.
- **Multi-loja**, LGPD (exportar/anonimizar cliente, retenção de dados).
- **Integrações opcionais**, todas desligadas por padrão: iFood, 99Food, WhatsApp (WAHA), Asaas (Pix/cartão), Google Maps, Meta Pixel/API de Conversões e Google Tag Manager.

Licença: [MIT](LICENSE). Componentes de terceiros: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## 1. Rodar em 1 minuto (modo local, sem banco)

Requer Node.js 22.9 ou mais novo.

```bash
git clone https://github.com/<sua-conta>/openpdv.git
cd openpdv
npm run dev
```

Abra http://localhost:5173. Com `url` e `key` vazios em `config.js`, o PDV abre em **modo local**: sem login, com a loja fictícia de exemplo e os dados guardados só no navegador. Serve para conhecer o sistema. O catálogo público e o app do entregador precisam do Supabase.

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

As mensagens de andamento do pedido saem por um servidor [WAHA](https://waha.devlike.pro) seu (API HTTP para o WhatsApp, autohospedada).

1. Suba o WAHA (ex.: `docker run -d -p 3001:3000 -e WAHA_API_KEY=<chave> devlikeapro/waha`) em um endereço HTTPS ou na mesma rede privada do servidor do PDV.
2. Preencha `WAHA_URL`, `WAHA_API_KEY` e, se quiser, `WAHA_SESSION`.
3. No PDV, em **Integrações → WhatsApp**, clique em conectar e leia o QR Code em *WhatsApp → Aparelhos conectados*.
4. Edite os textos das mensagens por etapa em **Integrações → Atendimento e acompanhamento**.

O navegador nunca recebe a chave do WAHA: o PDV chama `/api/waha/send`, que exige login.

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
