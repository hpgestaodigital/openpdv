-- Caixa de entrada do WhatsApp (WAHA): conversas e mensagens nos dois sentidos.
-- Entrada: o webhook do WAHA grava as mensagens do cliente (e as que a loja mandar pelo celular).
-- Saída: o operador responde pelo PDV; o servidor envia pelo WAHA e grava a resposta aqui.
-- Mensagens nunca criam pedidos sozinhas.

create table if not exists openpdv.whatsapp_conversations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references openpdv.stores(id) on delete cascade,
  chat_id text not null,
  customer_phone text,
  customer_name text,
  status text not null default 'open' check (status in ('open', 'archived')),
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz not null default now(),
  last_message_preview text not null default '',
  last_direction text not null default 'in' check (last_direction in ('in', 'out')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, chat_id)
);

create table if not exists openpdv.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references openpdv.whatsapp_conversations(id) on delete cascade,
  external_message_id text not null,
  direction text not null default 'in' check (direction in ('in', 'out')),
  kind text not null default 'text' check (kind in ('text', 'audio', 'image', 'document', 'other')),
  body text not null default '',
  media_mimetype text,
  status text not null default 'received' check (status in ('received', 'sent', 'failed')),
  sent_by uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (conversation_id, external_message_id)
);

create index if not exists whatsapp_conversations_store_last_idx on openpdv.whatsapp_conversations(store_id, status, last_message_at desc);
create index if not exists whatsapp_messages_conversation_time_idx on openpdv.whatsapp_messages(conversation_id, occurred_at);

alter table openpdv.whatsapp_conversations enable row level security;
alter table openpdv.whatsapp_messages enable row level security;

-- o operador lê as conversas da própria loja, marca como lida e arquiva; mensagens só o servidor grava
drop policy if exists whatsapp_conversations_select on openpdv.whatsapp_conversations;
create policy whatsapp_conversations_select on openpdv.whatsapp_conversations for select to authenticated using (openpdv.can_access_store(store_id));
drop policy if exists whatsapp_conversations_update on openpdv.whatsapp_conversations;
create policy whatsapp_conversations_update on openpdv.whatsapp_conversations for update to authenticated
  using (openpdv.can_access_store(store_id)) with check (openpdv.can_access_store(store_id));
drop policy if exists whatsapp_messages_select on openpdv.whatsapp_messages;
create policy whatsapp_messages_select on openpdv.whatsapp_messages for select to authenticated
  using (exists (select 1 from openpdv.whatsapp_conversations c where c.id = conversation_id and openpdv.can_access_store(c.store_id)));

grant select on openpdv.whatsapp_conversations, openpdv.whatsapp_messages to authenticated;
grant update (status, unread_count, customer_name) on openpdv.whatsapp_conversations to authenticated;
grant select, insert, update, delete on openpdv.whatsapp_conversations, openpdv.whatsapp_messages to service_role;

-- Gravação idempotente (o WAHA pode repetir o mesmo evento). Só o servidor (service_role) executa.
create or replace function openpdv.ingest_whatsapp_message(
  p_store_slug text, p_chat_id text, p_phone text, p_name text, p_external_id text, p_direction text,
  p_kind text, p_body text, p_media_mimetype text, p_occurred_at timestamptz, p_status text default null, p_sent_by uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid; v_conversation uuid; v_message uuid; v_inserted boolean := false;
  v_direction text := case when p_direction = 'out' then 'out' else 'in' end;
  v_kind text := case when p_kind in ('text', 'audio', 'image', 'document') then p_kind else 'other' end;
  v_preview text := left(coalesce(nullif(btrim(p_body), ''), case v_kind when 'audio' then '[áudio]' when 'image' then '[imagem]' when 'document' then '[arquivo]' else '[mídia]' end), 240);
  v_at timestamptz := coalesce(p_occurred_at, now());
begin
  select id into v_store from openpdv.stores where slug = lower(btrim(p_store_slug)) limit 1;
  if v_store is null then raise exception 'store_not_found'; end if;
  if coalesce(p_chat_id, '') = '' or length(p_chat_id) > 180 or coalesce(p_external_id, '') = '' or length(p_external_id) > 240 then
    raise exception 'invalid_whatsapp_message';
  end if;

  insert into openpdv.whatsapp_conversations (store_id, chat_id, customer_phone, customer_name, last_message_at, last_message_preview, last_direction)
  values (v_store, p_chat_id, nullif(p_phone, ''), nullif(left(btrim(coalesce(p_name, '')), 120), ''), v_at, v_preview, v_direction)
  on conflict (store_id, chat_id) do update set
    customer_phone = coalesce(excluded.customer_phone, openpdv.whatsapp_conversations.customer_phone),
    customer_name = coalesce(openpdv.whatsapp_conversations.customer_name, excluded.customer_name),
    updated_at = now()
  returning id into v_conversation;

  insert into openpdv.whatsapp_messages (conversation_id, external_message_id, direction, kind, body, media_mimetype, status, sent_by, occurred_at)
  values (v_conversation, p_external_id, v_direction, v_kind, left(coalesce(p_body, ''), 4000), nullif(p_media_mimetype, ''),
          coalesce(p_status, case when v_direction = 'out' then 'sent' else 'received' end), p_sent_by, v_at)
  on conflict (conversation_id, external_message_id) do nothing
  returning id into v_message;

  v_inserted := v_message is not null;
  if v_inserted then
    update openpdv.whatsapp_conversations set
      last_message_at = greatest(last_message_at, v_at),
      last_message_preview = case when v_at >= last_message_at then v_preview else last_message_preview end,
      last_direction = case when v_at >= last_message_at then v_direction else last_direction end,
      -- mensagem do cliente: soma não lida e reabre a conversa; resposta da loja: zera
      unread_count = case when v_direction = 'in' then unread_count + 1 else 0 end,
      status = case when v_direction = 'in' then 'open' else status end,
      updated_at = now()
    where id = v_conversation;
  else
    select id into v_message from openpdv.whatsapp_messages where conversation_id = v_conversation and external_message_id = p_external_id;
  end if;
  return jsonb_build_object('conversation_id', v_conversation, 'message_id', v_message, 'inserted', v_inserted);
end $$;

revoke all on function openpdv.ingest_whatsapp_message(text, text, text, text, text, text, text, text, text, timestamptz, text, uuid) from public, anon, authenticated;
grant execute on function openpdv.ingest_whatsapp_message(text, text, text, text, text, text, text, text, text, timestamptz, text, uuid) to service_role;

-- tempo real: a lista de conversas do PDV atualiza sozinha quando chega mensagem
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'openpdv' and tablename = 'whatsapp_conversations') then
    alter publication supabase_realtime add table openpdv.whatsapp_conversations;
  end if;
end $$;
