-- Malta Ride | Chat y privacidad (reúne 05 y 07). No activa avisos al teléfono.
-- Ejecutar TODO una sola vez en SQL Editor sobre la versión 04.
-- El primer control cancela la transacción si la base no está en la versión esperada.
begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;
do $$
begin
 if to_regprocedure('public.chat_inbox()') is not null or
    to_regprocedure('public.account_access()') is not null or
    to_regprocedure('public.my_rides()') is not null then
   raise exception 'Ya hay cambios de chat o privacidad. Verificá el estado antes de continuar.';
 end if;
 if to_regprocedure('public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean)') is null or
   position('10 seconds' in pg_get_functiondef('public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean)'::regprocedure))=0 then
   raise exception 'Falta la actualización GPS 04.';
 end if;
end $$;

-- Only scores from the exact driver/passenger pair on a completed booking.
-- Reviewer IDs and comments are never part of the client representation.
create function private.completed_pair(p_booking uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select private.is_active_user() and exists(
   select from public.bookings b join public.lifts l on l.id=b.lift_id
   where b.id=p_booking and b.status in ('completed','archived') and l.status='completed'
     and auth.uid() in (l.driver_id,b.passenger_id)
 );
$$;
revoke all on function private.completed_pair(uuid) from public,anon;
grant execute on function private.completed_pair(uuid) to authenticated;
alter policy ratings_select on public.ratings using (
  ((select auth.uid())=reviewer_id or (select auth.uid())=reviewed_user_id)
  and private.completed_pair(booking_id)
);
revoke select on public.ratings from public,anon,authenticated;
grant select (booking_id,role,stars) on public.ratings to authenticated;

-- Every driver score contributes to this breakdown, with no identifiable rows.
create function public.driver_reputation(p_lift uuid)
returns table (average_stars numeric, rating_count bigint, stars_5_to_1 bigint[])
language sql stable security definer set search_path='' as $$
  select round(avg(r.stars),1), count(r.id),array[
    count(*) filter(where r.stars=5), count(*) filter(where r.stars=4),
    count(*) filter(where r.stars=3), count(*) filter(where r.stars=2),
    count(*) filter(where r.stars=1)]
  from public.lifts l join public.profiles d on d.id=l.driver_id and d.status='active'
  left join public.ratings r
    on r.reviewed_user_id=l.driver_id and r.role='driver'
    and exists(select from public.bookings b join public.lifts previous on previous.id=b.lift_id
      where b.id=r.booking_id and b.passenger_id=r.reviewer_id and previous.driver_id=l.driver_id
        and previous.status='completed' and b.status in ('completed','archived'))
  where l.id=p_lift and private.is_active_user()
    and ((l.status='published' and l.departure_at>now())
      or l.driver_id=auth.uid() or exists(select from public.bookings mine where mine.lift_id=l.id
        and mine.passenger_id=auth.uid() and mine.status in ('accepted','completed','archived')))
  group by l.id;
$$;

-- An open conversation is a pair, never the entire lift.
create view private.open_chats as
  select b.id booking_id, b.passenger_id, l.driver_id, l.id lift_id,
         l.departure_at, l.origin_id, l.destination_id,
         d.display_name driver_name, p.display_name passenger_name
  from public.bookings b join public.lifts l on l.id=b.lift_id
  join public.profiles d on d.id=l.driver_id and d.status='active'
  join public.profiles p on p.id=b.passenger_id and p.status='active'
  where b.passenger_id<>l.driver_id and (
    (b.status='pending' and l.status='published' and l.departure_at>now())
    or (b.status='accepted' and (
      (l.status='published' and l.departure_at+interval '15 minutes'>now())
      or (l.status='in_progress' and coalesce(l.started_at,l.departure_at)+interval '6 hours'>now())
    ))
  );
revoke all on private.open_chats from public,anon,authenticated;

-- Close the old direct API including its original per-column INSERT grants.
drop policy messages_insert on public.messages;
drop policy messages_select on public.messages;
revoke all on public.messages from public,anon,authenticated;
revoke insert(booking_id,sender_id,body) on public.messages from public,anon,authenticated;
alter table public.messages
  add column seq bigint generated always as identity,
  add column read_at timestamptz,
  add column client_ref uuid,
  add constraint message_retry unique (booking_id,sender_id,client_ref);
create unique index messages_page on public.messages(booking_id,seq);
create index messages_unseen on public.messages(booking_id,sender_id) where read_at is null;
create index messages_recent on public.messages(sender_id,created_at);

-- A conservative Latin-text allowlist excludes digits even if sent individually,
-- invisible separators, encoded links, markup and attachments.
create function private.chat_text_allowed(t text)
returns boolean language sql immutable strict set search_path='' as $$
  with words as (
    select lower(translate(normalize(t, NFKC),'ĦĠĊŻ','ħġċż')) as value
  ), flat as (
    select value, regexp_replace(value collate "C",'[^a-zà-öø-ÿċġħż]','','g') as letters from words
  )
  select char_length(t) between 1 and 2000
    and (t collate "C") !~ '[^a-zA-ZÀ-ÖØ-öø-ÿĊċĠġĦħŻż .,!?''’–—-]'
    and letters <> ''
    and value !~ '[[:alpha:]][.][[:alpha:]]'
    and value !~* '\m(https?|www|whatsapp|telegram|tel)\M'
    and value !~* ('\m'||digits||'\M')
    and letters !~ ('^'||digits||'$')
    and letters !~ (digits||'{2}')
    and value !~* '\m(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\M'
  from flat cross join (values ('(zero|one|two|three|four|five|six|seven|eight|nine|oh|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|due|tre|quattro|cinque|sei|sette|otto|nove|żero|wieħed|tnejn|tlieta|erbgħa|ħamsa|sitta|sebgħa|tmienja|disgħa)')) as dictionary(digits);
$$;

create function public.chat_inbox()
returns table (booking_id uuid, peer text, peer_role text, origin_id uuid,
  destination_id uuid, departure_at timestamptz, unread bigint)
language sql stable security definer set search_path='' as $$
  select c.booking_id,
    case when c.driver_id=auth.uid() then c.passenger_name else c.driver_name end,
    case when c.driver_id=auth.uid() then 'Passenger' else 'Driver' end,
    c.origin_id,c.destination_id,c.departure_at,
    (select count(*) from public.messages m where m.booking_id=c.booking_id
      and m.sender_id<>auth.uid() and m.read_at is null)
  from private.open_chats c where auth.uid() in (c.passenger_id,c.driver_id)
  order by 7 desc,c.departure_at;
$$;

create function public.chat_page(p_booking uuid,p_before bigint default null)
returns table (id uuid, seq bigint, body text, sent_at timestamptz, mine boolean, unread boolean)
language sql stable security definer set search_path='' as $$
  select m.id,m.seq,
    case when m.client_ref is not null or private.chat_text_allowed(m.body)
      then m.body else '[Message hidden]' end,
    m.created_at,m.sender_id=auth.uid(),
    m.sender_id<>auth.uid() and m.read_at is null
  from private.open_chats c join public.messages m on c.booking_id=m.booking_id
  where c.booking_id=p_booking and auth.uid() in (c.passenger_id,c.driver_id)
    and (p_before is null or m.seq<p_before)
  order by m.seq desc limit 50;
$$;

create function public.chat_send(p_booking uuid,p_text text,p_ref uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid();
  result uuid;
  clean text:=btrim(normalize(p_text,NFC));
begin
  if p_ref is null or not coalesce(private.chat_text_allowed(clean),false) then
    raise exception 'Text only. No numbers, phone details or links.' using errcode='22023';
  end if;
  -- Serialize against booking decisions and ride closure. Recheck after waiting.
  perform 1 from public.lifts l join public.bookings b on b.lift_id=l.id
    where b.id=p_booking and u in (l.driver_id,b.passenger_id) for share of l;
  if not found then raise exception 'Chat unavailable' using errcode='42501'; end if;
  perform 1 from public.bookings where id=p_booking for update;
  -- Serialize the per-sender limit even across different active conversations.
  perform 1 from public.profiles where id=u for no key update;
  if not exists(select from private.open_chats where booking_id=p_booking
                and u in (passenger_id,driver_id)) then
    raise exception 'Chat unavailable' using errcode='42501';
  end if;
  select id into result from public.messages
    where booking_id=p_booking and sender_id=u and client_ref=p_ref;
  if found then return result; end if;
  if (select count(*) from public.messages where sender_id=u
      and created_at>now()-interval '1 minute')>=30 then
    raise exception 'Wait a moment before sending another message.' using errcode='P0001';
  end if;
  insert into public.messages(booking_id,sender_id,body,client_ref)
    values(p_booking,u,clean,p_ref) returning id into result;
  return result;
end $$;

-- Only the recipient can mark incoming messages actually displayed on this device.
create function public.chat_mark(p_booking uuid,p_ids uuid[],p_read boolean default true)
returns void language sql security definer set search_path='' as $$
  update public.messages m set read_at=case when p_read then now() else null end
  from private.open_chats c where c.booking_id=p_booking and c.booking_id=m.booking_id
    and auth.uid() in (c.passenger_id,c.driver_id) and m.sender_id<>auth.uid()
    and m.id=any(p_ids) and (m.read_at is null)=p_read;
$$;
revoke all on function private.chat_text_allowed(text) from public,anon,authenticated;
revoke all on function public.driver_reputation(uuid), public.chat_inbox(),
  public.chat_page(uuid,bigint), public.chat_send(uuid,text,uuid), public.chat_mark(uuid,uuid[],boolean)
  from public,anon;
grant execute on function public.driver_reputation(uuid), public.chat_inbox(),
  public.chat_page(uuid,bigint), public.chat_send(uuid,text,uuid), public.chat_mark(uuid,uuid[],boolean)
  to authenticated;

-- One bit for the signed-in account. Do not grant a bypass to read suspended profiles.
create function public.account_access() returns boolean
language sql stable security invoker set search_path='' as $$
 select private.is_active_user();
$$;
revoke all on function public.account_access() from public, anon;
grant execute on function public.account_access() to authenticated;
-- Full rows are for their owner. All public and cross-user projections are below.
alter policy profiles_select on public.profiles using (id=(select auth.uid()));
alter policy vehicles_select on public.vehicles using (owner_id=(select auth.uid()));
alter policy lifts_select on public.lifts using (driver_id=(select auth.uid()));
alter policy meeting_points_select on public.meeting_points using (created_by=(select auth.uid()));
alter policy bookings_select on public.bookings using (passenger_id=(select auth.uid()));
revoke all on public.vehicle_locations, public.trip_events from public, anon, authenticated;
revoke execute on function private.can_see_vehicle(uuid), private.can_see_meeting_point(uuid),
 private.is_confirmed_passenger(uuid), private.lift_in_progress(uuid) from authenticated;
do $$
declare t text;
begin
 foreach t in array array['profiles','lifts','bookings','vehicles','meeting_points','ratings','notifications','reports','locations'] loop
   execute format('create policy active_account on public.%I as restrictive for all to authenticated
     using ((select private.is_active_user())) with check ((select private.is_active_user()))',t);
 end loop;
end $$;

-- A suspension must invalidate even an unexpired GPS confirmation.
create function private.clear_inactive_presence() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 delete from private.ride_presence where participant=new.id;
 return new;
end $$;
revoke all on function private.clear_inactive_presence() from public,anon,authenticated;
create trigger inactive_presence after update of status on public.profiles
 for each row when (new.status<>'active' and new.status is distinct from old.status)
 execute function private.clear_inactive_presence();

create or replace function public.stop_ride_gps(p_lift uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.is_active_user() then raise insufficient_privilege; end if;
 perform 1 from public.lifts where id=p_lift for update;
 delete from private.ride_presence where lift_id=p_lift and participant=auth.uid();
end $$;

-- Existing SECURITY DEFINER functions also need a check outside RLS.
alter function public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean) set schema private;
alter function public.ride_action(uuid,text,uuid) set schema private;
revoke execute on function private.ride_gps(uuid,float8,float8,float8,timestamptz,boolean),
 private.ride_action(uuid,text,uuid) from public, anon, authenticated;
alter function private.ride_gps(uuid,float8,float8,float8,timestamptz,boolean) rename to ride_gps_internal;
alter function private.ride_action(uuid,text,uuid) rename to ride_action_internal;
create function public.ride_gps(p_lift uuid,p_lat float8,p_lng float8,p_accuracy float8,
 p_time timestamptz,p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not private.is_active_user() then raise insufficient_privilege; end if;
 return private.ride_gps_internal(p_lift,p_lat,p_lng,p_accuracy,p_time,p_confirm);
end $$;
create function public.ride_action(p_lift uuid,p_action text,p_booking uuid default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.is_active_user() then raise insufficient_privilege; end if;
 perform private.ride_action_internal(p_lift,p_action,p_booking);
end $$;

create or replace function public.lift_seats_left(p_lift_ids uuid[])
returns table(lift_id uuid,seats_left int)
language sql stable security definer set search_path='' as $$
 select l.id,greatest(0,l.seats-count(b.id))::int
 from public.lifts l left join public.bookings b on b.lift_id=l.id and b.status in ('accepted','completed')
 where (select private.is_active_user()) and l.id=any(p_lift_ids)
   and (l.driver_id=auth.uid() or (l.status='published' and l.departure_at>now() and
     exists(select from public.profiles p where p.id=l.driver_id and p.status='active')))
 group by l.id;
$$;

-- Seek by timestamp + UUID (including tied departures). Fetch one extra row to signal more.
create index lifts_open_page on public.lifts(departure_at,id) where status='published';
create function public.search_rides(p_origin uuid default null,p_destination uuid default null,
 p_start timestamptz default null,p_end timestamptz default null,
 p_after timestamptz default null,p_after_id uuid default null)
returns table(id uuid,origin_id uuid,destination_id uuid,departure_at timestamptz,
 driver_name text,own boolean,remaining int,booking_id uuid,booking_status public.booking_status)
language sql stable security definer set search_path='' as $$
 select l.id,l.origin_id,l.destination_id,l.departure_at,p.display_name,l.driver_id=auth.uid(),
        greatest(0,l.seats-t.taken)::int,m.id,m.status
 from public.lifts l join public.profiles p on p.id=l.driver_id and p.status='active'
 left join public.bookings m on m.lift_id=l.id and m.passenger_id=auth.uid() and m.status in ('pending','accepted')
 cross join lateral (select count(*) as taken from public.bookings b where b.lift_id=l.id
                      and b.status in ('accepted','completed')) t
 where (select private.is_active_user()) and l.status='published' and l.departure_at>now()
   and (p_origin is null or l.origin_id=p_origin)
   and (p_destination is null or l.destination_id=p_destination)
   and (p_start is null or l.departure_at>=p_start)
   and (p_end is null or l.departure_at<p_end)
   and (p_after is null or (l.departure_at,l.id)>(p_after,p_after_id))
   and (t.taken<l.seats or m.id is not null or l.driver_id=auth.uid())
 order by l.departure_at,l.id limit 21;
$$;

-- My history keeps the route, never another person's private identifiers.
create function public.my_rides() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
   'driving',coalesce((
     select jsonb_agg(jsonb_build_object(
       'id',l.id,'origin_id',l.origin_id,'destination_id',l.destination_id,
       'departure_at',l.departure_at,'ended_at',l.ended_at,'status',l.status,'seats',l.seats,
       'bookings',coalesce((
         select jsonb_agg(jsonb_build_object('id',b.id,'status',b.status,
           'passenger',jsonb_build_object('display_name',p.display_name)) order by b.requested_at,b.id)
         from public.bookings b join public.profiles p on p.id=b.passenger_id
         where b.lift_id=l.id),'[]'::jsonb)) order by l.departure_at desc,l.id)
     from public.lifts l where l.driver_id=auth.uid() and (select private.is_active_user())
   ),'[]'::jsonb),
   'riding',coalesce((
     select jsonb_agg(jsonb_build_object('id',b.id,'status',b.status,
       'lift',jsonb_build_object('id',l.id,'origin_id',l.origin_id,'destination_id',l.destination_id,
         'departure_at',l.departure_at,'ended_at',l.ended_at,'status',l.status,
         'driver',jsonb_build_object('display_name',d.display_name),
         'vehicle',case when c.booking_id is not null then jsonb_build_object(
           'make',v.make,'model',v.model,'colour',v.colour,'registration',v.registration) end,
         'meeting_point',case when c.booking_id is not null then jsonb_build_object(
           'label',mp.label,'pickup_note',mp.pickup_note,'coordinates',extensions.st_asgeojson(mp.coordinates)::jsonb) end
       )) order by b.requested_at desc,b.id)
     from public.bookings b join public.lifts l on l.id=b.lift_id
     join public.profiles d on d.id=l.driver_id
     join public.vehicles v on v.id=l.vehicle_id join public.meeting_points mp on mp.id=l.meeting_point_id
     left join private.open_chats c on c.booking_id=b.id and b.status='accepted'
     where b.passenger_id=auth.uid() and (select private.is_active_user())
   ),'[]'::jsonb)
 );
$$;
revoke all on function public.ride_action(uuid,text,uuid),public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean),
 public.my_rides(), public.search_rides(uuid,uuid,timestamptz,timestamptz,timestamptz,uuid) from public,anon;
grant execute on function public.ride_action(uuid,text,uuid),public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean),
 public.my_rides(), public.search_rides(uuid,uuid,timestamptz,timestamptz,timestamptz,uuid) to authenticated;
-- Only expose security-invoker RPCs. Preserve exact PostgREST argument names, defaults
-- and result types. This allowlist must not include the two unchecked internal functions.
do $$
declare
  f regprocedure;
  fn text;
  args text;
  returns_clause text;
  params text;
  volatility text;
begin
 foreach f in array array[
  'public.publish_ride(uuid,uuid,uuid,timestamptz,int,text,text,float8,float8)',
  'public.ride_action(uuid,text,uuid)', 'public.stop_ride_gps(uuid)',
  'public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean)',
  'public.lift_seats_left(uuid[])','public.driver_reputation(uuid)',
  'public.chat_inbox()', 'public.chat_page(uuid,bigint)', 'public.chat_mark(uuid,uuid[],boolean)',
  'public.chat_send(uuid,text,uuid)', 'public.my_rides()',
  'public.search_rides(uuid,uuid,timestamptz,timestamptz,timestamptz,uuid)'
 ]::regprocedure[] loop
  select p.proname, pg_get_function_arguments(p.oid), pg_get_function_result(p.oid),
    (select coalesce(string_agg('$'||i,',' order by i),'') from generate_series(1,p.pronargs) i),
    case when p.provolatile='s' then 'stable' else 'volatile' end
   into strict fn,args,returns_clause,params,volatility
   from pg_catalog.pg_proc p where p.oid=f and p.prosecdef;
  execute format('alter function %s set schema private', f);
  execute format('revoke all on function %s from public, anon',f);
  execute format('grant execute on function %s to authenticated',f);
  execute format('create function public.%I(%s) returns %s language sql %s security invoker set search_path=%L as %L',
    fn,args,returns_clause,volatility,'',format('select * from private.%I(%s)',fn,params));
  execute format('revoke all on function public.%I(%s) from public,anon', fn,pg_get_function_identity_arguments(f));
  execute format('grant execute on function public.%I(%s) to authenticated', fn,pg_get_function_identity_arguments(f));
 end loop;
end $$;
notify pgrst,'reload schema';
commit;

-- Verificación de la instalación sin leer registros de personas.
select
 to_regprocedure('public.chat_inbox()') is not null and
 to_regprocedure('public.chat_page(uuid,bigint)') is not null and
 to_regprocedure('public.chat_send(uuid,text,uuid)') is not null and
 to_regprocedure('public.chat_mark(uuid,uuid[],boolean)') is not null as chat,
 not has_table_privilege('authenticated','public.messages','select')
   and not has_any_column_privilege('authenticated','public.messages','insert')
   and not has_function_privilege('anon','public.chat_inbox()','execute') as mensajes_privados,
 exists(select from pg_policies where schemaname='public' and tablename='profiles'
   and policyname='profiles_select' and qual like '%auth.uid()%') as perfil_propio,
 not has_column_privilege('authenticated','public.ratings','reviewer_id','select')
   and to_regprocedure('public.driver_reputation(uuid)') is not null as calificaciones,
 to_regprocedure('public.account_access()') is not null and
   (select count(*)=9 from pg_policies where schemaname='public' and policyname='active_account'
     and permissive='RESTRICTIVE') as bloqueo,
 to_regprocedure('public.search_rides(uuid,uuid,timestamptz,timestamptz,timestamptz,uuid)') is not null
   and to_regprocedure('public.my_rides()') is not null as viajes;
