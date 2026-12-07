-- OpenPDV, parte 2: configuração, cardápio, clientes, caixa e LGPD.
-- Só mexe no schema openpdv. Não toca em nenhum outro schema.

alter table openpdv.stores
  add column if not exists retention_months integer not null default 24 check (retention_months between 1 and 120),
  add column if not exists privacy_notice_url text;

-- ===== Configuração da loja =====
create table if not exists openpdv.order_statuses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, sort_order integer not null default 0,
  kind text not null check (kind in ('scheduled','production','waiting','indelivery','done','cancel')),
  limit_minutes integer not null default 0 check (limit_minutes >= 0),
  sound boolean not null default false, created_at timestamptz not null default now()
);
create table if not exists openpdv.payment_types (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, allows_change boolean not null default false, on_the_arm boolean not null default false,
  enabled boolean not null default true, sort_order integer not null default 0, created_at timestamptz not null default now()
);
create table if not exists openpdv.cancel_reasons (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, created_at timestamptz not null default now()
);
create table if not exists openpdv.delivery_districts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, fee integer not null default 0 check (fee >= 0), courier_value integer not null default 0 check (courier_value >= 0),
  enabled boolean not null default true, created_at timestamptz not null default now()
);

-- ===== Cardápio (valores em centavos) =====
create table if not exists openpdv.menu_categories (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, sort_order integer not null default 0, enabled boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists openpdv.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  category_id uuid references openpdv.menu_categories(id) on delete set null,
  name text not null, description text not null default '', image_path text, sort_order integer not null default 0,
  enabled boolean not null default true, available_delivery boolean not null default true,
  available_counter boolean not null default true, available_table boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists openpdv.product_variations (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references openpdv.products(id) on delete cascade,
  name text not null, price integer not null check (price >= 0), sort_order integer not null default 0, enabled boolean not null default true
);
create table if not exists openpdv.option_groups (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, min_choices integer not null default 0 check (min_choices >= 0),
  max_choices integer not null default 1 check (max_choices >= 1), calc_method text not null default 'sum',
  created_at timestamptz not null default now(), check (min_choices <= max_choices)
);
create table if not exists openpdv.option_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references openpdv.option_groups(id) on delete cascade,
  name text not null, extra_price integer not null default 0 check (extra_price >= 0), sort_order integer not null default 0, enabled boolean not null default true
);
create table if not exists openpdv.product_option_groups (
  product_id uuid not null references openpdv.products(id) on delete cascade,
  group_id uuid not null references openpdv.option_groups(id) on delete cascade,
  sort_order integer not null default 0, primary key (product_id, group_id)
);

-- ===== Clientes e LGPD =====
create table if not exists openpdv.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  name text not null, email text, cpf text, birth_date date, notes text not null default '', -- cpf só se for emitir nota
  credit_limit integer not null default 0 check (credit_limit >= 0), balance integer not null default 0,
  source text not null default 'balcao', erased_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (id, store_id)
);
create table if not exists openpdv.customer_phones (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, customer_id uuid not null, phone text not null,
  foreign key (customer_id, store_id) references openpdv.customers(id, store_id) on delete cascade,
  unique (store_id, phone)
);
create table if not exists openpdv.customer_addresses (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, customer_id uuid not null,
  street text not null default '', number text not null default '', complement text not null default '', reference text not null default '',
  district_id uuid references openpdv.delivery_districts(id) on delete set null, is_default boolean not null default false,
  foreign key (customer_id, store_id) references openpdv.customers(id, store_id) on delete cascade
);
-- Histórico de consentimento: só insere e lê (nunca edita), para provar quando e como foi dado ou retirado.
create table if not exists openpdv.customer_consents (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, customer_id uuid not null,
  purpose text not null check (purpose in ('whatsapp_marketing','whatsapp_orders','email_marketing','loyalty')),
  granted boolean not null, source text not null default 'balcao', evidence text,
  recorded_at timestamptz not null default now(), recorded_by uuid default auth.uid(),
  foreign key (customer_id, store_id) references openpdv.customers(id, store_id) on delete cascade
);
create table if not exists openpdv.data_subject_requests (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, customer_id uuid not null,
  kind text not null check (kind in ('access','correction','deletion','portability')),
  status text not null default 'open' check (status in ('open','done','rejected')),
  opened_at timestamptz not null default now(), closed_at timestamptz, notes text not null default '',
  foreign key (customer_id, store_id) references openpdv.customers(id, store_id) on delete cascade
);

