-- Malta Ride · apply once AFTER 20261229141723_chat_and_account_privacy.sql.
-- Run the whole file in SQL Editor. Existing messages and reviews are preserved.
begin;
set local lock_timeout='5s';
set local search_path=public,extensions;

-- The public review key is independent from the authentication identifier.
alter table public.profiles add column review_key uuid not null default gen_random_uuid() unique;
create function private.first_name(n text) returns text
language sql immutable set search_path='' as $$
 select coalesce(substring(normalize(n,NFKC) from '^[[:space:]]*([[:alpha:]À-ÖØ-öø-ÿĊċĠġĦħŻż][[:alpha:]À-ÖØ-öø-ÿĊċĠġĦħŻż''’-]*)'),'Member');
$$;
revoke all on function private.first_name(text) from public,anon,authenticated;

-- Only the re-encoded, square JPEG thumbnail is stored. No original file or external image URL.
create table private.portraits(
 person uuid primary key references public.profiles(id) on delete cascade,
 jpeg bytea not null check(octet_length(jpeg) between 128 and 49152
   and substring(jpeg,1,3)=decode('ffd8ff','hex')
   and substring(jpeg,octet_length(jpeg)-1,2)=decode('ffd9','hex'))
);
alter table private.portraits enable row level security;
revoke all on private.portraits from public,anon,authenticated;
revoke update(display_name,photo_url) on public.profiles from authenticated;

create function private.my_profile() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('name',private.first_name(p.display_name),'ref',p.review_key,
    'photo',replace(encode(a.jpeg,'base64'),chr(10),''))
 from public.profiles p left join private.portraits a on a.person=p.id
 where p.id=auth.uid() and p.status='active';
$$;
create function private.save_profile(p_name text,p_photo text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); n text:=trim(normalize(p_name,NFC)); image_bytes bytea;
begin
 if not private.is_active_user() then raise insufficient_privilege; end if;
 if n is null or char_length(n) not between 1 and 40 or n<>private.first_name(n) then
    raise exception 'Enter your first name only' using errcode='22023';
 end if;
 if p_photo is not null then
   if octet_length(p_photo)>65536 then raise exception 'Photo too large'; end if;
   image_bytes:=decode(p_photo,'base64');
   -- Check for the 192 × 192 RGB JPEG frame emitted by canvas and reject EXIF.
   -- This is a format check. Face detection is done on the device.
   if (position(decode('ffc000110800c000c003','hex') in image_bytes)=0
       and position(decode('ffc200110800c000c003','hex') in image_bytes)=0)
      or position(decode('457869660000','hex') in image_bytes)>0 then
     raise exception 'Invalid profile photo' using errcode='22023';
   end if;
   insert into private.portraits(person,jpeg) values(u,image_bytes)
    on conflict(person) do update set jpeg=excluded.jpeg;
 end if;
 if not exists(select from private.portraits where person=u) then raise exception 'Profile photo required'; end if;
 update public.profiles set display_name=n where id=u and status='active';
 if not found then raise insufficient_privilege; end if;
 return private.my_profile();
end $$;
create function public.my_profile() returns jsonb language sql stable security invoker set search_path=''
 as $$select private.my_profile()$$;
create function public.save_profile(p_name text,p_photo text default null) returns jsonb
 language sql security invoker set search_path='' as $$select private.save_profile(p_name,p_photo)$$;
create function private.require_portrait() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not exists(select from private.portraits where person=auth.uid()) then
   raise exception 'Profile photo required' using errcode='22023';
 end if;
 return new;
end $$;
revoke all on function private.require_portrait() from public,anon,authenticated;
create trigger profile_for_offer before insert on public.lifts for each row execute function private.require_portrait();
create trigger profile_for_booking before insert on public.bookings for each row execute function private.require_portrait();
create trigger profile_for_review before insert on public.ratings for each row execute function private.require_portrait();

-- The two participants keep the conversation after the booking closes.
-- chat_send and GPS/vehicle access still depend exclusively on private.open_chats.
create view private.chat_history as
 select b.id booking_id,b.passenger_id,l.driver_id,l.id lift_id,l.origin_id,l.destination_id,
        l.departure_at,private.first_name(d.display_name) driver_name,
        private.first_name(p.display_name) passenger_name,op.booking_id is not null as can_send
 from public.bookings b join public.lifts l on l.id=b.lift_id
 join public.profiles d on d.id=l.driver_id and d.status='active'
 join public.profiles p on p.id=b.passenger_id and p.status='active'
 left join private.open_chats op on op.booking_id=b.id
 where b.passenger_id<>l.driver_id
   and (op.booking_id is not null or exists(select from public.messages m where m.booking_id=b.id));
