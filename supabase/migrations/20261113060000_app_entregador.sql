-- App do entregador: cada motoboy entra com a própria conta (celular + senha) e só enxerga/altera as
-- entregas atribuídas a ele. Nenhum acesso direto às tabelas: tudo passa por funções security definer
-- que conferem auth.uid() = couriers.auth_user_id.

alter table openpdv.couriers add column if not exists auth_user_id uuid unique references auth.users(id) on delete set null;

-- Perfil do entregador logado (null se a conta não é de entregador).
create or replace function openpdv.courier_me()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'store', s.name, 'store_id', s.id)
  from openpdv.couriers c join openpdv.stores s on s.id = c.store_id
  where c.auth_user_id = auth.uid() and c.active and s.active
  limit 1;
$$;

-- Entregas em rota do entregador logado (status "Saiu para entrega"), com o necessário para entregar e cobrar.
create or replace function openpdv.courier_deliveries()
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select c.id, c.store_id from openpdv.couriers c where c.auth_user_id = auth.uid() and c.active limit 1
  )
  select coalesce(jsonb_agg(row_to_json(d)::jsonb order by d.status_entered_at nulls last, d.number), '[]'::jsonb)
  from (
    select o.id, o.number, o.channel, o.status_entered_at, o.scheduled_for,
      coalesce(nullif(cu.name, ''), nullif(o.app_data->>'customer_label', ''), 'Cliente') as customer_name,
      (select p.phone from openpdv.customer_phones p where p.customer_id = o.customer_id order by p.sort_order limit 1) as customer_phone,
      coalesce(o.delivery->>'address', '') as address,
      o.app_data->'delivery_coordinates' as coordinates,
      o.notes, o.total, o.paid, greatest(o.total - o.paid, 0) as to_collect,
      (select coalesce(jsonb_agg(jsonb_build_object('method', pa.method, 'amount', pa.amount, 'status', pa.status) order by pa.created_at), '[]'::jsonb)
         from openpdv.payments pa where pa.order_id = o.id) as payments,
      (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'quantity', i.quantity) order by i.sort_order), '[]'::jsonb)
         from openpdv.order_items i where i.order_id = o.id) as items
    from me
    join openpdv.orders o on o.courier_id = me.id and o.store_id = me.store_id
    left join openpdv.customers cu on cu.id = o.customer_id and cu.erased_at is null
    where o.status = 'indelivery' and not o.canceled and o.business_day >= current_date - 2
  ) d;
$$;

-- Marca como entregue (só pedidos do próprio entregador que estão em rota).
create or replace function openpdv.courier_mark_delivered(p_order uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_courier uuid; v_store uuid; v_done uuid;
begin
  select c.id, c.store_id into v_courier, v_store from openpdv.couriers c where c.auth_user_id = auth.uid() and c.active limit 1;
  if v_courier is null then raise exception 'not_a_courier'; end if;
  select os.id into v_done from openpdv.order_statuses os where os.store_id = v_store and os.kind = 'done' order by os.sort_order limit 1;
  if v_done is null then raise exception 'no_done_status'; end if;
  update openpdv.orders o
     set status_id = v_done, status = 'done', status_entered_at = now(), updated_at = now(),
         app_data = coalesce(o.app_data, '{}'::jsonb) || jsonb_build_object('delivered_by_courier_at', now())
   where o.id = p_order and o.courier_id = v_courier and o.store_id = v_store and o.status = 'indelivery' and not o.canceled;
  return found;
end $$;

-- Posição do entregador (enviada pelo app enquanto estiver aberto).
create or replace function openpdv.courier_save_location(p_lat double precision, p_lng double precision, p_accuracy integer default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_courier uuid;
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'invalid_position'; end if;
  select c.id into v_courier from openpdv.couriers c where c.auth_user_id = auth.uid() and c.active limit 1;
  if v_courier is null then raise exception 'not_a_courier'; end if;
  insert into openpdv.courier_locations (courier_id, latitude, longitude, accuracy_m, captured_at)
  values (v_courier, p_lat, p_lng, case when p_accuracy between 0 and 100000 then p_accuracy end, now());
  return true;
end $$;

revoke all on function openpdv.courier_me() from public, anon;
revoke all on function openpdv.courier_deliveries() from public, anon;
revoke all on function openpdv.courier_mark_delivered(uuid) from public, anon;
revoke all on function openpdv.courier_save_location(double precision, double precision, integer) from public, anon;
grant execute on function openpdv.courier_me() to authenticated;
grant execute on function openpdv.courier_deliveries() to authenticated;
grant execute on function openpdv.courier_mark_delivered(uuid) to authenticated;
grant execute on function openpdv.courier_save_location(double precision, double precision, integer) to authenticated;
