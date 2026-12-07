-- Todo grupo com max_choices > 1 aceita repetir a mesma opção.
-- Ex.: num grupo "escolha de 1 a 3 itens", o cliente pode pedir 3x o mesmo item.
do $mig$
declare d text; n text;
begin
  select pg_get_functiondef('openpdv.place_public_order(text,jsonb)'::regprocedure) into d;
  n := replace(d,
    $a$if v_chosen <> v_distinct and g.max_choices <= v_avail then raise exception 'invalid_options'; end if;$a$,
    $b$-- IDs repetidos representam quantidade; o total continua limitado por min_choices/max_choices.$b$);
  if n = d then raise exception 'regra de quantidade esperada nao foi encontrada'; end if;
  execute n;
end $mig$;
