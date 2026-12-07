-- Cardápio digital público. Três funções que o visitante (sem login) pode chamar.
-- O visitante NÃO tem acesso às tabelas: tudo passa por aqui, e o servidor recalcula preço, taxa e total.

-- Escolhe a forma de pagamento da loja que corresponde à escolha do cliente (dinheiro, pix, crédito, débito).
create or replace function openpdv.pay_type_for(p_store uuid, p_key text, p_delivery boolean) returns uuid
language sql stable set search_path = '' as $$
  select t.id from openpdv.payment_types t
  where t.store_id = p_store and t.enabled and t.name !~* '(99food|ifood|parceiro|online|vale)'
    and case p_key when 'cash' then t.name ~* '^dinheiro' when 'pix' then t.name ~* '^pix' when 'credit' then t.name ~* '^cr[eé]dito' when 'debit' then t.name ~* '^d[eé]bito' else false end
  order by (case when p_key = 'cash' and p_delivery and t.name ~* 'entrega' then 0 when p_key = 'cash' and not p_delivery and t.name ~* 'balc' then 0 else 1 end), t.sort_order
  limit 1
$$;

-- Cardápio da loja pelo endereço (slug). Só devolve o que está ativo.
create or replace function openpdv.public_menu(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s record;
begin
  select * into s from openpdv.stores where slug = lower(btrim(p_slug)) and active;
  if not found then return null; end if;
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'open', coalesce((s.settings #>> '{store,open}')::boolean, true), 'delivery_minutes', s.delivery_minutes,
      'pickup_minutes', s.pickup_minutes, 'phone', s.settings #>> '{store,phone}', 'privacy_url', s.privacy_notice_url),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort_order, c.created_at)
                            from openpdv.menu_categories c where c.store_id = s.id and c.enabled), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'category_id', p.category_id, 'name', p.name, 'description', p.description, 'image', p.image_path,
        'variations', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'price', v.price) order by v.sort_order), '[]'::jsonb)
                       from openpdv.product_variations v where v.product_id = p.id and v.enabled),
        'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'min', g.min_choices, 'max', g.max_choices,
                     'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'price', o.extra_price) order by o.sort_order), '[]'::jsonb)
                                 from openpdv.option_items o where o.group_id = g.id and o.enabled)) order by l.sort_order)
                   from openpdv.product_option_groups l join openpdv.option_groups g on g.id = l.group_id where l.product_id = p.id), '[]'::jsonb)
      ) order by p.sort_order)
      from openpdv.products p
      where p.store_id = s.id and p.enabled and p.available_delivery
        and (p.category_id is null or exists (select 1 from openpdv.menu_categories c where c.id = p.category_id and c.enabled))
        and exists (select 1 from openpdv.product_variations v where v.product_id = p.id and v.enabled)), '[]'::jsonb),
    'districts', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'fee', d.fee) order by d.name)
                           from openpdv.delivery_districts d where d.store_id = s.id and d.enabled), '[]'::jsonb),
    'payments', (select coalesce(jsonb_agg(x.j order by x.o), '[]'::jsonb) from (values
        (1, 'cash', 'Dinheiro'), (2, 'pix', 'Pix'), (3, 'credit', 'Cartão de crédito'), (4, 'debit', 'Cartão de débito')) as k(o, key, label)
      cross join lateral (select jsonb_build_object('key', k.key, 'label', k.label) as j, k.o as o
                          where openpdv.pay_type_for(s.id, k.key, true) is not null or openpdv.pay_type_for(s.id, k.key, false) is not null) x)
  );
end $$;

