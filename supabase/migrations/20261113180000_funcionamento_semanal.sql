-- Grade semanal do funcionamento normal. Mantém compatibilidade: lojas sem a
-- configuração continuam abertas enquanto o controle manual estiver ligado.

create or replace function openpdv.store_is_open(p_settings jsonb, p_at timestamptz default now()) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  manual_open boolean := true;
  hours jsonb;
  rule jsonb;
  local_at timestamp := p_at at time zone 'America/Sao_Paulo';
  starts_at time;
  ends_at time;
begin
  begin manual_open := coalesce((p_settings #>> '{store,open}')::boolean, true); exception when others then manual_open := false; end;
  if not manual_open then return false; end if;
  hours := p_settings #> '{store,opening_hours}';
  if hours is null or jsonb_typeof(hours) <> 'object' then return true; end if;
  rule := hours -> extract(dow from local_at)::int::text;
  if rule is null or not coalesce((rule->>'enabled')::boolean, false) then return false; end if;
  begin
    starts_at := (rule->>'start')::time;
    ends_at := (rule->>'end')::time;
  exception when others then
    return false;
  end;
  if starts_at = ends_at then return false; end if;
  if starts_at < ends_at then return local_at::time >= starts_at and local_at::time <= ends_at; end if;
  return local_at::time >= starts_at or local_at::time <= ends_at;
end $$;

revoke all on function openpdv.store_is_open(jsonb,timestamptz) from public, anon, authenticated;

do $mig$
declare definition text; patched text;
begin
  select pg_get_functiondef('openpdv.public_menu(text)'::regprocedure) into definition;
  patched := regexp_replace(
    definition,
    $$'open', coalesce\(\(s\.settings\s*#>> '\{store,open\}'\)::boolean, true\)$$,
    $$'open', openpdv.store_is_open(s.settings, now()), 'manual_open', coalesce((s.settings #>> '{store,open}')::boolean, true), 'opening_hours', coalesce(s.settings #> '{store,opening_hours}', '{}'::jsonb)$$
  );
  if patched = definition then raise exception 'public_menu open patch did not match'; end if;
  execute patched;

  select pg_get_functiondef('openpdv.place_public_order(text,jsonb)'::regprocedure) into definition;
  patched := regexp_replace(
    definition,
    $$elsif not coalesce\(\(s\.settings\s*#>> '\{store,open\}'\)::boolean, true\) then$$,
    $$elsif not openpdv.store_is_open(s.settings, now()) then$$
  );
  if patched = definition then raise exception 'place_public_order open patch did not match'; end if;
  execute patched;
end $mig$;

-- Preserva o comportamento atual até a loja salvar sua própria grade.
update openpdv.stores
set settings = jsonb_set(
  coalesce(settings, '{}'::jsonb),
  '{store,opening_hours}',
  '{"0":{"enabled":true,"start":"00:00","end":"23:59"},"1":{"enabled":true,"start":"00:00","end":"23:59"},"2":{"enabled":true,"start":"00:00","end":"23:59"},"3":{"enabled":true,"start":"00:00","end":"23:59"},"4":{"enabled":true,"start":"00:00","end":"23:59"},"5":{"enabled":true,"start":"00:00","end":"23:59"},"6":{"enabled":true,"start":"00:00","end":"23:59"}}'::jsonb,
  true
)
where settings #> '{store,opening_hours}' is null;