revoke all on private.chat_history from public,anon,authenticated;

-- Rebuild the inbox result to include a server-computed can_send flag.
drop function public.chat_inbox();
drop function private.chat_inbox();
create function private.chat_inbox()
returns table(booking_id uuid,peer text,peer_role text,origin_id uuid,destination_id uuid,
 departure_at timestamptz,unread bigint,can_send boolean)
language sql stable security definer set search_path='' as $$
 select c.booking_id,case when c.driver_id=auth.uid() then c.passenger_name else c.driver_name end,
   case when c.driver_id=auth.uid() then 'Passenger' else 'Driver' end,
   c.origin_id,c.destination_id,c.departure_at,
   (select count(*) from public.messages m where m.booking_id=c.booking_id
     and m.sender_id<>auth.uid() and m.read_at is null),c.can_send
 from private.chat_history c where auth.uid() in (c.passenger_id,c.driver_id)
 order by 7 desc,c.can_send desc,c.departure_at desc,c.booking_id;
$$;
create function public.chat_inbox()
returns table(booking_id uuid,peer text,peer_role text,origin_id uuid,destination_id uuid,
 departure_at timestamptz,unread bigint,can_send boolean)
language sql stable security invoker set search_path='' as $$select * from private.chat_inbox()$$;
create or replace function private.chat_page(p_booking uuid,p_before bigint default null)
returns table (id uuid, seq bigint, body text, sent_at timestamptz, mine boolean, unread boolean)
language sql stable security definer set search_path='' as $$
  select m.id,m.seq,
    case when m.client_ref is not null or private.chat_text_allowed(m.body)
      then m.body else '[Message hidden]' end,
    m.created_at,m.sender_id=auth.uid(),
    m.sender_id<>auth.uid() and m.read_at is null
  from private.chat_history c join public.messages m on c.booking_id=m.booking_id
  where c.booking_id=p_booking and auth.uid() in (c.passenger_id,c.driver_id)
    and (p_before is null or m.seq<p_before)
  order by m.seq desc limit 50;
$$;

create or replace function private.chat_mark(p_booking uuid,p_ids uuid[],p_read boolean default true)
returns void language sql security definer set search_path='' as $$
  update public.messages m set read_at=case when p_read then now() else null end
  from private.chat_history c where c.booking_id=p_booking and c.booking_id=m.booking_id
    and auth.uid() in (c.passenger_id,c.driver_id) and m.sender_id<>auth.uid()
    and m.id=any(p_ids) and (m.read_at is null)=p_read;
$$;

create or replace function private.search_rides(p_origin uuid default null,p_destination uuid default null,
 p_start timestamptz default null,p_end timestamptz default null,
 p_after timestamptz default null,p_after_id uuid default null)
returns table(id uuid,origin_id uuid,destination_id uuid,departure_at timestamptz,
 driver_name text,own boolean,remaining int,booking_id uuid,booking_status public.booking_status)
language sql stable security definer set search_path='' as $$
 select l.id,l.origin_id,l.destination_id,l.departure_at,private.first_name(p.display_name),l.driver_id=auth.uid(),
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

