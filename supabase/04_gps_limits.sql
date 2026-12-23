-- Run after 03_rides.sql. Preserve the existing RPC signature and grants.
begin;
do $$
begin
 if to_regprocedure('public.ride_gps(uuid,float8,float8,float8,timestamptz,boolean)') is null then
   raise exception 'Apply 03_rides.sql before 04_gps_limits.sql';
 end if;
end $$;

create or replace function public.ride_gps(p_lift uuid,p_lat float8,p_lng float8,p_accuracy float8,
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
 if (p_lat between -90 and 90 and p_lng between -180 and 180 and p_accuracy between 0 and 10
     and p_time between t-interval '10 seconds' and t+interval '5 seconds') is not true then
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
   select d.seen_at>=t-interval '10 seconds' and p.seen_at>=t-interval '10 seconds'
      and extensions.st_dwithin(d.position,p.position,25) as near,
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

commit;
