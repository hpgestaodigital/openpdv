-- Regras de agendamento do cardápio digital. A configuração fica em
-- stores.settings.store.scheduling para continuar sincronizada pelo PDV/multi-loja.

do $$
declare d text; old text;
begin
  select pg_get_functiondef('openpdv.public_menu(text)'::regprocedure) into d;
  old := d;
  d := replace(d,
    '''privacy_url'', s.privacy_notice_url)',
    '''privacy_url'', s.privacy_notice_url, ''scheduling'', coalesce(s.settings #> ''{store,scheduling}'', ''{"enabled":false,"start":"09:00","end":"21:00","interval_minutes":30,"lead_minutes":60,"advance_days":7,"minimum":0}''::jsonb))');
  if d = old then raise exception 'public_menu scheduling patch did not match'; end if;
  execute d;
end $$;

do $$
declare d text; old text;
begin
  select pg_get_functiondef('openpdv.place_public_order(text,jsonb)'::regprocedure) into d;
  old := d;

  d := replace(d,
    'v_pay uuid; v_pay_name text; v_pay_key text; v_change int := 0; v_cust uuid; v_order uuid := gen_random_uuid(); v_number bigint; v_day date;',
    'v_pay uuid; v_pay_name text; v_pay_key text; v_change int := 0; v_cust uuid; v_order uuid := gen_random_uuid(); v_number bigint; v_day date; v_schedule timestamptz; v_schedule_local timestamp; v_sched jsonb; v_start time; v_end time; v_interval int;');

  d := replace(d,
    'if not coalesce((s.settings #>> ''{store,open}'')::boolean, true) then raise exception ''store_closed''; end if;',
    $patch$
  v_sched := coalesce(s.settings #> '{store,scheduling}', '{"enabled":false,"start":"09:00","end":"21:00","interval_minutes":30,"lead_minutes":60,"advance_days":7,"minimum":0}'::jsonb);
  if nullif(p->>'scheduled_for', '') is not null then
    if not coalesce((v_sched->>'enabled')::boolean, false) then raise exception 'scheduling_disabled'; end if;
    begin v_schedule := (p->>'scheduled_for')::timestamptz; exception when others then raise exception 'invalid_schedule'; end;
    v_schedule_local := v_schedule at time zone 'America/Sao_Paulo';
    v_start := coalesce(nullif(v_sched->>'start', '')::time, '09:00'::time);
    v_end := coalesce(nullif(v_sched->>'end', '')::time, '21:00'::time);
    v_interval := greatest(15, coalesce((v_sched->>'interval_minutes')::int, 30));
    if v_schedule < now() + make_interval(mins => greatest(0, coalesce((v_sched->>'lead_minutes')::int, 60)))
       or v_schedule_local::date < (now() at time zone 'America/Sao_Paulo')::date
       or v_schedule_local::date > (now() at time zone 'America/Sao_Paulo')::date + greatest(1, coalesce((v_sched->>'advance_days')::int, 7))
       or v_schedule_local::time < v_start or v_schedule_local::time > v_end
       or mod((extract(hour from v_schedule_local)::int * 60 + extract(minute from v_schedule_local)::int) - (extract(hour from v_start)::int * 60 + extract(minute from v_start)::int), v_interval) <> 0
    then raise exception 'invalid_schedule'; end if;
  elsif not coalesce((s.settings #>> '{store,open}')::boolean, true) then
    raise exception 'store_closed';
  end if;
$patch$);

  d := replace(d,
    'v_total := v_items_total + v_fee;',
    'v_total := v_items_total + v_fee; if v_schedule is not null and v_items_total < greatest(0, coalesce((v_sched->>''minimum'')::int, 0)) then raise exception ''schedule_minimum''; end if;');

  d := replace(d,
    'where st.store_id = s.id and st.kind = ''production'' order by st.sort_order limit 1;',
    'where st.store_id = s.id and st.kind = case when v_schedule is not null then ''scheduled'' else ''production'' end order by st.sort_order limit 1;');

  d := replace(d,
    'notes, status_id, status_entered_at, canceled, customer_id, app_data)',
    'notes, scheduled_for, status_id, status_entered_at, canceled, customer_id, app_data)');
  d := replace(d,
    'v_items_total, v_fee, 0, 0, 0, v_total, v_total, ''pending'', v_notes, v_status.id, now(), false, v_cust,',
    'v_items_total, v_fee, 0, 0, 0, v_total, v_total, ''pending'', v_notes, v_schedule, v_status.id, now(), false, v_cust,');

  if d = old or position('v_schedule timestamptz' in d) = 0 or position('schedule_minimum' in d) = 0 or position('v_notes, v_schedule, v_status.id' in d) = 0 then
    raise exception 'place_public_order scheduling patch did not match';
  end if;
  execute d;
end $$;

