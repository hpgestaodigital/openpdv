-- Todo pedido precisa entrar em uma coluna do Kanban, inclusive quando for
-- criado por integrações ou rotinas administrativas fora do catálogo.
create or replace function openpdv.ensure_order_initial_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  desired_kind text;
begin
  if new.status_id is null then
    desired_kind := case
      when new.scheduled_for is not null then 'scheduled'
      when new.status in ('scheduled', 'production', 'waiting', 'indelivery', 'done', 'cancel') then new.status
      else 'production'
    end;

    select s.id into new.status_id
      from openpdv.order_statuses s
     where s.store_id = new.store_id and s.kind = desired_kind
     order by s.sort_order, s.id
     limit 1;

    if new.status_id is null then
      select s.id into new.status_id
        from openpdv.order_statuses s
       where s.store_id = new.store_id
       order by (s.kind = 'production') desc, s.sort_order, s.id
       limit 1;
    end if;
  end if;

  new.status_entered_at := coalesce(new.status_entered_at, new.created_at, now());
  return new;
end;
$$;

revoke all on function openpdv.ensure_order_initial_status() from public, anon, authenticated;

drop trigger if exists ensure_order_initial_status on openpdv.orders;
create trigger ensure_order_initial_status
before insert or update of store_id, status, status_id, scheduled_for, status_entered_at
on openpdv.orders
for each row
when (new.status_id is null or new.status_entered_at is null)
execute function openpdv.ensure_order_initial_status();

update openpdv.orders o
   set status_id = coalesce(
         o.status_id,
         (select s.id
            from openpdv.order_statuses s
           where s.store_id = o.store_id
           order by (s.kind = case when o.scheduled_for is not null then 'scheduled' else 'production' end) desc,
                    s.sort_order,
                    s.id
           limit 1)
       ),
       status_entered_at = coalesce(o.status_entered_at, o.created_at, now())
 where o.status_id is null or o.status_entered_at is null;