-- ===== Caixa =====
create table if not exists openpdv.cashiers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  opened_at timestamptz not null default now(), closed_at timestamptz, opening_amount integer not null default 0 check (opening_amount >= 0),
  expected_cash integer, counted_cash integer, opened_by uuid default auth.uid(), notes text not null default ''
);
create table if not exists openpdv.cashier_movements (
  id uuid primary key default gen_random_uuid(),
  cashier_id uuid not null references openpdv.cashiers(id) on delete cascade,
  kind text not null check (kind in ('sangria','reforco')), amount integer not null check (amount > 0),
  note text not null default '', created_at timestamptz not null default now()
);

-- ===== Ligações com os pedidos =====
alter table openpdv.orders
  add column if not exists customer_id uuid references openpdv.customers(id) on delete set null,
  add column if not exists cashier_id uuid references openpdv.cashiers(id) on delete set null,
  add column if not exists courier_id uuid references openpdv.couriers(id) on delete set null,
  add column if not exists cancel_reason text;
create table if not exists openpdv.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references openpdv.orders(id) on delete cascade,
  status text not null, entered_at timestamptz not null default now(), duration_seconds integer,
  changed_by uuid default auth.uid()
);

-- ===== Índices nas chaves estrangeiras =====
create index if not exists order_statuses_store_idx on openpdv.order_statuses(store_id);
create index if not exists payment_types_store_idx on openpdv.payment_types(store_id);
create index if not exists cancel_reasons_store_idx on openpdv.cancel_reasons(store_id);
create index if not exists delivery_districts_store_idx on openpdv.delivery_districts(store_id);
create index if not exists menu_categories_store_idx on openpdv.menu_categories(store_id);
create index if not exists products_store_idx on openpdv.products(store_id);
create index if not exists products_category_idx on openpdv.products(category_id);
create index if not exists product_variations_product_idx on openpdv.product_variations(product_id);
create index if not exists option_groups_store_idx on openpdv.option_groups(store_id);
create index if not exists option_items_group_idx on openpdv.option_items(group_id);
create index if not exists product_option_groups_group_idx on openpdv.product_option_groups(group_id);
create index if not exists customers_store_idx on openpdv.customers(store_id);
create index if not exists customer_phones_customer_idx on openpdv.customer_phones(customer_id, store_id);
create index if not exists customer_addresses_customer_idx on openpdv.customer_addresses(customer_id, store_id);
create index if not exists customer_addresses_district_idx on openpdv.customer_addresses(district_id);
create index if not exists customer_consents_customer_idx on openpdv.customer_consents(customer_id, store_id);
create index if not exists data_subject_requests_customer_idx on openpdv.data_subject_requests(customer_id, store_id);
create index if not exists cashiers_store_idx on openpdv.cashiers(store_id, opened_at desc);
create index if not exists cashier_movements_cashier_idx on openpdv.cashier_movements(cashier_id);
create index if not exists orders_customer_idx on openpdv.orders(customer_id);
create index if not exists orders_cashier_idx on openpdv.orders(cashier_id);
create index if not exists orders_courier_idx on openpdv.orders(courier_id);
create index if not exists orders_store_day_idx on openpdv.orders(store_id, business_day desc);
create index if not exists order_status_history_order_idx on openpdv.order_status_history(order_id);

-- ===== Segurança por linha =====
do $$
declare t text;
begin
  foreach t in array array['order_statuses','payment_types','cancel_reasons','delivery_districts','menu_categories','products',
                           'option_groups','customers','customer_phones','customer_addresses','data_subject_requests','cashiers'] loop
    execute format('alter table openpdv.%I enable row level security', t);
    execute format('create policy %I on openpdv.%I for all to authenticated using (openpdv.can_access_store(store_id)) with check (openpdv.can_access_store(store_id))', t || '_store_all', t);
  end loop;
end $$;

alter table openpdv.customer_consents enable row level security;
create policy customer_consents_select on openpdv.customer_consents for select to authenticated using (openpdv.can_access_store(store_id));
create policy customer_consents_insert on openpdv.customer_consents for insert to authenticated with check (openpdv.can_access_store(store_id));

alter table openpdv.product_variations enable row level security;
create policy product_variations_parent_all on openpdv.product_variations for all to authenticated
  using (exists(select 1 from openpdv.products p where p.id = product_id and openpdv.can_access_store(p.store_id)))
  with check (exists(select 1 from openpdv.products p where p.id = product_id and openpdv.can_access_store(p.store_id)));
alter table openpdv.product_option_groups enable row level security;
create policy product_option_groups_parent_all on openpdv.product_option_groups for all to authenticated
  using (exists(select 1 from openpdv.products p where p.id = product_id and openpdv.can_access_store(p.store_id)))
  with check (exists(select 1 from openpdv.products p where p.id = product_id and openpdv.can_access_store(p.store_id)));
