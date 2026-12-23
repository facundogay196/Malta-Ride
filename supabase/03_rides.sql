-- Apply once after 01 and 02. Requires Supabase PostGIS in extensions and pg_cron.
alter type public.booking_status add value if not exists 'archived';
begin;
create extension if not exists pg_cron;
alter table public.lifts add column started_at timestamptz, add column ended_at timestamptz;
alter table public.bookings add column archived_at timestamptz;
update public.bookings b set archived_at=now() from public.lifts l
where l.id=b.lift_id and l.status in ('completed','cancelled');

-- Only RPCs can publish, change a ride or decide a booking.
alter policy lifts_select on public.lifts using (
 (status='published' and departure_at>now()) or driver_id=(select auth.uid()) or private.has_booking(id)
);
revoke insert, update on public.lifts from authenticated;
revoke insert on public.meeting_points from authenticated;
revoke update on public.bookings from authenticated;
revoke insert on public.trip_events, public.vehicle_locations from authenticated;

create function public.publish_ride(p_vehicle uuid,p_origin uuid,p_destination uuid,
 p_departure timestamptz,p_seats int,p_label text,p_note text,p_lat float8,p_lng float8)
returns uuid language plpgsql security definer set search_path='' as $$
declare point_id uuid; ride_id uuid;
begin
 if auth.uid() is null or not private.is_active_user() then raise exception 'Active account required'; end if;
 if p_lat not between -90 and 90 or p_lng not between -180 and 180 or trim(p_label)='' then
   raise exception 'Invalid meeting point';
 end if;
 insert into public.meeting_points(location_id,label,pickup_note,coordinates)
 values(p_origin,p_label,p_note,extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326))
 returning id into point_id;
 insert into public.lifts(vehicle_id,origin_id,destination_id,departure_at,seats,meeting_point_id)
 values(p_vehicle,p_origin,p_destination,p_departure,p_seats,point_id) returning id into ride_id;
 return ride_id;
end $$;

create table private.ride_presence(
 lift_id uuid references public.lifts on delete cascade,
 participant uuid references public.profiles on delete cascade,
 position extensions.geography(point,4326) not null,
 seen_at timestamptz not null,
 confirmed_at timestamptz,
 primary key(lift_id,participant)
);
revoke all on private.ride_presence from public,anon,authenticated;

create function private.close_ride() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='in_progress' then
   new.started_at:=now();
   update public.bookings set status='rejected' where lift_id=new.id and status='pending';
 elsif new.status in ('completed','cancelled') then
   new.ended_at:=now();
   delete from private.ride_presence where lift_id=new.id;
   update public.bookings set archived_at=now() where lift_id=new.id;
 end if;
 return new;
end $$;
create trigger ride_dates before update of status on public.lifts for each row
when (old.status is distinct from new.status) execute function private.close_ride();