create or replace function private.my_rides() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
   'driving',coalesce((
     select jsonb_agg(jsonb_build_object(
       'id',l.id,'origin_id',l.origin_id,'destination_id',l.destination_id,
       'departure_at',l.departure_at,'ended_at',l.ended_at,'status',l.status,'seats',l.seats,
       'meeting_point',jsonb_build_object('label',m.label,'pickup_note',m.pickup_note,
          'coordinates',extensions.st_asgeojson(m.coordinates)::jsonb),
       'bookings',coalesce((
         select jsonb_agg(jsonb_build_object('id',b.id,'status',b.status,
           'rated',exists(select from public.ratings r where r.booking_id=b.id and r.reviewer_id=auth.uid()),
           'has_chat',exists(select from private.chat_history h where h.booking_id=b.id),
           'passenger',jsonb_build_object('display_name',private.first_name(p.display_name),'ref',p.review_key)) order by b.requested_at,b.id)
         from public.bookings b join public.profiles p on p.id=b.passenger_id
         where b.lift_id=l.id),'[]'::jsonb)) order by l.departure_at desc,l.id)
     from public.lifts l join public.meeting_points m on m.id=l.meeting_point_id where l.driver_id=auth.uid() and (select private.is_active_user())
   ),'[]'::jsonb),
   'riding',coalesce((
     select jsonb_agg(jsonb_build_object('id',b.id,'status',b.status,
           'rated',exists(select from public.ratings r where r.booking_id=b.id and r.reviewer_id=auth.uid()),
           'has_chat',exists(select from private.chat_history h where h.booking_id=b.id),
       'lift',jsonb_build_object('id',l.id,'origin_id',l.origin_id,'destination_id',l.destination_id,
         'departure_at',l.departure_at,'ended_at',l.ended_at,'status',l.status,
         'driver',jsonb_build_object('display_name',private.first_name(d.display_name),'ref',d.review_key),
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

-- No raw scores, contact identifiers or exact timestamps in the public review projection.
alter table public.ratings add column submitted_at timestamptz;
alter table public.ratings alter column submitted_at set default now();
create index ratings_cards on public.ratings(reviewed_user_id,submitted_at desc,id);
revoke select(booking_id,role,stars) on public.ratings from authenticated;
revoke execute on function public.driver_reputation(uuid),private.driver_reputation(uuid) from authenticated,anon,public;

create function private.review_cards(p_lift uuid default null,p_ref uuid default null,p_offset int default 0)
returns table(author text,author_ref uuid,photo text,verdict text,body text,month_label text)
language sql stable security definer set search_path='' as $$
 select private.first_name(a.display_name),a.review_key,replace(encode(pic.jpeg,'base64'),chr(10),''),
   (array['Poor','Fair','Good','Very good','Excellent'])[r.stars],
   case when r.submitted_at is not null then r.comment end,
   to_char(coalesce(r.submitted_at,l.ended_at,l.departure_at) at time zone 'Europe/Malta','Mon YYYY')
 from public.ratings r
 join public.bookings b on b.id=r.booking_id and b.status in ('completed','archived')
 join public.lifts l on l.id=b.lift_id and l.status='completed'
 join public.profiles a on a.id=r.reviewer_id and a.status='active'
 join public.profiles target on target.id=r.reviewed_user_id and target.status='active'
 left join private.portraits pic on pic.person=a.id
 where (select private.is_active_user())
   and ((r.role='driver' and l.driver_id=target.id and b.passenger_id=a.id)
     or (r.role='passenger' and l.driver_id=a.id and b.passenger_id=target.id))
   and ((p_lift is null and target.review_key=p_ref)
     or (p_ref is null and r.role='driver' and target.id=(select driver_id from public.lifts where id=p_lift)))
 order by coalesce(r.submitted_at,l.ended_at,l.departure_at) desc,r.id
 limit 11 offset greatest(0,p_offset);
$$;
create function public.review_cards(p_lift uuid default null,p_ref uuid default null,p_offset int default 0)
returns table(author text,author_ref uuid,photo text,verdict text,body text,month_label text)
language sql stable security invoker set search_path='' as $$select * from private.review_cards(p_lift,p_ref,p_offset)$$;

revoke all on function public.chat_inbox(),private.chat_inbox(),public.my_profile(),private.my_profile(),
 public.save_profile(text,text),private.save_profile(text,text),public.review_cards(uuid,uuid,int),
 private.review_cards(uuid,uuid,int) from public,anon;
grant execute on function public.chat_inbox(),private.chat_inbox(),public.my_profile(),private.my_profile(),
 public.save_profile(text,text),private.save_profile(text,text),public.review_cards(uuid,uuid,int),
 private.review_cards(uuid,uuid,int) to authenticated;
notify pgrst,'reload schema';
commit;

-- Verificación. Las cuatro columnas deben indicar true.
select to_regprocedure('public.save_profile(text,text)') is not null as perfil,
 to_regprocedure('public.review_cards(uuid,uuid,integer)') is not null as resenas,
 position('can_send' in pg_get_function_result('public.chat_inbox()'::regprocedure))>0 as historial_chat,
 not has_function_privilege('anon','public.review_cards(uuid,uuid,integer)','execute')
 and not has_any_column_privilege('authenticated','public.ratings','select')
 and not has_table_privilege('authenticated','private.portraits','select') as privacidad;
