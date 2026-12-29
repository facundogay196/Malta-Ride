-- Deferred. Do not apply with the current release. Depends on the chat/privacy migration.
begin;
create table private.chat_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  endpoint text not null unique check (length(endpoint) between 25 and 2048 and
    endpoint ~ '^https://(fcm[.]googleapis[.]com|web[.]push[.]apple[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[^[:space:]]+$'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_key text not null check (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  registered_at timestamptz not null default now()
);
create index chat_devices_owner on private.chat_devices(owner_id);
revoke all on private.chat_devices from public,anon,authenticated;

create function public.chat_device(p_endpoint text,p_key text default null,p_auth text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_key is null and p_auth is null then
    delete from private.chat_devices where endpoint=p_endpoint and owner_id=auth.uid();
    return;
  end if;
  if not private.is_active_user() then raise insufficient_privilege; end if;
  perform 1 from public.profiles where id=auth.uid() for update;
  insert into private.chat_devices(owner_id,endpoint,p256dh,auth_key)
    values(auth.uid(),p_endpoint,p_key,p_auth)
    on conflict(endpoint) do update set registered_at=now(),
      p256dh=excluded.p256dh,auth_key=excluded.auth_key
    where chat_devices.owner_id=auth.uid();
  if not found then raise exception 'Subscribe again on this device'; end if;
  delete from private.chat_devices where id in (
    select id from private.chat_devices where owner_id=auth.uid()
    order by registered_at desc offset 5
  );
end $$;

-- The webhook only sees opaque IDs. No chat text or device credentials in its event.
create table public.chat_push_jobs (
  id uuid primary key default gen_random_uuid(),
  message_id uuid unique not null references public.messages on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.chat_push_jobs enable row level security;
revoke all on public.chat_push_jobs from public,anon,authenticated;
create index chat_push_age on public.chat_push_jobs(created_at);
create function private.queue_chat_push() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.chat_push_jobs where created_at<now()-interval '5 minutes';
  if exists (
    select from private.open_chats c join private.chat_devices d
      on d.owner_id=case when new.sender_id=c.driver_id then c.passenger_id else c.driver_id end
    where c.booking_id=new.booking_id
  ) then
    insert into public.chat_push_jobs(message_id) values(new.id);
  end if;
  return new;
end $$;
create trigger chat_push after insert on public.messages
for each row execute function private.queue_chat_push();

-- Claim once. Resolve the recipient from the reservation, never from request data.
create function public.claim_chat_push(p_job uuid)
returns table(device_id uuid,endpoint text,p256dh text,auth_key text)
language sql security definer set search_path='' as $$
  with job as (
    delete from public.chat_push_jobs where id=p_job and created_at>now()-interval '5 minutes'
    returning message_id
  )
  select d.id,d.endpoint,d.p256dh,d.auth_key from job
  join public.messages m on m.id=job.message_id and m.read_at is null
  join private.open_chats c on c.booking_id=m.booking_id
  join private.chat_devices d on d.owner_id=
    case when m.sender_id=c.driver_id then c.passenger_id else c.driver_id end;
$$;
create function public.drop_chat_device(p_id uuid) returns void
language sql security definer set search_path='' as $$
  delete from private.chat_devices where id=p_id;
$$;
revoke all on function private.queue_chat_push(), public.claim_chat_push(uuid),
  public.drop_chat_device(uuid), public.chat_device(text,text,text) from public,anon,authenticated;
grant execute on function public.chat_device(text,text,text) to authenticated;
grant execute on function public.claim_chat_push(uuid),public.drop_chat_device(uuid) to service_role;
commit;