-- Recebe um pedido do cardápio digital. Valida tudo no servidor e cria o pedido para o PDV.
create or replace function openpdv.place_public_order(p_slug text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s record; v_delivery boolean; v_name text; v_phone text; v_notes text; it jsonb; v_prod record; v_var record; g record; v_opt record; v_status record;
  v_qty int; v_opts uuid[]; v_chosen int; v_count int; v_extra int; v_idx int := 0; v_opt_json jsonb; v_lines jsonb := '[]'::jsonb;
  v_items_total int := 0; v_fee int := 0; v_total int; v_district_id uuid; v_district_name text; v_courier_value int := 0; v_addr_text text;
  v_pay uuid; v_pay_name text; v_pay_key text; v_change int := 0; v_cust uuid; v_order uuid := gen_random_uuid(); v_number bigint; v_day date;
begin
  select * into s from openpdv.stores where slug = lower(btrim(p_slug)) and active;
  if not found then raise exception 'store_not_found'; end if;
  perform pg_advisory_xact_lock(hashtext(s.id::text));
  if not coalesce((s.settings #>> '{store,open}')::boolean, true) then raise exception 'store_closed'; end if;
  if p is null or jsonb_typeof(p) <> 'object' or pg_column_size(p) > 20000 or coalesce(p->>'hp', '') <> '' then raise exception 'invalid_request'; end if;
  if coalesce(p->>'channel', '') not in ('delivery', 'pickup') then raise exception 'invalid_channel'; end if;
  v_delivery := (p->>'channel') = 'delivery';
  v_name := btrim(coalesce(p #>> '{customer,name}', ''));
  v_phone := regexp_replace(coalesce(p #>> '{customer,phone}', ''), '\D', '', 'g');
  if length(v_phone) in (12, 13) and left(v_phone, 2) = '55' then v_phone := substr(v_phone, 3); end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'invalid_name'; end if;
  if length(v_phone) not between 10 and 11 then raise exception 'invalid_phone'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' then raise exception 'invalid_items'; end if;
  if jsonb_array_length(p->'items') not between 1 and 40 then raise exception 'invalid_items'; end if;
  v_notes := left(btrim(coalesce(p->>'notes', '')), 300);

  -- limites contra abuso
  select count(*) into v_count from openpdv.orders o where o.store_id = s.id and o.external_source = 'cardapio_digital' and o.created_at > now() - interval '10 minutes';
  if v_count >= 40 then raise exception 'busy'; end if;
  select cp.customer_id into v_cust from openpdv.customer_phones cp where cp.store_id = s.id and cp.phone = v_phone;
  if v_cust is not null then
    select count(*) into v_count from openpdv.orders o where o.customer_id = v_cust and o.external_source = 'cardapio_digital' and o.created_at > now() - interval '15 minutes';
    if v_count >= 5 then raise exception 'rate_limited'; end if;
  end if;

  if v_delivery then
    select d.id, d.name, d.fee, d.courier_value into v_district_id, v_district_name, v_fee, v_courier_value
      from openpdv.delivery_districts d where d.id = nullif(p #>> '{address,district_id}', '')::uuid and d.store_id = s.id and d.enabled;
    if v_district_id is null then raise exception 'invalid_district'; end if;
    if length(btrim(coalesce(p #>> '{address,street}', ''))) < 3 or length(btrim(coalesce(p #>> '{address,number}', ''))) < 1 then raise exception 'invalid_address'; end if;
    v_addr_text := btrim(p #>> '{address,street}') || ', ' || btrim(p #>> '{address,number}')
      || coalesce(' - ' || nullif(btrim(coalesce(p #>> '{address,complement}', '')), ''), '') || ' - ' || v_district_name;
  end if;

  for it in select * from jsonb_array_elements(p->'items') loop
    v_idx := v_idx + 1;
    v_qty := (it->>'quantity')::int;
    if v_qty is null or v_qty < 1 or v_qty > 50 then raise exception 'invalid_items'; end if;
    select pr.id, pr.name into v_prod from openpdv.products pr
      where pr.id = (it->>'product_id')::uuid and pr.store_id = s.id and pr.enabled and pr.available_delivery
        and (pr.category_id is null or exists (select 1 from openpdv.menu_categories c where c.id = pr.category_id and c.enabled));
    if v_prod.id is null then raise exception 'invalid_items'; end if;
    select vv.id, vv.name, vv.price into v_var from openpdv.product_variations vv where vv.id = (it->>'variation_id')::uuid and vv.product_id = v_prod.id and vv.enabled;
    if v_var.id is null then raise exception 'invalid_items'; end if;

    select coalesce(array_agg(e.value::uuid), '{}'::uuid[]) into v_opts from jsonb_array_elements_text(coalesce(it->'option_ids', '[]'::jsonb)) e;
    select count(*) into v_count from openpdv.option_items o
      join openpdv.product_option_groups l on l.group_id = o.group_id and l.product_id = v_prod.id where o.id = any (v_opts) and o.enabled;
    if v_count <> coalesce(array_length(v_opts, 1), 0) or (select count(distinct x) from unnest(v_opts) x) <> coalesce(array_length(v_opts, 1), 0) then raise exception 'invalid_options'; end if;

    v_extra := 0; v_opt_json := '[]'::jsonb;
    for g in select og.id, og.name, og.min_choices, og.max_choices from openpdv.product_option_groups l
             join openpdv.option_groups og on og.id = l.group_id where l.product_id = v_prod.id order by l.sort_order loop
      select count(*) into v_chosen from openpdv.option_items o where o.group_id = g.id and o.id = any (v_opts);
      if v_chosen < g.min_choices or v_chosen > g.max_choices then raise exception 'invalid_options'; end if;
      for v_opt in select o.name, o.extra_price from openpdv.option_items o where o.group_id = g.id and o.id = any (v_opts) order by o.sort_order loop
        v_extra := v_extra + v_opt.extra_price;
        v_opt_json := v_opt_json || jsonb_build_array(jsonb_build_object('group', g.name, 'name', v_opt.name, 'price', v_opt.extra_price));
      end loop;
    end loop;
    v_items_total := v_items_total + (v_var.price + v_extra) * v_qty;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('product_id', v_prod.id, 'name', v_prod.name, 'variation', v_var.name, 'quantity', v_qty,
      'unit_price', v_var.price, 'options', v_opt_json, 'notes', left(btrim(coalesce(it->>'notes', '')), 200)));
  end loop;

  v_total := v_items_total + v_fee;
  v_pay_key := p #>> '{payment,key}';
  v_pay := openpdv.pay_type_for(s.id, v_pay_key, v_delivery);
  if v_pay is null then raise exception 'payment_unavailable'; end if;
  select t.name into v_pay_name from openpdv.payment_types t where t.id = v_pay;
  if v_pay_key = 'cash' then
    v_change := coalesce(nullif(p #>> '{payment,change_for}', '')::int, 0);
    if v_change < 0 or (v_change > 0 and v_change < v_total) then raise exception 'invalid_change'; end if;
  end if;

  if v_cust is null then
    insert into openpdv.customers(store_id, name, source) values (s.id, v_name, 'cardapio_digital') returning id into v_cust;
    insert into openpdv.customer_phones(store_id, customer_id, phone, sort_order) values (s.id, v_cust, v_phone, 0);
    if v_delivery then
      insert into openpdv.customer_addresses(store_id, customer_id, street, number, complement, reference, district_id, is_default)
      values (s.id, v_cust, btrim(p #>> '{address,street}'), btrim(p #>> '{address,number}'), btrim(coalesce(p #>> '{address,complement}', '')),
              btrim(coalesce(p #>> '{address,reference}', '')), v_district_id, true);
    end if;
  end if;
  -- consentimento: o cliente escolhe (caixas desmarcadas por padrão); guardamos a escolha, com data e origem
  insert into openpdv.customer_consents(store_id, customer_id, purpose, granted, source, evidence)
  values (s.id, v_cust, 'whatsapp_orders', coalesce((p->>'consent_orders')::boolean, false), 'cardapio_digital', 'pedido ' || v_order),
         (s.id, v_cust, 'whatsapp_marketing', coalesce((p->>'consent_marketing')::boolean, false), 'cardapio_digital', 'pedido ' || v_order);

  v_day := (now() at time zone 'America/Sao_Paulo')::date;
  select greatest(coalesce(max(o.number), 0), case when (s.settings #>> '{counters,day}') = v_day::text then coalesce((s.settings #>> '{counters,delivery_number}')::bigint, 0) else 0 end) + 1
    into v_number from openpdv.orders o where o.store_id = s.id and o.business_day = v_day;
  select st.id, st.kind into v_status from openpdv.order_statuses st where st.store_id = s.id and st.kind = 'production' order by st.sort_order limit 1;
  if v_status.id is null then select st.id, st.kind into v_status from openpdv.order_statuses st where st.store_id = s.id order by st.sort_order limit 1; end if;

  insert into openpdv.orders(id, store_id, number, business_day, channel, external_source, external_order_id, status, customer, delivery, items_total, delivery_fee, service_fee,
      discount, increase, total, paid, payment_status, notes, status_id, status_entered_at, canceled, customer_id, app_data)
  values (v_order, s.id, v_number, v_day, case when v_delivery then 'delivery' else 'balcao' end, 'cardapio_digital', v_order::text, coalesce(v_status.kind, 'production'), '{}'::jsonb,
      jsonb_build_object('address', coalesce(v_addr_text, ''), 'district_id', v_district_id, 'courier_value', v_courier_value),
      v_items_total, v_fee, 0, 0, 0, v_total, v_total, 'pending', v_notes, v_status.id, now(), false, v_cust,
      jsonb_build_object('origin', 'site', 'pickup', not v_delivery, 'totals', jsonb_build_object('items', v_items_total, 'fee', v_fee, 'total', v_total, 'paid', v_total,
        'change', greatest(v_change - v_total, 0), 'remaining', 0)));
  insert into openpdv.order_items(order_id, product_id, name, variation, quantity, unit_price, options, notes, sort_order)
    select v_order, l->>'product_id', l->>'name', l->>'variation', (l->>'quantity')::numeric, (l->>'unit_price')::int, l->'options', l->>'notes', (t.ord - 1)::int
    from jsonb_array_elements(v_lines) with ordinality as t(l, ord);
  insert into openpdv.payments(order_id, method, provider, amount, status, metadata)
    values (v_order, v_pay_name, null, v_total, 'pending', jsonb_build_object('payment_type_id', v_pay, 'extra', case when v_change > 0 then jsonb_build_object('change_for', v_change) else '{}'::jsonb end));
  insert into openpdv.order_status_history(order_id, status, entered_at) values (v_order, coalesce(v_status.id::text, 'production'), now());

  return jsonb_build_object('order_id', v_order, 'number', v_number, 'total', v_total, 'eta_minutes', case when v_delivery then s.delivery_minutes else s.pickup_minutes end);
end $$;

-- Acompanhamento: quem tem o código do pedido (um uuid impossível de adivinhar) vê só o andamento, sem nenhum dado pessoal.
create or replace function openpdv.public_order_status(p_order uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('number', o.number, 'status', coalesce(st.name, 'Recebido'), 'kind', coalesce(st.kind, o.status), 'canceled', o.canceled, 'created_at', o.created_at,
    'channel', o.channel, 'total', o.total, 'store', s.name, 'eta_minutes', case when o.channel = 'delivery' then s.delivery_minutes else s.pickup_minutes end)
  from openpdv.orders o join openpdv.stores s on s.id = o.store_id left join openpdv.order_statuses st on st.id = o.status_id
  where o.id = p_order and o.external_source = 'cardapio_digital'
$$;

revoke all on function openpdv.pay_type_for(uuid, text, boolean) from public, anon, authenticated;
revoke all on function openpdv.public_menu(text), openpdv.place_public_order(text, jsonb), openpdv.public_order_status(uuid) from public;
grant usage on schema openpdv to anon;
grant execute on function openpdv.public_menu(text), openpdv.place_public_order(text, jsonb), openpdv.public_order_status(uuid) to anon, authenticated;
