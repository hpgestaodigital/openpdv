-- Checkout público seguro: o UUID do pedido + token aleatório autorizam somente
-- criar/consultar a cobrança daquele pedido. Preços e total continuam vindo do banco.
create or replace function openpdv.place_public_order_v2(p_slug text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; oid uuid; tok text := encode(gen_random_bytes(24), 'hex');
begin
  r := openpdv.place_public_order(p_slug, p); oid := (r->>'order_id')::uuid;
  update openpdv.orders set paid = 0, payment_status = 'pending',
    app_data = jsonb_set(jsonb_set(jsonb_set(coalesce(app_data, '{}'::jsonb), '{payment_token}', to_jsonb(tok), true), '{totals,paid}', '0'::jsonb, true), '{totals,remaining}', to_jsonb(total), true)
    where id = oid;
  update openpdv.payments set status = 'pending' where order_id = oid;
  return r || jsonb_build_object('payment_token', tok, 'paid', 0, 'payment_status', 'pending');
end $$;

create or replace function openpdv.public_payment_context(p_order uuid, p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('order_id', o.id, 'number', o.number, 'total', o.total, 'name', c.name,
    'phone', (select cp.phone from openpdv.customer_phones cp where cp.customer_id = c.id order by cp.sort_order limit 1),
    'provider_payment_id', pay.provider_payment_id, 'asaas_method', pay.asaas_method, 'payment_status', o.payment_status)
  from openpdv.orders o join openpdv.customers c on c.id = o.customer_id
  left join lateral (select p.provider_payment_id, p.metadata->>'asaas_method' as asaas_method from openpdv.payments p where p.order_id = o.id order by p.created_at limit 1) pay on true
  where o.id = p_order and o.external_source = 'cardapio_digital' and o.app_data->>'payment_token' = p_token
$$;

create or replace function openpdv.public_attach_asaas_payment(p_order uuid, p_token text, p_payment text, p_method text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_payment !~ '^pay_[A-Za-z0-9]{6,40}$' or p_method not in ('pix','credit') then return false; end if;
  if not exists(select 1 from openpdv.orders o where o.id = p_order and o.external_source = 'cardapio_digital' and o.app_data->>'payment_token' = p_token) then return false; end if;
  update openpdv.payments set provider = 'asaas', provider_payment_id = p_payment, status = 'pending',
    metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{asaas_method}', to_jsonb(p_method), true) where order_id = p_order;
  update openpdv.orders set payment_status = 'pending', app_data = jsonb_set(coalesce(app_data, '{}'::jsonb), '{payment_provider_id}', to_jsonb(p_payment), true) where id = p_order;
  return found;
end $$;

create or replace function openpdv.public_confirm_asaas_payment(p_order uuid, p_token text, p_payment text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from openpdv.orders o join openpdv.payments p on p.order_id = o.id where o.id = p_order and o.external_source = 'cardapio_digital' and o.app_data->>'payment_token' = p_token and p.provider = 'asaas' and p.provider_payment_id = p_payment) then return false; end if;
  update openpdv.payments set status = 'paid', updated_at = now() where order_id = p_order and provider_payment_id = p_payment;
  update openpdv.orders set paid = total, payment_status = 'paid', app_data = jsonb_set(jsonb_set(coalesce(app_data, '{}'::jsonb), '{totals,paid}', to_jsonb(total), true), '{totals,remaining}', '0'::jsonb, true) where id = p_order;
  return found;
end $$;

create or replace function openpdv.public_order_status(p_order uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('number', o.number, 'status', coalesce(st.name, 'Recebido'), 'kind', coalesce(st.kind, o.status), 'canceled', o.canceled, 'created_at', o.created_at,
    'channel', o.channel, 'total', o.total, 'paid', o.paid, 'payment_status', o.payment_status, 'store', s.name,
    'eta_minutes', case when o.channel = 'delivery' then s.delivery_minutes else s.pickup_minutes end)
  from openpdv.orders o join openpdv.stores s on s.id = o.store_id left join openpdv.order_statuses st on st.id = o.status_id
  where o.id = p_order and o.external_source = 'cardapio_digital'
$$;

revoke all on function openpdv.place_public_order_v2(text,jsonb), openpdv.public_payment_context(uuid,text), openpdv.public_attach_asaas_payment(uuid,text,text,text), openpdv.public_confirm_asaas_payment(uuid,text,text) from public;
grant execute on function openpdv.place_public_order_v2(text,jsonb), openpdv.public_payment_context(uuid,text), openpdv.public_attach_asaas_payment(uuid,text,text,text), openpdv.public_confirm_asaas_payment(uuid,text,text) to anon, authenticated;
