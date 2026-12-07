-- OpenPDV: schema próprio (openpdv). Não altera objetos de outros schemas.
create schema if not exists openpdv;

create table if not exists openpdv.stores (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid(), name text not null,
  slug text not null unique, active boolean not null default true, delivery_minutes integer not null default 50,
  pickup_minutes integer not null default 20, theme text not null default 'normal' check (theme in ('normal','dark','brand')),
  settings jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists openpdv.orders (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references openpdv.stores(id) on delete cascade,
  local_id bigint, number bigint not null, business_day date not null default current_date, channel text not null,
  external_source text, external_order_id text, status text not null default 'production', customer jsonb not null default '{}'::jsonb,
  delivery jsonb not null default '{}'::jsonb, items_total integer not null default 0, delivery_fee integer not null default 0,
  service_fee integer not null default 0, discount integer not null default 0, increase integer not null default 0,
  total integer not null default 0, paid integer not null default 0, payment_status text not null default 'pending',
  notes text not null default '', scheduled_for timestamptz, accepted_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (store_id, external_source, external_order_id)
);

create table if not exists openpdv.order_items (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references openpdv.orders(id) on delete cascade,
  product_id text, name text not null, variation text, quantity numeric(10,3) not null default 1,
  unit_price integer not null default 0, options jsonb not null default '[]'::jsonb, notes text not null default '', sort_order integer not null default 0
);

create table if not exists openpdv.payments (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references openpdv.orders(id) on delete cascade,
  method text not null, provider text, provider_payment_id text, amount integer not null, status text not null default 'pending',
  metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists openpdv.couriers (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, phone text, vehicle text, plate text, payment_type text, delivery_value integer not null default 0,
  is_default boolean not null default false, active boolean not null default true, created_at timestamptz not null default now()
);

create table if not exists openpdv.routes (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references openpdv.stores(id) on delete cascade,
  courier_id uuid references openpdv.couriers(id), status text not null default 'planned',
  started_at timestamptz, finished_at timestamptz, created_at timestamptz not null default now()
);

create table if not exists openpdv.route_stops (
  id uuid primary key default gen_random_uuid(), route_id uuid not null references openpdv.routes(id) on delete cascade,
  order_id uuid not null references openpdv.orders(id), stop_order integer not null, status text not null default 'pending',
  latitude double precision, longitude double precision, arrived_at timestamptz, delivered_at timestamptz, unique(route_id, stop_order)
);

create table if not exists openpdv.courier_locations (
  id bigint generated always as identity primary key, courier_id uuid not null references openpdv.couriers(id) on delete cascade,
  route_id uuid references openpdv.routes(id) on delete set null, latitude double precision not null, longitude double precision not null,
  accuracy_m integer, captured_at timestamptz not null default now()
);
create index if not exists courier_locations_recent_idx on openpdv.courier_locations(courier_id, captured_at desc);

create table if not exists openpdv.print_jobs (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references openpdv.stores(id) on delete cascade,
  order_id uuid references openpdv.orders(id) on delete cascade, destination text not null, layout_key text not null,
  payload jsonb not null, status text not null default 'queued', attempts integer not null default 0,
  error text, created_at timestamptz not null default now(), printed_at timestamptz
);

create table if not exists openpdv.integration_events (
  id uuid primary key default gen_random_uuid(), store_id uuid references openpdv.stores(id) on delete cascade,
  provider text not null, external_id text not null, event_type text not null, payload jsonb not null,
  status text not null default 'received', received_at timestamptz not null default now(), processed_at timestamptz,
  unique(provider, external_id, event_type)
);

create or replace function openpdv.can_access_store(target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from openpdv.stores s where s.id = target and s.owner_id = auth.uid());
$$;

alter table openpdv.stores enable row level security;
alter table openpdv.orders enable row level security;
alter table openpdv.order_items enable row level security;
alter table openpdv.payments enable row level security;
alter table openpdv.couriers enable row level security;
alter table openpdv.routes enable row level security;
alter table openpdv.route_stops enable row level security;
alter table openpdv.courier_locations enable row level security;
alter table openpdv.print_jobs enable row level security;
alter table openpdv.integration_events enable row level security;

create policy stores_owner_all on openpdv.stores for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy orders_store_all on openpdv.orders for all to authenticated using (openpdv.can_access_store(store_id)) with check (openpdv.can_access_store(store_id));
create policy couriers_store_all on openpdv.couriers for all to authenticated using (openpdv.can_access_store(store_id)) with check (openpdv.can_access_store(store_id));
create policy routes_store_all on openpdv.routes for all to authenticated using (openpdv.can_access_store(store_id)) with check (openpdv.can_access_store(store_id));
create policy print_jobs_store_all on openpdv.print_jobs for all to authenticated using (openpdv.can_access_store(store_id)) with check (openpdv.can_access_store(store_id));
create policy integration_events_store_all on openpdv.integration_events for all to authenticated using (store_id is null or openpdv.can_access_store(store_id)) with check (store_id is null or openpdv.can_access_store(store_id));
create policy order_items_parent_all on openpdv.order_items for all to authenticated using (exists(select 1 from openpdv.orders o where o.id = order_id and openpdv.can_access_store(o.store_id))) with check (exists(select 1 from openpdv.orders o where o.id = order_id and openpdv.can_access_store(o.store_id)));
create policy payments_parent_all on openpdv.payments for all to authenticated using (exists(select 1 from openpdv.orders o where o.id = order_id and openpdv.can_access_store(o.store_id))) with check (exists(select 1 from openpdv.orders o where o.id = order_id and openpdv.can_access_store(o.store_id)));
create policy route_stops_parent_all on openpdv.route_stops for all to authenticated using (exists(select 1 from openpdv.routes r where r.id = route_id and openpdv.can_access_store(r.store_id))) with check (exists(select 1 from openpdv.routes r where r.id = route_id and openpdv.can_access_store(r.store_id)));
create policy locations_parent_all on openpdv.courier_locations for all to authenticated using (exists(select 1 from openpdv.couriers c where c.id = courier_id and openpdv.can_access_store(c.store_id))) with check (exists(select 1 from openpdv.couriers c where c.id = courier_id and openpdv.can_access_store(c.store_id)));

grant usage on schema openpdv to authenticated, service_role;
grant select, insert, update, delete on all tables in schema openpdv to authenticated, service_role;
grant usage, select on all sequences in schema openpdv to authenticated, service_role;
