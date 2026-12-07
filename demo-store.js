/* OpenPDV: loja de exemplo do modo local (sem Supabase).
 * Compartilhada pelo PDV (app.js) e pelo catálogo online em modo demonstração (catalogo-demo.js),
 * que leem e gravam o mesmo localStorage ('openpdv.v1') quando abertos no mesmo endereço.
 * Dados fictícios. Valores em centavos.
 */
(function () {
  'use strict';
  const WEEK_DAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const defaultOpeningHours = () => Object.fromEntries(WEEK_DAYS.map((_, day) => [day, { enabled: true, start: '00:00', end: '23:59' }]));
  const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD local

  function seed() {
    const v = (id, name, price) => ({ id, name, price });
    return {
      store: { name: (window.OPENPDV_CONFIG?.brand?.name) || 'Minha Loja', open: true, delivery_minutes: 50, pickup_minutes: 20,
        opening_hours: defaultOpeningHours(),
        scheduling: { enabled: false, start: '09:00', end: '21:00', interval_minutes: 30, lead_minutes: 60, advance_days: 7, minimum: 0 } },
      settings: {
        DAILY_RESET_DELIVERY_NUMBER: 1, SHOW_VALUES_CASHIER_CLOSE: 1, REQUIRE_REASON_TO_CANCEL: 1,
        SOUND_ALERT: 1,
      },
      statuses: [
        { id: 1, name: 'Agendamento', order: 1, type: 'scheduled', limit_minutes: 30, sound: false },
        { id: 2, name: 'Em preparo', order: 2, type: 'production', limit_minutes: 30, sound: true },
        { id: 3, name: 'Aguardando entrega', order: 3, type: 'waiting', limit_minutes: 15, sound: true },
        { id: 4, name: 'Saiu para entrega', order: 4, type: 'indelivery', limit_minutes: 40, sound: true },
        { id: 5, name: 'Entregue', order: 5, type: 'done', limit_minutes: 0, sound: false },
        { id: 6, name: 'Cancelados', order: 6, type: 'cancel', limit_minutes: 0, sound: false },
      ],
      cancelReasons: ['Cliente desistiu', 'Endereço não atendido', 'Item em falta', 'Pedido duplicado'],
      categories: [
        { id: 1, name: 'Destaques', order: 1, enabled: true },
        { id: 2, name: 'Categoria A', order: 2, enabled: true },
        { id: 3, name: 'Kits', order: 3, enabled: true },
      ],
      choices: [
        { id: 1, name: 'Adicionais', min: 0, max: 3, options: [{ id: 1, name: 'Adicional 1', price: 300 }, { id: 2, name: 'Adicional 2', price: 500 }, { id: 3, name: 'Adicional 3', price: 800 }] },
        { id: 2, name: 'Escolha uma opção', min: 0, max: 1, options: [{ id: 1, name: 'Opção A', price: 0 }, { id: 2, name: 'Opção B', price: 0 }, { id: 3, name: 'Opção C', price: 0 }] },
      ],
      items: [
        { id: 1, name: 'Produto exemplo 1', description: 'Descrição curta do produto. Troque pelos seus itens em Catálogo.', category_id: 1, enabled: true, variations: [v(1, 'Único', 2490)], choice_ids: [1, 2], available_delivery: true, available_counter: true, available_table: true },
        { id: 2, name: 'Produto exemplo 2', description: 'Disponível em dois tamanhos.', category_id: 1, enabled: true, variations: [v(1, 'Pequeno', 1990), v(2, 'Grande', 3990)], choice_ids: [2], available_delivery: true, available_counter: true, available_table: true },
        { id: 3, name: 'Produto exemplo 3', description: 'Aceita adicionais.', category_id: 2, enabled: true, variations: [v(1, 'Único', 1590)], choice_ids: [1], available_delivery: true, available_counter: true, available_table: true },
        { id: 4, name: 'Produto exemplo 4', description: 'Vendido por unidade ou em pacote.', category_id: 2, enabled: true, variations: [v(1, 'Unidade', 650), v(2, 'Pacote com 6', 3490)], choice_ids: [], available_delivery: true, available_counter: true, available_table: true },
        { id: 5, name: 'Kit com 3 itens', description: 'Combinação com preço especial.', category_id: 3, enabled: true, variations: [v(1, 'Único', 5990)], choice_ids: [2], available_delivery: true, available_counter: true, available_table: false },
        { id: 6, name: 'Produto indisponível', category_id: 2, enabled: false, variations: [v(1, 'Único', 990)], choice_ids: [], available_delivery: false, available_counter: true, available_table: true },
      ],
      districts: [
        { id: 1, name: 'Centro', fee: 500, courier_value: 400, enabled: true },
        { id: 2, name: 'Bairro Norte', fee: 800, courier_value: 600, enabled: true },
        { id: 3, name: 'Bairro Sul', fee: 1000, courier_value: 700, enabled: true },
      ],
      couriers: [{ id: 1, name: '[demo] Entregador 1', phone: '', enabled: true, delivery_value: (window.OPENPDV_CONFIG?.store?.courierDailyRate) || 0 }, { id: 2, name: '[demo] Entregador 2', phone: '', enabled: true, delivery_value: (window.OPENPDV_CONFIG?.store?.courierDailyRate) || 0 }],
      paymentTypes: [
        { id: 1, name: 'Dinheiro', allows_change: true, enabled: true },
        { id: 2, name: 'Pix', allows_change: false, enabled: true },
        { id: 3, name: 'Cartão de crédito', allows_change: false, enabled: true },
        { id: 4, name: 'Cartão de débito', allows_change: false, enabled: true },
        { id: 5, name: 'Fiado', allows_change: false, enabled: true, on_the_arm: true },
      ],
      customers: [
        { id: 1, name: '[demo] Cliente Exemplo', phones: ['11900000000'], address: 'Rua Exemplo', number: '100', complement: '', district_id: 1, cpf: '', notes: '', credit_limit: 10000, balance: 0 },
      ],
      sales: [],
      cashiers: [],
      counters: { day: today(), delivery_number: 0 },
    };
  }

  window.OpenPDVDemo = { KEY: 'openpdv.v1', seed };
})();
