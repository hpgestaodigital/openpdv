-- Fila de webhooks da 99Food. O servidor grava (service role) e o PDV lê pela API do servidor;
-- nenhum acesso direto pelo navegador (RLS ligado, sem políticas).
create table if not exists openpdv.food99_events (
  id bigserial primary key,
  event_type text not null check (char_length(event_type) between 1 and 60),
  order_id text check (order_id ~ '^[0-9]{1,20}$'),
  app_shop_id text,
  event_ts bigint,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  acked_at timestamptz
);

-- A 99Food reenvia o mesmo webhook até receber errno 0: evita duplicar.
create unique index if not exists food99_events_dedupe
  on openpdv.food99_events (event_type, coalesce(order_id, ''), coalesce(event_ts, 0));
create index if not exists food99_events_pending on openpdv.food99_events (id) where acked_at is null;

alter table openpdv.food99_events enable row level security;
revoke all on openpdv.food99_events from anon, authenticated;
grant select, insert, update on openpdv.food99_events to service_role;
grant usage, select on sequence openpdv.food99_events_id_seq to service_role;
