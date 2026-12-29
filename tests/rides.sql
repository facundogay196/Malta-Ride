-- Disposable DB only, with auth.users(id,raw_user_meta_data) and auth.uid() reading app.uid.
begin;
set search_path=public,extensions;
insert into auth.users default values returning id as driver \gset
insert into auth.users default values returning id as rider \gset
insert into auth.users default values returning id as waiting \gset
insert into private.portraits(person,jpeg) select id,decode('ffd8ff'||repeat('00',192)||'ffd9','hex') from profiles;
select min(id::text) as origin,max(id::text) as dest from locations \gset
set local role authenticated;
set local app.uid=:'driver';
insert into vehicles(make,model,colour,registration,seat_capacity) values('Kia','Rio','white','ZZZ 111',1) returning id as car \gset
select publish_ride(:'car',:'origin',:'dest',now()+interval '5 minutes',1,'Gate',null,35.9,14.4) as ride \gset
set local app.uid=:'rider';
insert into bookings(lift_id) values(:'ride') returning id as booking \gset
set local app.uid=:'waiting';
insert into bookings(lift_id) values(:'ride') returning id as pending \gset
set local app.uid=:'driver';
select ride_action(:'ride','accepted',:'booking');
select 1/(seats_left=0)::int from lift_seats_left(array[:'ride'::uuid]);
select ride_gps(:'ride',35.9,14.4,10,clock_timestamp(),true);
reset role;
-- Simulate a driver whose last GPS update is stale without sleeping.
update private.ride_presence set seen_at=clock_timestamp()-interval '11 seconds'
where lift_id=:'ride' and participant=:'driver';
set local role authenticated;
set local app.uid=:'rider';
do $$
declare ride_id uuid;
begin
 select lift_id into strict ride_id from bookings where passenger_id=auth.uid();
 begin
   perform ride_gps(ride_id,35.9,14.4,10.1,clock_timestamp(),true);
   raise exception 'Accepted accuracy worse than 10 m';
 exception when raise_exception then
   if sqlerrm<>'Waiting for an accurate, recent GPS fix' then raise; end if;
 end;
 begin
   perform ride_gps(ride_id,35.9,14.4,10,clock_timestamp()-interval '11 seconds',true);
   raise exception 'Accepted a position older than 10 seconds';
 exception when raise_exception then
   if sqlerrm<>'Waiting for an accurate, recent GPS fix' then raise; end if;
 end;
end $$;
select ride_gps(:'ride',35.9,14.4,10,clock_timestamp(),true);
select 1/((my_rides()#>>'{riding,0,lift,status}') is not distinct from 'published')::int;
set local app.uid=:'driver';
-- Project north along the same meridian, just outside and inside the 25 m radius.
select ride_gps(:'ride',st_y(st_project('POINT(14.4 35.9)'::geography,25.1,0)::geometry),
                14.4,10,clock_timestamp(),true);
select 1/(status='published')::int from lifts where id=:'ride';
set local app.uid=:'rider';
select ride_gps(:'ride',st_y(st_project('POINT(14.4 35.9)'::geography,0.2,0)::geometry),
                14.4,10,clock_timestamp()-interval '9 seconds',true);
select 1/((my_rides()#>>'{riding,0,lift,status}') is not distinct from 'in_progress')::int;
set local app.uid=:'driver';
select 1/(exists(select from jsonb_array_elements(my_rides()#>'{driving,0,bookings}') b where b->>'id'=:'pending' and b->>'status'='rejected'))::int;
select ride_action(:'ride','completed');
insert into ratings(booking_id,stars) values(:'booking',5);
reset role;
select 1/(status='completed' and archived_at is not null)::int from bookings where id=:'booking';
select 1/(count(*)=0)::int from private.ride_presence where lift_id=:'ride';
set local app.uid='';
update public.lifts set ended_at=now()-interval '73 hours' where id=:'ride';
update public.bookings set archived_at=now()-interval '73 hours' where id=:'booking';
set local app.uid=:'rider';
set local role authenticated;
do $$
begin
 begin
   insert into ratings(booking_id,stars) select id,4 from bookings where passenger_id=auth.uid();
   raise exception 'Expired rating succeeded';
 exception when raise_exception then
   if sqlerrm<>'Rating window closed' then raise; end if;
 end;
end $$;
reset role;
set local app.uid='';
select private.expire_rides();
select 1/(status='archived')::int from bookings where id=:'booking';
set local app.uid=:'driver';
set local role authenticated;
do $$
declare l public.lifts; before_count int;
begin
 select * into strict l from lifts where driver_id=auth.uid();
 select count(*) into before_count from meeting_points;
 begin
   perform publish_ride(l.vehicle_id,l.origin_id,l.destination_id,now()+interval '10 minutes',2,'Invalid',null,35.9,14.4);
   raise exception 'Over capacity succeeded';
 exception when raise_exception then
   if sqlerrm not like 'El viaje ofrece%' then raise; end if;
 end;
 if (select count(*) from meeting_points)<>before_count then raise exception 'Orphan'; end if;
 if has_column_privilege('authenticated','public.bookings','status','UPDATE') or
    has_column_privilege('authenticated','public.lifts','departure_at','UPDATE') then raise exception 'Direct updates still enabled'; end if;
end $$;
select publish_ride(:'car',:'origin',:'dest',now()+interval '5 minutes',1,'Gate',null,35.9,14.4) as second \gset
set local app.uid=:'rider';
insert into bookings(lift_id) values(:'second');
reset role;
set local app.uid='';
update lifts set departure_at=now()-interval '1 minute' where id=:'second';
set local app.uid=:'driver';
set local role authenticated;
do $$
declare b public.bookings;
begin
 select (r->>'id')::uuid,(k->>'id')::uuid into strict b.lift_id,b.id
 from jsonb_array_elements(my_rides()->'driving') r,
 jsonb_array_elements(r->'bookings') k where k->>'status'='pending';
 begin
   perform ride_action(b.lift_id,'accepted',b.id);
   raise exception 'Late acceptance succeeded';
 exception when raise_exception then
   if sqlerrm not like 'Action unavailable%' then raise; end if;
 end;
end $$;
reset role;
set local app.uid='';
update lifts set departure_at=now()-interval '16 minutes' where id=:'second';
select private.expire_rides();
select 1/(status='cancelled')::int from bookings where lift_id=:'second';
set local app.uid=:'driver';
set local role authenticated;
select publish_ride(:'car',:'origin',:'dest',now()+interval '5 minutes',1,'Gate',null,35.9,14.4) as third \gset
set local app.uid=:'rider';
insert into bookings(lift_id) values(:'third') returning id as seat \gset
set local app.uid=:'driver';
select ride_action(:'third','accepted',:'seat');
select ride_gps(:'third',35.9,14.4,10,now(),true);
select stop_ride_gps(:'third');
set local app.uid=:'rider';
select ride_gps(:'third',35.9,14.4,10,now(),true);
select 1/(exists(select from jsonb_array_elements(my_rides()->'riding') b where b->'lift'->>'id'=:'third' and b->'lift'->>'status'='published'))::int;
set local app.uid=:'driver';
select ride_gps(:'third',35.9,14.4,10,now(),true);
select ride_action(:'third','cancelled');
set local app.uid=:'rider';
select 1/(exists(select from bookings where id=:'seat' and status='cancelled' and archived_at is not null))::int;
rollback;
