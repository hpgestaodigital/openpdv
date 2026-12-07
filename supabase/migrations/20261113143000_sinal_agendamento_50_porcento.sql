-- Pedidos agendados do cardápio exigem sinal online de 50%. O primeiro
-- pagamento representa somente o sinal; o restante continua como saldo do
-- pedido e uma observação operacional é impressa junto com a comanda.

create or replace function openpdv.place_public_order_v2(p_slug text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  oid uuid;
  tok text := left(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 48);
  order_total integer;
  payment_amount integer;
  balance_due integer;
  is_scheduled boolean;
  deposit_note text;
begin
  r := openpdv.place_public_order(p_slug, p);
  oid := (r->>'order_id')::uuid;

  select o.total, o.scheduled_for is not null
    into order_total, is_scheduled
  from openpdv.orders o
  where o.id = oid;

  if is_scheduled and coalesce(p #>> '{payment,key}', '') not in ('pix', 'credit') then
    raise exception 'schedule_deposit_online_required';
  end if;

  payment_amount := case when is_scheduled then (order_total + 1) / 2 else order_total end;
  balance_due := greatest(order_total - payment_amount, 0);

  if is_scheduled then
    deposit_note := format(
      'AGENDAMENTO — sinal de 50%%: R$ %s,%s. SALDO A COBRAR: R$ %s,%s.',
      payment_amount / 100, lpad((payment_amount % 100)::text, 2, '0'),
      balance_due / 100, lpad((balance_due % 100)::text, 2, '0')
    );
  end if;

  update openpdv.orders
  set paid = 0,
      payment_status = 'pending',
      notes = case when is_scheduled then concat_ws(E'\n', nullif(notes, ''), deposit_note) else notes end,
      app_data = jsonb_set(
        jsonb_set(
          jsonb_set(
            jsonb_set(coalesce(app_data, '{}'::jsonb), '{payment_token}', to_jsonb(tok), true),
            '{totals,paid}', '0'::jsonb, true
          ),
          '{totals,remaining}', to_jsonb(order_total), true
        ),
        '{scheduled_payment}',
        case when is_scheduled then jsonb_build_object(
          'kind', 'deposit',
          'percent', 50,
          'amount', payment_amount,
          'balance_due', balance_due,
          'status', 'pending'
        ) else 'null'::jsonb end,
        true
      )
  where id = oid;

  update openpdv.payments
  set amount = payment_amount,
      status = 'pending',
      metadata = coalesce(metadata, '{}'::jsonb) || case when is_scheduled
        then jsonb_build_object('payment_purpose', 'scheduled_deposit', 'deposit_percent', 50, 'balance_due', balance_due)
        else '{}'::jsonb
      end
  where order_id = oid;

  return r || jsonb_build_object(
    'payment_token', tok,
    'paid', 0,
    'payment_status', 'pending',
    'payment_amount', payment_amount,
    'balance_due', balance_due,
    'deposit_percent', case when is_scheduled then 50 else 100 end
  );
end $$;

create or replace function openpdv.public_payment_context(p_order uuid, p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'order_id', o.id,
    'number', o.number,
    'total', o.total,
    'payment_amount', coalesce(pay.amount, o.total),
    'balance_due', greatest(o.total - coalesce(pay.amount, o.total), 0),
    'scheduled', o.scheduled_for is not null,
    'name', c.name,
    'phone', (select cp.phone from openpdv.customer_phones cp where cp.customer_id = c.id order by cp.sort_order limit 1),
    'provider_payment_id', pay.provider_payment_id,
    'asaas_method', pay.asaas_method,
    'payment_status', o.payment_status
  )
  from openpdv.orders o
  join openpdv.customers c on c.id = o.customer_id
  left join lateral (
    select p.amount, p.provider_payment_id, p.metadata->>'asaas_method' as asaas_method
    from openpdv.payments p
    where p.order_id = o.id
    order by p.created_at
    limit 1
  ) pay on true
  where o.id = p_order
    and o.external_source = 'cardapio_digital'
    and o.app_data->>'payment_token' = p_token
$$;

create or replace function openpdv.public_attach_asaas_payment(p_order uuid, p_token text, p_payment text, p_method text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_payment !~ '^pay_[A-Za-z0-9_]{6,60}$' or p_method not in ('pix','credit') then return false; end if;
  if not exists(
    select 1 from openpdv.orders o
    where o.id = p_order and o.external_source = 'cardapio_digital' and o.app_data->>'payment_token' = p_token
  ) then return false; end if;

  update openpdv.payments
  set provider = 'asaas', provider_payment_id = p_payment, status = 'pending',
      metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{asaas_method}', to_jsonb(p_method), true)
  where order_id = p_order;

  update openpdv.orders
  set payment_status = 'pending',
      app_data = jsonb_set(
        jsonb_set(coalesce(app_data, '{}'::jsonb), '{payment_provider_id}', to_jsonb(p_payment), true),
        '{scheduled_payment,method}', to_jsonb(p_method), true
      )
  where id = p_order;
  return found;
end $$;

create or replace function openpdv.public_confirm_asaas_payment(p_order uuid, p_token text, p_payment text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  payment_amount integer;
  order_total integer;
begin
  select p.amount, o.total
    into payment_amount, order_total
  from openpdv.orders o
  join openpdv.payments p on p.order_id = o.id
  where o.id = p_order
    and o.external_source = 'cardapio_digital'
    and o.app_data->>'payment_token' = p_token
    and p.provider = 'asaas'
    and p.provider_payment_id = p_payment
  order by p.created_at
  limit 1;

  if payment_amount is null then return false; end if;

  update openpdv.payments
  set status = 'paid', updated_at = now()
  where order_id = p_order and provider_payment_id = p_payment;

  update openpdv.orders
  set paid = payment_amount,
      payment_status = case when payment_amount >= order_total then 'paid' else 'partial' end,
      app_data = jsonb_set(
        jsonb_set(
          jsonb_set(coalesce(app_data, '{}'::jsonb), '{totals,paid}', to_jsonb(payment_amount), true),
          '{totals,remaining}', to_jsonb(greatest(order_total - payment_amount, 0)), true
        ),
        '{scheduled_payment,status}',
        to_jsonb(case when payment_amount >= order_total then 'paid' else 'deposit_paid' end),
        true
      )
  where id = p_order;
  return found;
end $$;

create or replace function openpdv.public_order_status(p_order uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'number', o.number,
    'status', coalesce(st.name, 'Recebido'),
    'kind', coalesce(st.kind, o.status),
    'canceled', o.canceled,
    'created_at', o.created_at,
    'scheduled_for', o.scheduled_for,
    'channel', o.channel,
    'total', o.total,
    'paid', o.paid,
    'remaining', greatest(o.total - o.paid, 0),
    'payment_status', o.payment_status,
    'store', s.name,
    'eta_minutes', case when o.channel = 'delivery' then s.delivery_minutes else s.pickup_minutes end
  )
  from openpdv.orders o
  join openpdv.stores s on s.id = o.store_id
  left join openpdv.order_statuses st on st.id = o.status_id
  where o.id = p_order and o.external_source = 'cardapio_digital'
$$;

revoke all on function openpdv.place_public_order_v2(text,jsonb), openpdv.public_payment_context(uuid,text), openpdv.public_attach_asaas_payment(uuid,text,text,text), openpdv.public_confirm_asaas_payment(uuid,text,text) from public, anon, authenticated;
grant execute on function openpdv.place_public_order_v2(text,jsonb) to authenticated;
grant execute on function openpdv.public_payment_context(uuid,text), openpdv.public_attach_asaas_payment(uuid,text,text,text), openpdv.public_confirm_asaas_payment(uuid,text,text) to anon, authenticated;