alter table openpdv.option_items enable row level security;
create policy option_items_parent_all on openpdv.option_items for all to authenticated
  using (exists(select 1 from openpdv.option_groups g where g.id = group_id and openpdv.can_access_store(g.store_id)))
  with check (exists(select 1 from openpdv.option_groups g where g.id = group_id and openpdv.can_access_store(g.store_id)));
alter table openpdv.cashier_movements enable row level security;
create policy cashier_movements_parent_all on openpdv.cashier_movements for all to authenticated
  using (exists(select 1 from openpdv.cashiers c where c.id = cashier_id and openpdv.can_access_store(c.store_id)))
  with check (exists(select 1 from openpdv.cashiers c where c.id = cashier_id and openpdv.can_access_store(c.store_id)));
alter table openpdv.order_status_history enable row level security;
create policy order_status_history_parent_all on openpdv.order_status_history for all to authenticated
  using (exists(select 1 from openpdv.orders o where o.id = order_id and openpdv.can_access_store(o.store_id)))
  with check (exists(select 1 from openpdv.orders o where o.id = order_id and openpdv.can_access_store(o.store_id)));

-- ===== Funções da LGPD (só para usuário logado dono da loja) =====
create or replace function openpdv.export_customer_data(target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s uuid; result jsonb;
begin
  select store_id into s from openpdv.customers where id = target;
  if s is null or not openpdv.can_access_store(s) then raise exception 'cliente não encontrado' using errcode = '42501'; end if;
  select jsonb_build_object(
    'customer', to_jsonb(c),
    'phones', coalesce((select jsonb_agg(p.phone) from openpdv.customer_phones p where p.customer_id = c.id), '[]'::jsonb),
    'addresses', coalesce((select jsonb_agg(to_jsonb(a)) from openpdv.customer_addresses a where a.customer_id = c.id), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(to_jsonb(k) order by k.recorded_at) from openpdv.customer_consents k where k.customer_id = c.id), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'created_at', o.created_at, 'channel', o.channel, 'status', o.status, 'total', o.total) order by o.created_at)
                        from openpdv.orders o where o.customer_id = c.id), '[]'::jsonb),
    'exported_at', now()) into result
  from openpdv.customers c where c.id = target;
  return result;
end $$;

-- Anonimiza o cliente. Os pedidos ficam (valores e datas) por obrigação fiscal, sem nome, telefone nem endereço.
create or replace function openpdv.erase_customer(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  select store_id into s from openpdv.customers where id = target;
  if s is null or not openpdv.can_access_store(s) then raise exception 'cliente não encontrado' using errcode = '42501'; end if;
  delete from openpdv.customer_phones where customer_id = target;
  delete from openpdv.customer_addresses where customer_id = target;
  update openpdv.orders set customer = '{}'::jsonb, delivery = '{}'::jsonb where customer_id = target;
  update openpdv.customers set name = 'Cliente removido', email = null, cpf = null, birth_date = null, notes = '', erased_at = now(), updated_at = now() where id = target;
  insert into openpdv.customer_consents(store_id, customer_id, purpose, granted, source)
    select s, target, p, false, 'exclusao' from unnest(array['whatsapp_marketing','whatsapp_orders','email_marketing','loyalty']) as p;
end $$;

-- Apaga dados pessoais dos pedidos mais antigos que o prazo de retenção da loja.
create or replace function openpdv.purge_expired_personal_data(target_store uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare months integer; n integer;
begin
  if not openpdv.can_access_store(target_store) then raise exception 'loja não encontrada' using errcode = '42501'; end if;
  select retention_months into months from openpdv.stores where id = target_store;
  with u as (
    update openpdv.orders set customer = '{}'::jsonb, delivery = '{}'::jsonb
    where store_id = target_store and created_at < now() - make_interval(months => months)
      and (customer <> '{}'::jsonb or delivery <> '{}'::jsonb) returning 1)
  select count(*) into n from u;
  return n;
end $$;

revoke all on function openpdv.export_customer_data(uuid), openpdv.erase_customer(uuid), openpdv.purge_expired_personal_data(uuid) from public, anon;
grant execute on function openpdv.export_customer_data(uuid), openpdv.erase_customer(uuid), openpdv.purge_expired_personal_data(uuid) to authenticated;

-- ===== Permissões =====
grant select, insert, update, delete on all tables in schema openpdv to authenticated, service_role;
revoke update, delete on openpdv.customer_consents from authenticated;
grant usage, select on all sequences in schema openpdv to authenticated, service_role;
