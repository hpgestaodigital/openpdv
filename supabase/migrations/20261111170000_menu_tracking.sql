-- Exponha apenas identificadores públicos configurados no PDV.
do $$
declare definition text;
begin
  select pg_get_functiondef('openpdv.public_menu(text)'::regprocedure) into definition;
  if strpos(definition, '''store'', jsonb_build_object(') = 0 then
    raise exception 'Formato de public_menu não reconhecido';
  end if;
  execute replace(definition, '''store'', jsonb_build_object(',
    $patch$'store', jsonb_build_object('tracking', jsonb_build_object(
      'pixel', s.settings #>> '{store,tracking,pixel}',
      'gtm', s.settings #>> '{store,tracking,gtm}'), $patch$);
end $$;
