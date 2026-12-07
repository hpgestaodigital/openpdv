-- Permite repetir a mesma opção em grupos "por quantidade" (max_choices maior que o número de opções do grupo):
-- Ex.: combos com 12 unidades de 8 sabores, bebidas, recheios. Em grupos normais continua valendo "cada opção uma vez".
-- Remenda place_public_order por substituição de trechos
-- (cada troca é conferida: se o trecho não existir, a migração falha em vez de ficar pela metade).
do $mig$
declare d text; n text;
begin
  select pg_get_functiondef('openpdv.place_public_order(text,jsonb)'::regprocedure) into d;
  n := regexp_replace(d, '(declare)[ \t]*\n', E'\\1\n  v_distinct int; v_avail int;\n', 'i');
  if n = d then raise exception 'patch 1 nao aplicou'; end if; d := n;
  n := replace(d, $a$if v_count <> coalesce(array_length(v_opts, 1), 0) or (select count(distinct x) from unnest(v_opts) x) <> coalesce(array_length(v_opts, 1), 0) then raise exception 'invalid_options'; end if;$a$,
                  $b$if v_count <> (select count(distinct x) from unnest(v_opts) x) or coalesce(array_length(v_opts, 1), 0) > 400 then raise exception 'invalid_options'; end if;$b$);
  if n = d then raise exception 'patch 2 nao aplicou'; end if; d := n;
  n := replace(d, $a$select count(*) into v_chosen from openpdv.option_items o where o.group_id = g.id and o.id = any (v_opts);
      if v_chosen < g.min_choices or v_chosen > g.max_choices then raise exception 'invalid_options'; end if;$a$,
                  $b$select count(*) into v_chosen from unnest(v_opts) x join openpdv.option_items o on o.id = x and o.group_id = g.id;
      select count(distinct x) into v_distinct from unnest(v_opts) x join openpdv.option_items o on o.id = x and o.group_id = g.id;
      select count(*) into v_avail from openpdv.option_items o where o.group_id = g.id and o.enabled;
      if v_chosen < g.min_choices or v_chosen > g.max_choices then raise exception 'invalid_options'; end if;
      if v_chosen <> v_distinct and g.max_choices <= v_avail then raise exception 'invalid_options'; end if;$b$);
  if n = d then raise exception 'patch 3 nao aplicou'; end if; d := n;
  n := replace(d, $a$for v_opt in select o.name, o.extra_price from openpdv.option_items o where o.group_id = g.id and o.id = any (v_opts) order by o.sort_order loop$a$,
                  $b$for v_opt in select o.name, o.extra_price from unnest(v_opts) x join openpdv.option_items o on o.id = x and o.group_id = g.id order by o.sort_order, o.id loop$b$);
  if n = d then raise exception 'patch 4 nao aplicou'; end if; d := n;
  execute d;
end $mig$;
