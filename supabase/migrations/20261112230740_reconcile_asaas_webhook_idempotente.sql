-- Concilia eventos do Asaas em uma unica transacao. O ID do evento garante
-- idempotencia porque o Asaas pode entregar o mesmo webhook mais de uma vez.
create or replace function openpdv.reconcile_asaas_event(
  p_event_id text,
  p_event_type text,
  p_payment_id text,
  p_payment_status text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_event_status text;
  target_order uuid;
  target_store uuid;
  target_total integer;
  paid_total integer;
  order_payment_status text;
begin
  if p_event_id is null or length(p_event_id) < 6 or length(p_event_id) > 180 or p_event_id ~ '[[:cntrl:]]' then
    raise exception 'invalid_event_id';
  end if;
  if p_event_type !~ '^PAYMENT_[A-Z0-9_]{2,80}$' then raise exception 'invalid_event_type'; end if;
  if p_payment_id !~ '^pay_[A-Za-z0-9_]{6,60}$' then raise exception 'invalid_payment_id'; end if;
  if p_payment_status not in ('pending', 'paid', 'overdue', 'canceled', 'refunded') then
    raise exception 'invalid_payment_status';
  end if;

  insert into openpdv.integration_events(provider, external_id, event_type, payload, status)
  values ('asaas', p_event_id, p_event_type, coalesce(p_payload, '{}'::jsonb), 'received')
  on conflict (provider, external_id, event_type) do nothing;

  select status into current_event_status
  from openpdv.integration_events
  where provider = 'asaas' and external_id = p_event_id and event_type = p_event_type
  for update;

  if current_event_status = 'processed' then
    return jsonb_build_object('duplicate', true, 'matched', true);
  end if;

  select p.order_id, o.store_id, o.total
  into target_order, target_store, target_total
  from openpdv.payments p
  join openpdv.orders o on o.id = p.order_id
  where p.provider = 'asaas' and p.provider_payment_id = p_payment_id
  order by p.created_at
  limit 1
  for update of p, o;

  if target_order is null then
    update openpdv.integration_events
    set payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object('unmatched', true)
    where provider = 'asaas' and external_id = p_event_id and event_type = p_event_type;
    return jsonb_build_object('duplicate', false, 'matched', false);
  end if;

  update openpdv.integration_events
  set store_id = target_store, payload = coalesce(p_payload, '{}'::jsonb)
  where provider = 'asaas' and external_id = p_event_id and event_type = p_event_type;

  update openpdv.payments
  set status = p_payment_status,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'asaas_last_event', p_event_type,
        'asaas_event_id', p_event_id
      ),
      updated_at = now()
  where provider = 'asaas' and provider_payment_id = p_payment_id;

  select coalesce(sum(amount) filter (where status = 'paid'), 0)::integer
  into paid_total
  from openpdv.payments
  where order_id = target_order;

  order_payment_status := case
    when target_total > 0 and paid_total >= target_total then 'paid'
    when paid_total > 0 then 'partial'
    when p_payment_status in ('refunded', 'canceled', 'overdue') then p_payment_status
    else 'pending'
  end;

  update openpdv.orders
  set paid = paid_total,
      payment_status = order_payment_status,
      app_data = jsonb_set(
        coalesce(app_data, '{}'::jsonb),
        '{totals}',
        coalesce(app_data->'totals', '{}'::jsonb) || jsonb_build_object(
          'paid', paid_total,
          'remaining', greatest(target_total - paid_total, 0)
        ),
        true
      ),
      updated_at = now()
  where id = target_order;

  update openpdv.integration_events
  set status = 'processed', processed_at = now()
  where provider = 'asaas' and external_id = p_event_id and event_type = p_event_type;

  return jsonb_build_object(
    'duplicate', false,
    'matched', true,
    'order_id', target_order,
    'payment_status', order_payment_status
  );
end;
$$;

revoke all on function openpdv.reconcile_asaas_event(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function openpdv.reconcile_asaas_event(text, text, text, text, jsonb) to service_role;
