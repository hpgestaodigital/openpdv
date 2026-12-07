(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OpenPDVPrintLayout = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const WIDTH = 42;
  // Dados padrão da marca: config.js no navegador; valores neutros nos testes (Node).
  const BRAND = () => { const c = (typeof window !== 'undefined' && window.OPENPDV_CONFIG) || {}; return { name: c.brand?.name || 'Minha Loja', website: c.brand?.website || '', city: c.store?.city || '', district: c.store?.district || '', address: c.store?.address || '', cnpj: c.store?.cnpj || '' }; };
  const SEPARATOR = '-'.repeat(WIDTH);
  const money = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const clean = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const clip = (value, width = WIDTH) => clean(value).slice(0, width);
  const center = (value, width = WIDTH) => { const text = clip(value, width); return ' '.repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text; };
  const right = (value, width = WIDTH) => clip(value, width).padStart(width);
  const columns = (left, rightValue, width = WIDTH) => {
    const rhs = clean(rightValue); const room = Math.max(1, width - rhs.length - 1);
    return clip(left, room).padEnd(room + 1) + rhs.slice(0, width - room - 1);
  };
  const wrap = (value, width = WIDTH, indent = '') => {
    const words = clean(value).split(' ').filter(Boolean); const lines = []; let line = indent;
    for (const word of words) {
      if (word.length > width - indent.length) {
        if (line.trim()) lines.push(line.trimEnd());
        for (let i = 0; i < word.length; i += width - indent.length) lines.push(indent + word.slice(i, i + width - indent.length));
        line = indent; continue;
      }
      const next = line.trim() ? `${line} ${word}` : `${indent}${word}`;
      if (next.length > width) { lines.push(line.trimEnd()); line = `${indent}${word}`; } else line = next;
    }
    if (line.trim()) lines.push(line.trimEnd());
    return lines.length ? lines : [indent];
  };
  const dateTime = (value) => {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '');
  };
  const findById = (items, id) => (items || []).find((item) => String(item.id) === String(id));
  const orderNumber = (sale) => clean(sale.number || sale.external_display_id || sale.id || '-');
  const deliveryLabel = (sale, channel) => {
    if (channel === 'table' || sale.channel === 'mesa') return 'MESA';
    if (channel === 'ticket' || sale.channel === 'ficha') return 'FICHA';
    return sale.delivery_by === 'pickup' || sale.delivery_type === 'pickup' || sale.mode === 'pickup' || sale.pickup ? 'RETIRADA' : 'ENTREGA';
  };
  const sourceLabel = (sale) => ({ ifood: 'iFood', food99: '99 Food', pdv: 'PDV', site: 'Catálogo Online', menu: 'Catálogo Online', catalogo: 'Catálogo Online', catalogo_online: 'Catálogo Online' }[String(sale.origin || '').toLowerCase()] || clean(sale.origin || sale.channel || 'PDV'));
  const paymentName = (core, payment) => clean(findById(core.paymentTypes, payment.payment_type_id)?.name || payment.name || payment.method || 'Pagamento');
  const itemTotal = (line) => Number(line.total ?? (Number(line.unit_price || line.price || 0) * Number(line.quantity || 1)));
  const totals = (sale) => {
    const products = Number(sale.totals?.items ?? sale.totals?.subtotal ?? (sale.items || []).reduce((sum, line) => sum + itemTotal(line), 0));
    const delivery = Number(sale.delivery_fee || sale.totals?.delivery || 0);
    const service = Number(sale.service_fee || sale.increase || sale.totals?.service || 0);
    const discount = Number(sale.discount || sale.totals?.discount || 0);
    const total = Number(sale.totals?.total ?? products + delivery + service - discount);
    return { products, delivery, service, discount, total };
  };
  const addressLines = (core, sale, customer) => {
    const district = findById(core.districts, sale.district_id || customer?.district_id);
    const address = clean(sale.address || [customer?.address, customer?.number].filter(Boolean).join(', '));
    const complement = clean(sale.complement || customer?.complement);
    const city = clean(sale.city || district?.city || core.store?.city || BRAND().city);
    const districtName = clean(sale.district || district?.name);
    const result = [];
    if (address) result.push(...wrap(`${address}${complement ? ` - ${complement}` : ''}`));
    if (city || districtName) result.push(clip([city, districtName].filter(Boolean).join(' - ')));
    if (sale.reference || customer?.reference) result.push(...wrap(`Ref: ${sale.reference || customer.reference}`));
    return result;
  };
  const itemLines = (sale, options, kitchen) => {
    const lines = [];
    for (const item of sale.items || []) {
      const quantity = Number(item.quantity || 1); const prefix = `${quantity}  `;
      const value = options.item_value && !kitchen ? money(itemTotal(item)) : '';
      const code = options.item_code && item.item_id ? `${item.item_id} ` : '';
      const nameLines = wrap(`${code}${item.name || 'Item'}`, value ? WIDTH - value.length - prefix.length - 1 : WIDTH - prefix.length);
      lines.push(columns(prefix + nameLines.shift(), value));
      nameLines.forEach((line) => lines.push(`   ${line}`.slice(0, WIDTH)));
      if (item.variation && item.variation !== 'Único') wrap(item.variation, WIDTH - 3, '   ').forEach((line) => lines.push(line));
      for (const option of item.options || []) {
        const optionQty = Number(option.quantity || option.qty || 1);
        wrap(`-${optionQty}x ${option.name || option.label || 'Adicional'}`, WIDTH - 3, '   ').forEach((line) => lines.push(line));
      }
      if (item.notes) wrap(`Obs: ${item.notes}`, WIDTH - 3, '   ').forEach((line) => lines.push(line));
      lines.push('');
    }
    return lines;
  };
  const barcodeValue = (sale) => String(sale.external_order_id || sale.id || sale.number || '').replace(/\D/g, '').padStart(12, '0').slice(-24);

  function buildReceipt(core = {}, sale = {}, config = {}) {
    const options = { item_code: false, item_value: true, barcode: true, total_cut: true, partial_cut: false, ...(config.options || {}) };
    const device = config.device || 'cashier'; const channel = config.channel || 'delivery'; const kitchen = device === 'kitchen';
    const customer = findById(core.customers, sale.customer_id) || {}; const courier = findById(core.couriers, sale.courier_id);
    const store = core.store || {}; const number = orderNumber(sale); const kind = deliveryLabel(sale, channel); const sum = totals(sale);
    const lines = [];
    lines.push(center(store.name || BRAND().name));
    if (!kitchen) {
      const cnpj = store.cnpj || BRAND().cnpj; if (cnpj) lines.push(center(`CNPJ: ${cnpj}`));
      const address = store.address || BRAND().address; if (address) lines.push(center(address));
      const cityLine = [store.city || BRAND().city, store.district || BRAND().district].filter(Boolean).join(' - '); if (cityLine) lines.push(center(cityLine));
    }
    lines.push(SEPARATOR, center(kind), right(dateTime(sale.created_at)), `Pedido: #${number}`);
    lines.push(...wrap(customer.name || sale.customer_label || 'Cliente'));
    const phone = clean(customer.phones?.[0] || customer.phone || sale.customer_phone || sale.phone); if (phone) lines.push(phone);
    if (!kitchen && sale.id != null) lines.push(`Pedido interno: ${sale.id}`);
    lines.push(SEPARATOR);
    if (kind === 'ENTREGA') lines.push(...addressLines(core, sale, customer));
    if (!kitchen) lines.push(`Entregador: ${courier?.name || 'A definir'}`);
    if (sale.scheduled_for) lines.push(`Agendado: ${dateTime(sale.scheduled_for)}`);
    lines.push(SEPARATOR, center(`Pedido: #${number}`), '', SEPARATOR);
    const orderCount = Number(customer.order_count) || (sale.customer_id == null ? 0 : (core.sales || []).filter((row) => String(row.customer_id) === String(sale.customer_id)).length);
    if (!kitchen && orderCount) lines.push(...wrap(`Quantidade de vezes que pediu na loja: ${orderCount}`), '');
    lines.push(`Origem da Venda: ${sourceLabel(sale)}`, SEPARATOR);
    if (!kitchen) lines.push(columns('Qt.Descrição', 'Valor'), SEPARATOR);
    lines.push(...itemLines(sale, options, kitchen));
    lines.push(SEPARATOR, `Quantidade de itens: ${(sale.items || []).reduce((sumQty, item) => sumQty + Number(item.quantity || 1), 0)}`, SEPARATOR);
    if (!kitchen) {
      lines.push(columns('Total dos itens', money(sum.products)));
      lines.push(columns('Taxa de entrega', money(sum.delivery)));
      if (sum.service) lines.push(columns('Acréscimo/Taxa de serviço', money(sum.service)));
      if (sum.discount) lines.push(columns('Desconto', money(sum.discount)));
      lines.push(columns('TOTAL', money(sum.total)), SEPARATOR, 'Forma de pagamento');
      if (sale.payment_status === 'paid') lines.push('Já pago pelo cliente');
      const payments = sale.payments || [];
      if (payments.length) payments.forEach((payment) => lines.push(columns(paymentName(core, payment), money(payment.amount || 0))));
      else lines.push('Pagamento pendente');
      lines.push(SEPARATOR);
    }
    if (sale.notes) { lines.push('OBSERVAÇÕES:'); wrap(sale.notes).forEach((line) => lines.push(line)); }
    const balanceDue = Number(sale.balance_due ?? sale.totals?.remaining ?? 0);
    if (sale.scheduled_for && balanceDue) lines.push(columns('Cobrar restante', money(balanceDue)));
    if (sale.delivery_minutes) lines.push(`Tempo de entrega: ${sale.delivery_minutes} min`);
    if (sale.external_display_id) lines.push(`Localizador: ${sale.external_display_id}`);
    const pickupCode = sale.pickup_code || clean(sale.notes).match(/C[oó]digo (?:de entrega|de retirada):\s*([^·]+)/i)?.[1]?.trim();
    if (pickupCode) lines.push(`Código de retirada: ${pickupCode}`);
    if (sale.external_order_id) lines.push(`${sourceLabel(sale)} nº ${sale.external_order_id}`);
    lines.push(center(store.name || BRAND().name));
    const barcode = options.barcode ? barcodeValue(sale) : '';
    if (barcode) lines.push('', SEPARATOR, center(barcode));
    if (!kitchen) { lines.push(`Pedido interno: ${sale.id ?? ''}`); if (BRAND().website) lines.push(center(BRAND().website)); }
    lines.push('', '', '');
    return { text: lines.map((line) => String(line).slice(0, WIDTH)).join('\n'), barcode, cut: options.total_cut ? 'total' : (options.partial_cut ? 'partial' : 'none') };
  }

  function sample(core, config = {}) {
    const sampleCore = { ...core, customers: [{ id: 1, name: 'Cliente de exemplo', phones: ['(11) 90000-0000'], address: 'Rua de exemplo', number: '123', district_id: 1, order_count: 4 }], districts: [{ id: 1, name: 'Centro', city: 'Cidade Exemplo' }], paymentTypes: [{ id: 1, name: 'Pix Online' }] };
    const sale = { id: 123456789, number: 1042, created_at: new Date().toISOString(), customer_id: 1, district_id: 1, address: 'Rua de exemplo, 123', origin: 'food99', external_order_id: '500001', items: [{ item_id: 1, quantity: 1, name: 'Kit com 3 itens', unit_price: 97.9, variation: 'Único', options: [{ quantity: 1, name: 'Item 1' }, { quantity: 1, name: 'Item 2' }], notes: 'Embalar para presente' }], delivery_fee: 8, service_fee: 2, totals: { items: 97.9, total: 107.9 }, payment_status: 'paid', payments: [{ payment_type_id: 1, amount: 107.9, status: 'paid' }], notes: 'Entregar na portaria.' };
    return buildReceipt(sampleCore, sale, config);
  }

  return { WIDTH, SEPARATOR, money, center, right, columns, wrap, buildReceipt, sample };
});
