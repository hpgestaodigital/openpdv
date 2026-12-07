const test = require('node:test');
const assert = require('node:assert/strict');
const print = require('../print-layout.js');

const core = {
  store: { name: 'Loja Exemplo', cnpj: '00.000.000/0001-91', address: 'Rua Exemplo, 100', city: 'Cidade Exemplo', district: 'Centro' },
  customers: [{ id: 7, name: 'Cliente Teste', phones: ['(11) 90000-0001'], order_count: 8 }],
  couriers: [{ id: 2, name: 'João' }],
  paymentTypes: [{ id: 3, name: 'Pix Online' }],
};
const sale = {
  id: 123456789, number: 5, created_at: '2026-11-13T21:27:00-03:00', customer_id: 7, courier_id: 2,
  address: 'Rua muito comprida para validar a quebra automática, 123', district: 'Centro', origin: 'food99', external_order_id: '500001',
  items: [{ item_id: 10, quantity: 1, name: 'Kit com 3 itens', variation: 'Único', unit_price: 97.9, options: [{ quantity: 2, name: 'Item 1' }], notes: 'Embalar para presente' }],
  delivery_fee: 8, service_fee: 2, totals: { items: 97.9, total: 107.9 }, payment_status: 'paid', payments: [{ payment_type_id: 3, amount: 107.9 }], notes: 'Entregar na portaria',
};

test('comanda de atendimento segue a estrutura de 42 colunas', () => {
  const receipt = print.buildReceipt(core, sale, { device: 'cashier', channel: 'delivery', options: { barcode: true, item_value: true, total_cut: true } });
  assert.equal(receipt.cut, 'total');
  assert.equal(receipt.barcode, '000000500001');
  assert.match(receipt.text, /CNPJ: 00\.000\.000\/0001-91/);
  assert.match(receipt.text, /Pedido: #5/);
  assert.match(receipt.text, /-2x Item 1/);
  assert.match(receipt.text, /Forma de pagamento/);
  assert.match(receipt.text, /Pix Online/);
  assert.match(receipt.text, /99 Food nº 500001/);
  assert.ok(!receipt.text.includes('www.'), 'sem site configurado, o rodapé não imprime endereço');
  assert.ok(receipt.text.split('\n').every((line) => line.length <= print.WIDTH));
});

test('via de produção destaca preparo e não imprime financeiro', () => {
  const receipt = print.buildReceipt(core, sale, { device: 'kitchen', channel: 'delivery', options: { barcode: false, item_value: true } });
  assert.match(receipt.text, /Kit com 3 itens/);
  assert.match(receipt.text, /Embalar para presente/);
  assert.match(receipt.text, /Entregar na portaria/);
  assert.doesNotMatch(receipt.text, /Forma de pagamento|TOTAL|R\$/);
  assert.equal(receipt.barcode, '');
});
