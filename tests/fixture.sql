set search_path=public,extensions;
insert into auth.users(id) select ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid from generate_series(1,4) i;
insert into private.portraits(person,jpeg) select id,decode('ffd8ff'||repeat('00',192)||'ffd9','hex') from profiles;
select min(id::text) as origin,max(id::text) as dest from locations \gset
set app.uid='10000000-0000-0000-0000-000000000001';
insert into vehicles(make,model,colour,registration,seat_capacity) values('Kia','Rio','white','ZZZ 444',2) returning id as car \gset
select publish_ride(:'car',:'origin',:'dest',now()+interval '5 minutes',1,'Gate',null,35.9,14.4) as ride \gset
set app.uid='';
insert into bookings(lift_id,passenger_id) select :'ride',id from profiles where right(id::text,1) in ('2','3');
-- Test backup exclusions with populated devices and queue.
set app.uid='10000000-0000-0000-0000-000000000001';
select chat_device('https://fcm.googleapis.com/push/mock',repeat('A',87),repeat('B',22));
set app.uid='10000000-0000-0000-0000-000000000002';
select chat_send(id,'At the gate',gen_random_uuid()) from bookings where passenger_id=auth.uid();
set app.uid='';
select 1/(count(*)=1)::int from chat_push_jobs;
insert into lifts(driver_id,vehicle_id,origin_id,destination_id,departure_at,seats,meeting_point_id)
 select driver_id,vehicle_id,origin_id,destination_id,now()-interval '16 minutes',1,meeting_point_id from lifts where id=:'ride';
insert into private.ride_presence(lift_id,participant,position,seen_at)
 select id,driver_id,st_makepoint(14.4,35.9)::geography,now()-interval '2 minutes' from lifts where departure_at<now();
-- 60 full departures and 1000 later rides. Deliberate timestamp ties.
insert into lifts(driver_id,vehicle_id,origin_id,destination_id,departure_at,seats,meeting_point_id)
 select driver_id,vehicle_id,origin_id,destination_id,now()+interval '1 day'+
     case when i>60 then interval '1 hour' else interval '0' end,1,meeting_point_id
 from lifts,generate_series(1,1060) i where id=:'ride';
insert into bookings(lift_id,passenger_id,status)
 select id,'10000000-0000-0000-0000-000000000002','accepted' from lifts
 where departure_at>now()+interval '23 hours' order by departure_at,id limit 60;
analyze;