create function public.ride_action(p_lift uuid,p_action text,p_booking uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare l public.lifts; u uuid:=auth.uid(); b public.bookings;
begin
 select * into strict l from public.lifts where id=p_lift for update;
 if u is null or l.status not in ('published','in_progress') then raise exception 'Ride closed'; end if;
 if p_booking is not null then
   select * into strict b from public.bookings where id=p_booking and lift_id=l.id for update;
   if p_action='cancelled' and b.passenger_id=u and b.status in ('pending','accepted') then
     update public.bookings set status='cancelled' where id=b.id;
     delete from private.ride_presence where lift_id=l.id and participant=u;
     if l.status='in_progress' and not exists(select from public.bookings where lift_id=l.id and status='accepted') then
       update public.lifts set status='cancelled' where id=l.id;
     end if;
     return;
   end if;
   if u=l.driver_id and l.status='published' and l.departure_at>clock_timestamp()
      and b.status='pending' and p_action in ('accepted','rejected') then
     update public.bookings set status=p_action::public.booking_status where id=b.id;
     return;
   end if;
 elsif u=l.driver_id then
   if p_action='cancelled' and (l.status='in_progress' or l.departure_at>clock_timestamp()) then
     update public.lifts set status='cancelled' where id=l.id;
     return;
   elsif p_action='completed' and l.status='in_progress' then
     update public.lifts set status='completed' where id=l.id;
     return;
   end if;
 end if;
 raise exception 'Action unavailable or departure time passed';
end $$;

-- Latest fix only. Each person explicitly confirms. Start requires the entire accepted group.
create function public.stop_ride_gps(p_lift uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.lifts where id=p_lift for update;
 delete from private.ride_presence where lift_id=p_lift and participant=auth.uid();
end $$;
revoke all on function public.stop_ride_gps(uuid) from public,anon;
grant execute on function public.stop_ride_gps(uuid) to authenticated;

create function public.ride_gps(p_lift uuid,p_lat float8,p_lng float8,p_accuracy float8,
 p_time timestamptz,p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.lifts; u uuid:=auth.uid(); t timestamptz; summary jsonb;
begin
 select * into strict l from public.lifts where id=p_lift for update;
 t:=clock_timestamp();
 if u is null or not (u=l.driver_id or exists(select from public.bookings where lift_id=l.id and passenger_id=u and status='accepted'))
 then raise exception 'Confirmed participants only'; end if;
 if l.status='published' and t between l.departure_at-interval '15 minutes' and l.departure_at+interval '15 minutes' then
   null;
 elsif l.status='in_progress' and t<coalesce(l.started_at,l.departure_at)+interval '6 hours' then null;
 else raise exception 'Outside tracking window'; end if;
 if (p_lat between -90 and 90 and p_lng between -180 and 180 and p_accuracy between 0 and 50
     and p_time between t-interval '30 seconds' and t+interval '5 seconds') is not true then
   raise exception 'Waiting for an accurate, recent GPS fix';
 end if;
 insert into private.ride_presence as r values(l.id,u,extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326),
   least(t,p_time),case when p_confirm then t end)
 on conflict(lift_id,participant) do update set position=excluded.position,seen_at=excluded.seen_at,
 confirmed_at=coalesce(excluded.confirmed_at,r.confirmed_at);
 select jsonb_build_object('total',count(*),
   'near',count(*) filter(where near),'ready',count(*) filter(where near and confirmed),
   'driver',coalesce(bool_or(driver_confirmed),false)) into summary
 from (
   select d.seen_at>=t-interval '30 seconds' and p.seen_at>=t-interval '30 seconds'
      and extensions.st_dwithin(d.position,p.position,100) as near,
      p.confirmed_at>=t-interval '5 minutes' as confirmed,
      d.confirmed_at>=t-interval '5 minutes' as driver_confirmed
   from public.bookings b left join private.ride_presence d on d.lift_id=l.id and d.participant=l.driver_id
   left join private.ride_presence p on p.lift_id=l.id and p.participant=b.passenger_id
   where b.lift_id=l.id and b.status='accepted' and (u=l.driver_id or b.passenger_id=u)
 ) pairs;
 if l.status='published' and (summary->>'driver')::boolean and (summary->>'total')::int>0
   and summary->>'ready'=summary->>'total'
   and (u=l.driver_id or (select count(*) from public.bookings where lift_id=l.id and status='accepted')=1) then
   update public.lifts set status='in_progress' where id=l.id;
   summary:=summary||'{"started":true}'::jsonb;
 end if;
 return summary;
end $$;

create function private.rating_window() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.bookings b join public.lifts l on l.id=b.lift_id
   where b.id=new.booking_id and l.status='completed' and clock_timestamp()<l.ended_at+interval '72 hours')
 then raise exception 'Rating window closed'; end if;
 return new;
end $$;
create trigger rating_deadline before insert or update on public.ratings for each row execute function private.rating_window();

create index bookings_archive_due on public.bookings(archived_at) where status='completed';
create function private.expire_rides() returns void language plpgsql security definer set search_path='' as $$
begin
 update public.lifts set status='cancelled' where
 (status='published' and departure_at+interval '15 minutes'<=now())
 or (status='in_progress' and coalesce(started_at,departure_at)+interval '6 hours'<=now());
 -- Keep the booking ID for ratings and history, retire the completed state.
 update public.bookings set status='archived'
 where status='completed' and archived_at<=now()-interval '72 hours';
 delete from private.ride_presence where seen_at<now()-interval '60 seconds';
end $$;
revoke all on function private.expire_rides(),private.close_ride(),private.rating_window() from public,anon,authenticated;
select cron.schedule('malta-expire-rides','* * * * *','select private.expire_rides()');
revoke all on function public.publish_ride(uuid,uuid,uuid,timestamptz,int,text,text,float8,float8),
 public.ride_action(uuid,text,uuid),public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean) from public,anon;
grant execute on function public.publish_ride(uuid,uuid,uuid,timestamptz,int,text,text,float8,float8),
 public.ride_action(uuid,text,uuid),public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean) to authenticated;
commit;
