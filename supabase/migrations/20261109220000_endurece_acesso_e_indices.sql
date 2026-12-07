-- Endurece o acesso e completa os índices.

-- A função que as políticas usam só precisa rodar para usuário logado; o anônimo não deve poder chamá-la.
revoke all on function openpdv.can_access_store(uuid) from public, anon;
grant execute on function openpdv.can_access_store(uuid) to authenticated, service_role;

-- Política de lojas: avalia o usuário uma vez por consulta, não por linha.
drop policy if exists stores_owner_all on openpdv.stores;
create policy stores_owner_all on openpdv.stores for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- Índices que faltavam nas tabelas da primeira migração.
create index if not exists couriers_store_idx on openpdv.couriers(store_id);
create index if not exists courier_locations_route_idx on openpdv.courier_locations(route_id);
create index if not exists integration_events_store_idx on openpdv.integration_events(store_id);
create index if not exists order_items_order_idx on openpdv.order_items(order_id);
create index if not exists payments_order_idx on openpdv.payments(order_id);
create index if not exists print_jobs_order_idx on openpdv.print_jobs(order_id);
create index if not exists print_jobs_store_idx on openpdv.print_jobs(store_id);
create index if not exists route_stops_order_idx on openpdv.route_stops(order_id);
create index if not exists routes_courier_idx on openpdv.routes(courier_id);
create index if not exists routes_store_idx on openpdv.routes(store_id);
