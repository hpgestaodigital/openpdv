# Integrações: o que já vem pronto e o que dá para conectar

Este guia separa três coisas:

- **Pronto**: já existe no código, basta criar a conta e preencher o `.env` (passo a passo no [README](../README.md#5-integrações)).
- **Possível**: o fornecedor tem API pública ou para clientes; dá para integrar seguindo o mesmo padrão das integrações prontas, mas o código ainda não está no projeto.
- **Manual**: não tem API aberta; dá para usar com o OpenPDV, só que sem automação.

Toda integração segue as mesmas regras do projeto: **desligada por padrão**, usa **as credenciais de quem instala**, e chaves e segredos ficam **só no servidor** (`.env`), nunca no navegador.

> As condições comerciais, taxas e exigências (contrato, homologação, certificado) mudam com frequência e dependem de cada fornecedor. Confira sempre a documentação oficial antes de começar.

---

## 1. Pagamentos online (Pix, cartão, boleto)

### Pronto: Asaas

Pix dinâmico e cartão no catálogo online, com confirmação automática por webhook. Veja o README.

### Possível: outros gateways e bancos

| Fornecedor | O que costuma oferecer | Observações |
|---|---|---|
| **Mercado Pago** | Pix, cartão (Checkout Transparente/Checkout Pro), link de pagamento, webhooks | Conta comum já gera credenciais de teste e produção no painel de desenvolvedor. Também tem as maquininhas Point (ver seção 2). |
| **PagBank (PagSeguro)** | Pix, cartão, boleto, link de pagamento, webhooks | Ambiente sandbox disponível. |
| **Pagar.me / Stone** | Pix, cartão, boleto, split, webhooks | Voltado a empresas; exige cadastro aprovado. |
| **Cielo, Rede, Getnet** | Cartão e Pix no e-commerce | Normalmente exigem contrato de credenciamento com a adquirente. |
| **Efí (antiga Gerencianet)** | Pix com API própria, boleto, cartão | Pix por API exige certificado digital gerado no painel. |
| **Banco Inter (PJ)** | API Pix, boleto | Exige conta PJ e certificado (mTLS). |
| **Itaú, Bradesco, Santander, Banco do Brasil, Caixa, Sicoob, Sicredi** | **API Pix** no padrão do Banco Central (cobrança imediata `cob`, cobrança com vencimento `cobv`, webhook de Pix recebido) | Acesso pelo portal de desenvolvedores de cada banco, com conta PJ, contrato de API e certificado digital. Como todos seguem o mesmo padrão do Banco Central, um conector "Pix BACEN" genérico serve para vários bancos, mudando só endereço, autenticação e certificado. |

**Como integrar no código** (mesmo caminho do Asaas):

1. Crie `lib/<fornecedor>.js` com as chamadas à API (criar cobrança, consultar status), lendo as chaves de `process.env`.
2. Crie as rotas em `api/payments/<fornecedor>/`:
   - `pix.js` / `card.js`: criam a cobrança para um pedido do catálogo e devolvem QR Code / link.
   - `webhook.js`: recebe a confirmação do fornecedor, **valida a assinatura ou token**, e marca o pagamento do pedido como pago (use o Asaas como modelo: ele já trata reentrega e evento duplicado).
   - `status.js`: o catálogo consulta enquanto o cliente paga.
3. Em `api/integrations/public.js`, informe se o fornecedor está configurado (sim/não, nunca a chave), para o catálogo mostrar as opções online.
4. Em `catalogo.js`, as formas `asaas_pix` / `asaas_credit` mostram como o catálogo oferece o pagamento online; adicione as do novo fornecedor.
5. Cubra com testes em `tests/` (há exemplos em `tests/asaas-api.test.cjs`).

**Pix sem integração (manual):** cadastre "Pix" como forma de pagamento e mostre a sua chave na mensagem de confirmação. Funciona sem API, mas a loja confere o pagamento no extrato do banco.

---

## 2. Maquininhas de cartão no balcão (TEF / POS)

Hoje o PDV registra a forma de pagamento escolhida, e a cobrança é feita na maquininha separada (**manual**).

**Possível:** alguns fornecedores permitem mandar o valor do PDV direto para a maquininha e receber a confirmação, por exemplo **Mercado Pago Point**, **Stone**, **PagBank** e soluções de TEF (como SiTef ou PayGo). Em geral exigem cadastro como parceiro/integrador e, no caso de TEF, um programa instalado no computador do caixa. O caminho mais simples é seguir o modelo do agente de impressão (`print-agent/`): um serviço local no computador do caixa conversa com a maquininha, e o PDV chama esse serviço.

---

## 3. WhatsApp

Há três jeitos de ligar o WhatsApp da loja:

### Pronto: WAHA (WhatsApp Web autohospedado)

- Você sobe um servidor [WAHA](https://waha.devlike.pro) e conecta o número lendo um QR Code, como no WhatsApp Web.
- Prós: rápido de configurar, usa o número que a loja já tem, sem custo por mensagem.
- Contras: **não é a API oficial**. O WhatsApp pode restringir números que mandam mensagens em massa ou recebem muitas denúncias. Use só para avisar clientes sobre os próprios pedidos.
- Passo a passo no README; os textos por etapa ficam em **Integrações → Atendimento e acompanhamento**.

### Possível: API oficial do WhatsApp (WhatsApp Business Platform / Cloud API da Meta)

- Conta no Meta for Developers + conta do WhatsApp Business (WABA) + um número dedicado (que deixa de funcionar no aplicativo comum).
- Mensagens que a loja inicia precisam de **modelos aprovados** pela Meta, e há **cobrança por conversa/mensagem** conforme a tabela da Meta. Respostas dentro da janela de 24 h após o cliente escrever têm regras próprias.
- Prós: oficial, estável, sem risco de bloqueio por uso de API não oficial, permite selo de empresa verificada.
- **Como integrar:** o envio fica isolado em `lib/waha/send.js` e na rota `api/waha/[action].js`. Basta criar um envio equivalente que chame a Cloud API (`POST /<phone-number-id>/messages` com o token da Meta) e escolher o provedor por variável de ambiente. Os modelos de mensagem do PDV viram os *templates* cadastrados na Meta.

### Possível: provedores (BSPs) e plataformas de atendimento

Empresas parceiras da Meta (por exemplo Twilio, 360dialog, Gupshup, Zenvia, Blip, Take) ou plataformas de atendimento/CRM que a loja já usa costumam oferecer **API própria + webhooks**. Integração:

- **Enviar** do PDV para a plataforma: mesmo ponto de troca do item anterior (`lib/waha/send.js`), chamando a API do provedor.
- **Receber** da plataforma (ex.: o cliente responde ou faz o pedido pelo chatbot deles): crie uma rota `api/integrations/<provedor>/webhook.js` que valida a assinatura e grava o pedido, como a 99Food já faz em `api/integrations/food99/[action].js`.

Se a loja já tem um chatbot de pedidos, outra opção sem código é o chatbot mandar o cliente para o link do catálogo online (`/c/<slug>`), e o pedido cai direto no PDV.

---

## 4. Marketplaces de delivery

| Plataforma | Situação |
|---|---|
| **iFood** | Pronto (receber pedidos, confirmar, despachar). Exige homologação no portal do desenvolvedor. |
| **99Food** | Pronto (webhook). Exige acesso à plataforma aberta da 99Food. |
| **Outros marketplaces** (Rappi, Aiqfome, Keeta, plataformas locais ou de nicho) | **Possível** quando a plataforma oferece API para parceiros/integradores; normalmente pedem cadastro como integrador e homologação. O caminho é o mesmo das duas prontas: `lib/<plataforma>.js` + rota de webhook ou *polling* + uma função `import<Plataforma>Order` em `features.js` que transforma o pedido no formato do PDV (veja `importIfoodOrder` e `importFood99Order`). |

---

## 5. Importar o catálogo do PDV ou sistema atual

**Situação hoje:** ao criar a loja, o PDV importa o catálogo do arquivo apontado em `seedUrl` no `config.js` (por padrão `seed/demo-catalog.json`, que é fictício). Ainda **não há** tela de importação de planilha. Os caminhos:

### a) Trocar o arquivo de catálogo antes de criar a loja (sem programar)

1. Exporte os produtos do sistema atual. Quase todo PDV ou cardápio digital exporta **planilha (CSV/Excel)** ou tem relatório de produtos que pode ser copiado para uma planilha.
2. Monte um arquivo no formato de `seed/demo-catalog.json`:
   - `categories`: `key`, `name`, `sort`, `enabled`
   - `option_groups` (complementos): `key`, `name`, `min`, `max`, `items` (`name`, `extra_price`, `enabled`, `sort`)
   - `products`: `key`, `name`, `description`, `category_key`, `enabled`, `variations` (`name`, `price`, `sort`), `group_keys`, `sort` e, se quiser, `image` (URL da foto)
   - `payment_types` e `districts` (bairros com `fee` = taxa de entrega e `courier_value` = repasse ao entregador)
   - **Preços em centavos** (R$ 24,90 → `2490`).
3. Salve como `seed/meu-catalogo.json`, aponte `seedUrl` para ele e crie a loja com a opção de importar catálogo marcada.

Dica: um assistente de IA ou uma fórmula de planilha converte uma planilha de produtos para esse JSON em minutos; confira os preços depois da importação.

### b) Copiar de outro sistema por API (programando)

Alguns sistemas e marketplaces expõem o catálogo por API (o próprio iFood, por exemplo, tem API de catálogo para lojas integradas). Um script em Node lê o catálogo de lá e gera o mesmo JSON do item (a), usando `seedToCore` em `cloud-map.js`, que já converte esse formato para o PDV.

### c) Importador na tela (contribuição bem-vinda)

Um botão **Catálogo → Importar planilha** que leia um CSV com colunas `categoria; produto; descrição; variação; preço; complementos` e gere o mesmo formato acima ajudaria a maioria das lojas. Se você implementar, mande um pull request.

### Outros dados

- **Clientes:** o PDV exporta clientes em CSV (**Clientes → Exportar CSV**). Para trazer clientes de outro sistema, o caminho é o mesmo do catálogo: converter a planilha para o formato do PDV antes de importar. Lembre-se da LGPD: só importe dados que a loja tem base legal para usar.
- **Backup completo:** **Configurações → Exportar dados (JSON)** baixa tudo o que está no aparelho.

---

## 6. Outras integrações comuns

| Tipo | Exemplos | Situação |
|---|---|---|
| Nota fiscal (NFC-e / NF-e) | Focus NFe, PlugNotas, eNotas, NFE.io, emissor do próprio contador | **Possível** por API desses emissores (exigem certificado digital A1 da empresa e cadastro na SEFAZ). O PDV não emite nota hoje. |
| Mapas e rotas | Google Maps | **Pronto** (despacho e rotas). |
| Medição e anúncios | Meta Pixel / API de Conversões, Google Tag Manager, GA4 | **Pronto**, só com aceite do visitante. |
| Impressão automática | Impressoras térmicas ESC/POS | **Pronto** com o agente local (`print-agent/`). |
| Entregas terceirizadas | Plataformas de entregadores sob demanda (ex.: Lalamove, Loggi, Uber Direct, onde disponíveis) | **Possível** quando a plataforma tiver API para empresas: o despacho em `dispatch.js` chamaria a API para pedir o entregador. |
| ERP / contabilidade | Bling, Tiny, Omie, Conta Azul | **Possível** por API desses sistemas (enviar vendas, estoque). |

Quer contribuir com um conector? Siga o padrão: tudo desligado sem credenciais, chaves só no servidor, webhook sempre validado, e testes em `tests/`.
