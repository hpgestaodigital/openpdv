-- Cardápio digital: login obrigatório do cliente no checkout, agendamento e Realtime dos pedidos.
do $$
declare
  definition text;
  old_defaults text := '{"enabled":false,"start":"09:00","end":"21:00","interval_minutes":30,"lead_minutes":60,"advance_days":7,"minimum":0}';
  new_defaults text := '{"enabled":false,"start":"09:00","end":"21:00","interval_minutes":30,"lead_minutes":60,"advance_days":7,"minimum":0}';
begin
  select pg_get_functiondef('openpdv.public_menu(text)'::regprocedure) into definition;
  execute replace(definition, old_defaults, new_defaults);

  select pg_get_functiondef('openpdv.place_public_order(text,jsonb)'::regprocedure) into definition;
  if strpos(definition, 'v_sched :=') = 0 or strpos(definition, 'elsif not coalesce((s.settings') = 0 then
    raise exception 'A migração de agendamento precisa estar aplicada';
  end if;
  definition := replace(definition, old_defaults, new_defaults);
  definition := replace(definition, 'v_sched :=', $patch$
    if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
      raise exception 'login_required';
    end if;
    v_sched :=
  $patch$);
  definition := replace(definition, 'or mod((extract(hour from v_schedule_local)',
    'or extract(second from v_schedule_local) <> 0 or mod((extract(hour from v_schedule_local)');
  definition := replace(definition, 'elsif not coalesce((s.settings', $patch$
    elsif p->>'channel' = 'delivery' and coalesce((v_sched->>'enabled')::boolean, false) then
      raise exception 'schedule_required';
    elsif not coalesce((s.settings
  $patch$);
  execute definition;

  -- O checkout v2 usa search_path vazio. Gere o token com funções do catálogo.
  select pg_get_functiondef('openpdv.place_public_order_v2(text,jsonb)'::regprocedure) into definition;
  definition := replace(definition, $old$encode(gen_random_bytes(24), 'hex')$old$,
    $new$left(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 48)$new$);
  execute definition;
end $$;

create function openpdv.touch_order_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger touch_order_updated_at
before update on openpdv.orders for each row
execute function openpdv.touch_order_updated_at();

-- O PDV envia o histórico depois do pedido, em outra requisição.
-- Cada alteração de filho marca o pedido para a próxima leitura remota.
create function openpdv.touch_order_from_child() returns trigger
language plpgsql set search_path = '' as $$
begin
  update openpdv.orders
  set updated_at = clock_timestamp()
  where id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  return null;
end;
$$;

create trigger touch_order_from_history
after insert or update or delete on openpdv.order_status_history for each row
execute function openpdv.touch_order_from_child();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'openpdv' and tablename = 'orders') then
    alter publication supabase_realtime add table openpdv.orders;
  end if;
end $$;
