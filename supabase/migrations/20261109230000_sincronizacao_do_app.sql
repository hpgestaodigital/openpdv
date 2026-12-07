-- Campos que o app usa e ainda não tinham coluna própria.
-- app_data guarda o que não é coluna, sem perder nada na ida e volta.
alter table openpdv.order_statuses add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.menu_categories add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.products add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.option_groups add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.delivery_districts add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.payment_types add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.customers add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.couriers add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.cashiers add column if not exists app_data jsonb not null default '{}'::jsonb;
alter table openpdv.orders add column if not exists app_data jsonb not null default '{}'::jsonb;

alter table openpdv.orders
  add column if not exists status_id uuid references openpdv.order_statuses(id) on delete set null,
  add column if not exists status_entered_at timestamptz,
  add column if not exists canceled boolean not null default false;
create index if not exists orders_status_idx on openpdv.orders(status_id);

-- Ordem de exibição
alter table openpdv.cancel_reasons add column if not exists sort_order integer not null default 0;
alter table openpdv.customer_phones add column if not exists sort_order integer not null default 0;
